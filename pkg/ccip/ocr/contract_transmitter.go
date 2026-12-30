package ocr

import (
	"context"
	"encoding/binary"
	"encoding/hex"
	"errors"
	"fmt"
	"strings"

	"github.com/xssnick/tonutils-go/address"
	"github.com/xssnick/tonutils-go/tlb"
	"github.com/xssnick/tonutils-go/ton/wallet"
	"github.com/xssnick/tonutils-go/tvm/cell"

	"github.com/smartcontractkit/libocr/offchainreporting2/types"
	"github.com/smartcontractkit/libocr/offchainreporting2plus/ocr3types"
	ocrtypes "github.com/smartcontractkit/libocr/offchainreporting2plus/types"

	"github.com/smartcontractkit/chainlink-common/pkg/logger"

	"github.com/smartcontractkit/chainlink-ton/cciplib/ccip/bindings/common"
	"github.com/smartcontractkit/chainlink-ton/cciplib/ccip/bindings/ocr"
	"github.com/smartcontractkit/chainlink-ton/cciplib/ccip/codec"
	"github.com/smartcontractkit/chainlink-ton/cciplib/ton/tvm"
	"github.com/smartcontractkit/chainlink-ton/pkg/ccip/bindings/offramp"
	"github.com/smartcontractkit/chainlink-ton/pkg/txm"
)

type ToEd25519CalldataFunc func(
	rawReportCtxBytes [64]byte,
	report ocr3types.ReportWithInfo[[]byte],
	signatures [][96]byte,
) (cell *cell.Cell, err error)

var _ ocr3types.ContractTransmitter[[]byte] = &ccipTransmitter{}

type ccipTransmitter struct {
	txm                 txm.TxManager
	offrampAddress      string
	toEd25519CalldataFn ToEd25519CalldataFunc
	lggr                logger.Logger
	cfg                 *Config
}

func NewCCIPTransmitter(
	txm txm.TxManager,
	lggr logger.Logger,
	offrampAddress string,
	toEd25519CalldataFn ToEd25519CalldataFunc,
	cfg *Config,
) (ocr3types.ContractTransmitter[[]byte], error) {
	if txm == nil || lggr == nil || cfg == nil {
		return nil, errors.New("invalid transmitter args")
	}

	return &ccipTransmitter{
		txm:                 txm,
		offrampAddress:      offrampAddress,
		toEd25519CalldataFn: toEd25519CalldataFn,
		lggr:                lggr,
		cfg:                 cfg,
	}, nil
}

// parseOfframpAddress parses either a user-friendly base64 address or a raw
// "workchain:hex" address.
func parseOfframpAddress(addrStr string) (*address.Address, error) {
	if strings.Contains(addrStr, ":") {
		addr, err := address.ParseRawAddr(addrStr)
		if err != nil {
			return nil, fmt.Errorf("failed to parse raw address %q: %w", addrStr, err)
		}
		return addr, nil
	}

	addr, err := address.ParseAddr(addrStr)
	if err != nil {
		return nil, fmt.Errorf("failed to parse address %q: %w", addrStr, err)
	}
	return addr, nil
}

func (c *ccipTransmitter) FromAccount(ctx context.Context) (ocrtypes.Account, error) {
	client, err := c.txm.GetClient(ctx)
	if err != nil {
		return "", fmt.Errorf("failed to get client: %w", err)
	}
	w := client.Wallet
	rawAddr, err := codec.ToRawAddr(w.WalletAddress())
	if err != nil {
		return "", fmt.Errorf("failed to convert wallet address: %w", err)
	}
	return ocrtypes.Account(hex.EncodeToString(rawAddr[:])), nil
}

func (c *ccipTransmitter) Transmit(
	ctx context.Context,
	configDigest ocrtypes.ConfigDigest,
	seqNr uint64,
	reportWithInfo ocr3types.ReportWithInfo[[]byte],
	sigs []ocrtypes.AttributedOnchainSignature,
) error {
	if len(sigs) > 32 {
		return errors.New("too many signatures, maximum is 32")
	}

	offrampAddress, err := parseOfframpAddress(c.offrampAddress)
	if err != nil {
		return fmt.Errorf("invalid offramp address: %w", err)
	}
	if offrampAddress.Equals(tvm.ZeroAddress) {
		return errors.New("refusing to transmit to the zero offramp address placeholder")
	}

	rawContextBytes := rawReportContext(configDigest, seqNr)
	signatures := make([][96]byte, 0, len(sigs))
	for _, sig := range sigs {
		if len(sig.Signature) != 96 {
			return fmt.Errorf("invalid ed25519 signature length, expected 96, got %d", len(sig.Signature))
		}
		var fixedSig [96]byte
		copy(fixedSig[:], sig.Signature)
		signatures = append(signatures, fixedSig)
	}

	argsCell, err := c.toEd25519CalldataFn(rawContextBytes, reportWithInfo, signatures)
	if err != nil {
		return fmt.Errorf("failed to generate call data: %w", err)
	}

	client, err := c.txm.GetClient(ctx)
	if err != nil {
		return fmt.Errorf("failed to get client: %w", err)
	}
	w := client.Wallet

	txID, finalAmount, gasLimit, err := getReportTxInfo(reportWithInfo.Report, seqNr, c.cfg)
	if err != nil {
		return fmt.Errorf("failed to extract report metadata: %w", err)
	}

	request := txm.Request{
		Mode:            wallet.PayGasSeparately,
		FromWallet:      w,
		ContractAddress: *offrampAddress,
		Body:            argsCell,
		Amount:          *finalAmount,
		Bounce:          true,
		ID:              &txID,
	}

	c.lggr.Infow("Transmitting OCR report",
		"txID", txID,
		"from", w.WalletAddress().String(),
		"to", offrampAddress.String(),
		"configDigest", hex.EncodeToString(configDigest[:]),
		"seqNr", seqNr,
		"reportBytes", len(reportWithInfo.Report),
		"signatures", len(sigs),
		"gasLimit", gasLimit,
		"finalAmountTON", finalAmount,
	)
	if err := c.txm.Enqueue(request); err != nil {
		return fmt.Errorf("failed to enqueue transaction (txID=%s, seqNr=%d): %w",
			txID, seqNr, err)
	}

	return nil
}

// CommitCallData creates the call data for the OffRamp_Commit method
var CommitCallData = func(
	rawReportCtx [64]byte,
	report ocr3types.ReportWithInfo[[]byte],
	signatures [][96]byte,
) (*cell.Cell, error) {
	reportCell, err := cell.FromBOC(report.Report)
	if err != nil {
		return nil, err
	}

	var commitReport ocr.CommitReport
	if err = tlb.Parse(&commitReport, reportCell); err != nil {
		return nil, fmt.Errorf("cannot decode commit report from cell: %w", err)
	}

	sigs := make(common.SnakedCell[ocr.SignatureEd25519], len(signatures))
	for i, sig := range signatures {
		sigs[i] = ocr.SignatureEd25519{Data: sig[:]}
	}

	commit := offramp.Commit{
		QueryID:          0,
		ConfigDigest:     rawReportCtx[:],
		CommitReport:     commitReport,
		SignatureEd25519: sigs,
	}

	commitCell, err := tlb.ToCell(commit)
	if err != nil {
		return nil, fmt.Errorf("failed to encode commit to cell: %w", err)
	}

	return commitCell, nil
}

// ExecuteCallData creates the call data for the OffRamp_Execute method
var ExecuteCallData = func(
	rawReportCtx [64]byte,
	report ocr3types.ReportWithInfo[[]byte],
	signatures [][96]byte,
) (*cell.Cell, error) {
	reportCell, err := cell.FromBOC(report.Report)
	if err != nil {
		return nil, fmt.Errorf("failed to decode BOC (len=%d, hex=%x): %w", len(report.Report), report.Report, err)
	}

	// Decode as single ExecuteReport (not array) since TON supports single chain only
	var executeReport ocr.ExecuteReport
	if err = tlb.Parse(&executeReport, reportCell); err != nil {
		return nil, fmt.Errorf("cannot decode execute report from cell (reportLen=%d, cellBits=%d, cellRefs=%d): %w",
			len(report.Report), reportCell.BitsSize(), reportCell.RefsNum(), err)
	}

	execute := offramp.Execute{
		QueryID:       0,
		ConfigDigest:  rawReportCtx[:],
		ExecuteReport: executeReport,
	}

	executeCell, err := tlb.ToCell(execute)
	if err != nil {
		return nil, fmt.Errorf("failed to encode execute to cell: %w", err)
	}

	return executeCell, nil
}

// rawReportContext converts the config digest and sequence number into a 64-byte array
func rawReportContext(digest types.ConfigDigest, seqNr uint64) [64]byte {
	var result [64]byte
	// Copy digest (first 32 bytes)
	copy(result[:32], digest[:])
	// Leave 24 bytes of padding (zeros)
	// Write seqNr in the last 8 bytes
	binary.BigEndian.PutUint64(result[56:], seqNr)
	return result
}

// getReportTxInfo extracts transaction ID, calculates gas cost, and retrieves gas limit
// from a report in a single decode operation to avoid redundant processing.
//
// Returns:
//   - txID: Transaction identifier string (e.g., "seq-{seqNum}-msg-{messageID}" or "seq-{seqNum}")
//   - gasCost: Total cost in TON coins based on report type
//   - gasLimit: Gas limit from execute reports (nil for commit reports)
//   - err: Any error encountered during processing
//
// Tx cost breakdown:
//   - Execute Report: Returns ExecuteCostTON + message gas limit
//   - Commit Report with merkle roots: Returns CommitPriceAndRootCostTON
//   - Commit Report (price-only, no merkle roots): Returns CommitPriceUpdateOnlyCostTON
func getReportTxInfo(reportBytes []byte, seqNr uint64, cfg *Config) (txID string, gasCost *tlb.Coins, gasLimit *tlb.Coins, err error) {
	reportCell, err := cell.FromBOC(reportBytes)
	if err != nil {
		return fmt.Sprintf("seq-%d", seqNr), nil, nil, fmt.Errorf("failed to decode report BOC: %w", err)
	}

	// Check ExecuteReport first
	var executeReport ocr.ExecuteReport
	if err = tlb.Parse(&executeReport, reportCell); err == nil {
		// This is an execute report
		messageIDHex := hex.EncodeToString(executeReport.Message.Header.MessageID)
		txID = fmt.Sprintf("seq-%d-msg-%s", seqNr, messageIDHex)

		// Calculate cost: ExecuteCostTON + message gas limit
		baseCost, err1 := tonFromFloat(cfg.ExecuteCostTON)
		if err1 != nil {
			return txID, nil, &executeReport.Message.GasLimit, fmt.Errorf("invalid ExecuteCostTON: %w", err1)
		}
		totalCost, err1 := baseCost.Add(executeReport.Message.GasLimit)
		if err1 != nil {
			return txID, nil, &executeReport.Message.GasLimit, fmt.Errorf("failed to add gas limit to execute cost: %w", err1)
		}
		if len(executeReport.Message.TokenAmounts) > 0 {
			var baseTokenTransferCost tlb.Coins
			baseTokenTransferCost, err1 = tonFromFloat(cfg.ExecuteCostTONTokenTransfer)
			if err1 != nil {
				return txID, nil, &executeReport.Message.GasLimit, fmt.Errorf("invalid ExecuteCostTONTokenTransfer: %w", err1)
			}

			for _, tokenAmount := range executeReport.Message.TokenAmounts {
				totalCost, err1 = totalCost.Add(baseTokenTransferCost)
				if err1 != nil {
					return txID, nil, &executeReport.Message.GasLimit, fmt.Errorf("failed to add token transfer cost to total cost: %w", err1)
				}
				if tokenAmount.DestGasAmount != nil {
					totalCost, err1 = totalCost.Add(*tokenAmount.DestGasAmount)
					if err1 != nil {
						return txID, nil, &executeReport.Message.GasLimit, fmt.Errorf("failed to add token gas amount to total cost: %w", err1)
					}
				}
			}
		}

		maxValue, err1 := tonFromFloat(cfg.MaxExecuteValueTON)
		if err1 != nil {
			return txID, nil, &executeReport.Message.GasLimit, fmt.Errorf("invalid MaxExecuteValueTON: %w", err1)
		}
		if totalCost.Nano().Cmp(maxValue.Nano()) > 0 {
			return txID, nil, &executeReport.Message.GasLimit, fmt.Errorf("execute value %s TON exceeds MaxExecuteValueTON %s TON (gasLimit %s TON, %d token transfers)",
				totalCost, maxValue, executeReport.Message.GasLimit, len(executeReport.Message.TokenAmounts))
		}

		return txID, &totalCost, &executeReport.Message.GasLimit, nil
	}

	// Not an execute report, try to decode as CommitReport
	var commitReport ocr.CommitReport
	if err = tlb.Parse(&commitReport, reportCell); err != nil {
		return fmt.Sprintf("seq-%d", seqNr), nil, nil, fmt.Errorf("failed to decode as commit report: %w", err)
	}

	// Commit report
	txID = fmt.Sprintf("seq-%d", seqNr)
	if len(commitReport.MerkleRoots) == 0 {
		cost, err := tonFromFloat(cfg.CommitPriceUpdateOnlyCostTON)
		if err != nil {
			return txID, nil, nil, fmt.Errorf("invalid CommitPriceUpdateOnlyCostTON: %w", err)
		}
		gasCost = &cost
	} else {
		cost, err := tonFromFloat(cfg.CommitPriceAndRootCostTON)
		if err != nil {
			return txID, nil, nil, fmt.Errorf("invalid CommitPriceAndRootCostTON: %w", err)
		}
		gasCost = &cost
	}

	return txID, gasCost, nil, nil
}
