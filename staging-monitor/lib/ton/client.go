package ton

import (
	"context"
	"encoding/hex"
	"errors"
	"fmt"
	"math/big"
	"strconv"
	"strings"
	"time"

	chainsel "github.com/smartcontractkit/chain-selectors"
	"github.com/xssnick/tonutils-go/address"
	"github.com/xssnick/tonutils-go/tlb"
	"github.com/xssnick/tonutils-go/ton"
	"github.com/xssnick/tonutils-go/ton/wallet"

	"github.com/smartcontractkit/chainlink-ccip/deployment/testadapters"
	"github.com/smartcontractkit/chainlink-common/pkg/logger"

	"github.com/smartcontractkit/chainlink-ton/cciplib/ton/tlbe"
	"github.com/smartcontractkit/chainlink-ton/cciplib/ton/tvm"

	tonhash "github.com/smartcontractkit/chainlink-ton/cciplib/ton/hash"
	"github.com/smartcontractkit/chainlink-ton/deployment/testadapter"
	"github.com/smartcontractkit/chainlink-ton/deployment/utils"
	"github.com/smartcontractkit/chainlink-ton/pkg/ccip/bindings/common"
	"github.com/smartcontractkit/chainlink-ton/pkg/ccip/bindings/onramp"
	ccip_receiver "github.com/smartcontractkit/chainlink-ton/pkg/ccip/bindings/receiver"
	"github.com/smartcontractkit/chainlink-ton/pkg/ccip/bindings/router"
	tonlogpoller "github.com/smartcontractkit/chainlink-ton/pkg/logpoller"
	tonlploader "github.com/smartcontractkit/chainlink-ton/pkg/logpoller/loader"
	tonlpmodels "github.com/smartcontractkit/chainlink-ton/pkg/logpoller/models"
	tonlpquery "github.com/smartcontractkit/chainlink-ton/pkg/logpoller/query"
	tonlpstore "github.com/smartcontractkit/chainlink-ton/pkg/logpoller/store/memory"

	cldfton "github.com/smartcontractkit/chainlink-deployments-framework/chain/ton"
	"github.com/smartcontractkit/chainlink-deployments-framework/datastore"

	"github.com/smartcontractkit/chainlink-ton/staging-monitor/lib"
)

func init() {
	lib.RegisterClientFactory(chainsel.FamilyTon, NewClient)
}

// Client implements lib.Client for TON chains
type Client struct {
	chainSel uint64
	lggr     logger.Logger
	client   *ton.APIClient
	wallet   *wallet.Wallet
}

// NewClient creates a new TON client
func NewClient(ctx context.Context, lggr logger.Logger, chainSel uint64, endpoint string, walletKey string) (lib.Client, error) {
	// support both liteserver:// and config URL format
	client, err := utils.CreateClient(ctx, endpoint)
	if err != nil {
		return nil, fmt.Errorf("failed to get TON client: %w", err)
	}

	c := &Client{
		chainSel: chainSel,
		lggr:     lggr,
		client:   client,
	}

	if walletKey != "" {
		// V5R1 Final - latest wallet version
		v5r1Config := wallet.ConfigV5R1Final{
			NetworkGlobalID: lib.TONNetworkGlobalIDTestnet,
			Workchain:       0,
		}
		w, err := wallet.FromSeedWithOptions(client, strings.Fields(walletKey), v5r1Config)
		if err != nil {
			return nil, fmt.Errorf("failed to create TON wallet: %w", err)
		}

		c.wallet = w

		mc, _ := client.CurrentMasterchainInfo(ctx)
		balance, _ := w.GetBalance(ctx, mc)
		lggr.Infow("TON wallet initialized",
			"balance", balance.String())
	}

	return c, nil
}

func (c *Client) ChainSelector() uint64 {
	return c.chainSel
}

// TODO: externalize message configurations to cover more scenarios(tokens, gas, etc)
func (c *Client) SendMessage(ctx context.Context, lggr logger.Logger, msg lib.MessageToSend) (*lib.SendResult, error) {
	routerAddr, err := address.ParseAddr(msg.Router)
	if err != nil {
		return nil, fmt.Errorf("failed to parse router address: %w", err)
	}

	fqAddr, err := address.ParseAddr(msg.FeeQuoter)
	if err != nil {
		return nil, fmt.Errorf("failed to parse FeeQuoter address: %w", err)
	}

	gasLimit := big.NewInt(lib.TONDefaultGasLimit)
	if len(msg.Data) == 0 && len(msg.TokenAmounts) > 0 {
		gasLimit = big.NewInt(0)
	}
	extraArgs := onramp.GenericExtraArgsV2{
		GasLimit:                 &tlbe.BigUint256{Int: gasLimit},
		AllowOutOfOrderExecution: true,
	}

	extraArgsCell, err := tlb.ToCell(extraArgs)
	if err != nil {
		return nil, fmt.Errorf("failed to serialize ExtraArgs: %w", err)
	}

	// Parse receiver bytes
	receiverBytes := []byte(msg.Receiver)
	// If receiver is hex string, decode it
	if strings.HasPrefix(msg.Receiver, "0x") {
		receiverBytes, err = hex.DecodeString(msg.Receiver[2:])
		if err != nil {
			return nil, fmt.Errorf("failed to decode receiver hex: %w", err)
		}
		// Left-pad EVM addresses to 32 bytes (required by TON router)
		receiverBytes = leftPadTo32(receiverBytes)
	}

	var tokenAmounts common.SnakedCell[router.TokenAmount]
	for _, ta := range msg.TokenAmounts {
		tokenAddr, parseErr := address.ParseAddr(ta.Token)
		if parseErr != nil {
			return nil, fmt.Errorf("failed to parse token address %q: %w", ta.Token, parseErr)
		}
		if err = c.fundSenderAccount(ctx, lggr, routerAddr, tokenAddr, ta.Amount); err != nil {
			return nil, err
		}
		tokenAmounts = append(tokenAmounts, router.TokenAmount{Amount: tlb.MustFromNano(ta.Amount, 9), Token: tokenAddr})
	}

	// Build CCIPSend request
	ccipSend := router.CCIPSend{
		QueryID:           0,
		DestChainSelector: msg.DestChainSel,
		Receiver:          receiverBytes,
		Data:              msg.Data,
		TokenAmounts:      tokenAmounts,
		FeeToken:          tvm.NativeGRAMAddr,
		ExtraArgs:         extraArgsCell,
	}

	// Build TON chain
	tonChain := cldfton.Chain{
		ChainMetadata: cldfton.ChainMetadata{
			Selector: c.chainSel,
		},
		Client:        c.client,
		Wallet:        c.wallet,
		WalletAddress: c.wallet.WalletAddress(),
	}

	// Build state provider with Router and FeeQuoter addresses
	stateProvider := &mapStateProvider{
		addresses: map[datastore.ContractType]string{
			"Router":    routerAddr.String(),
			"FeeQuoter": fqAddr.String(),
		},
	}

	// Call SendCCIPMessage from deployment/testadapter
	seqNum, event, err := testadapter.SendCCIPMessage(ctx, tonChain, stateProvider, c.chainSel, ccipSend)
	if err != nil {
		return nil, err
	}

	// Extract messageID from event
	messageIDBytes, ok := event.([]byte)
	if !ok {
		return nil, fmt.Errorf("expected []byte messageID, got %T", event)
	}

	messageID := hex.EncodeToString(messageIDBytes)
	lggr.Infow("CCIP message sent from TON", "seqNum", seqNum, "messageID", messageID)

	return &lib.SendResult{
		SeqNum:    seqNum,
		MessageID: messageID,
		TxHash:    "", // TON doesn't have simple tx hash concept
		BlockNum:  0,  // Not easily available
	}, nil
}

func (c *Client) GetCurrentBlock(ctx context.Context) (uint64, error) {
	mc, err := c.client.CurrentMasterchainInfo(ctx)
	if err != nil {
		return 0, err
	}
	return uint64(mc.SeqNo), nil
}

func (c *Client) WaitForMessageReceived(ctx context.Context, lggr logger.Logger, receiver string, messageID string, expectedData string, startBlock uint64) error {
	receiverAddr, err := address.ParseAddr(receiver)
	if err != nil {
		return fmt.Errorf("failed to parse receiver address: %w", err)
	}

	lggr.Infow("Waiting for Receiver_CCIPReceiveV2 event", "receiver", lib.RedactAddress(receiver), "messageID", messageID, "startBlock", startBlock)

	eventName := "Receiver_CCIPMessageReceived"
	eventSig := tonhash.CRC32(eventName)
	lp, err := c.startEventPoller(ctx, lggr, receiverAddr, eventName, tonlogpoller.DefaultConfigSet)
	if err != nil {
		return err
	}
	defer lp.Close()

	// Query configuration
	queryInterval := 500 * time.Millisecond
	progressLogInterval := lib.ProgressLogInterval
	ticker := time.NewTicker(queryInterval)
	defer ticker.Stop()

	progressTicker := time.NewTicker(progressLogInterval)
	defer progressTicker.Stop()

	startTime := time.Now()
	seenEvents := make(map[string]bool)

	for {
		select {
		case <-ctx.Done():
			return ctx.Err()

		case <-progressTicker.C:
			lggr.Infow("Still waiting for Receiver_CCIPReceiveV2",
				"receiver", lib.RedactAddress(receiver),
				"elapsed", time.Since(startTime).Round(time.Second).String())

		case <-ticker.C:
			logs, _, _, err := lp.NewQuery().
				WithSource(receiverAddr).
				WithEventSig(eventSig).
				Execute(ctx)
			if err != nil {
				lggr.Warnw("Failed to query logs", "error", err)
				continue
			}

			events, err := tonlpquery.DecodedLogs[ccip_receiver.CCIPMessageReceived](logs)
			if err != nil {
				lggr.Warnw("Failed to decode logs", "error", err)
				continue
			}

			for _, event := range events {
				// Deduplicate events using tx logical time and message index
				eventKey := fmt.Sprintf("%d-%d", event.TxLT, event.MsgIndex)
				if seenEvents[eventKey] {
					continue
				}
				seenEvents[eventKey] = true
				receivedMessageID := hex.EncodeToString(event.TypedData.Message.MessageID)

				// Match on messageID if provided
				if messageID != "" && receivedMessageID != messageID {
					continue
				}

				// Decode and match data if expectedData provided
				if expectedData != "" && event.TypedData.Message.Data != nil {
					dataSlice, err := event.TypedData.Message.Data.BeginParse()
					if err != nil {
						lggr.Warnw("Failed to begin parsing data cell", "error", err)
						continue
					}
					if dataSlice.BitsLeft() > 0 {
						dataBits, err := dataSlice.LoadSlice(dataSlice.BitsLeft())
						if err == nil {
							gotData := string(dataBits)
							if gotData != expectedData {
								continue
							}
						}
					}
				}

				lggr.Infow("CCIPMessageReceived event found",
					"messageID", receivedMessageID,
					"txLT", event.TxLT,
					"block", event.Block.SeqNo)
				return nil
			}
		}
	}
}

// startEventPoller starts a logpoller watching addr's external-out events named eventName.
func (c *Client) startEventPoller(ctx context.Context, lggr logger.Logger, addr *address.Address, eventName string, cfg tonlogpoller.Config) (tonlogpoller.Service, error) {
	chainID := strconv.FormatUint(c.chainSel, 10)
	clientProvider := func(ctx context.Context) (ton.APIClientWrapped, error) {
		return c.client.WithRetryTimeout(lib.TONClientRetries, lib.TONClientRetryTimeout), nil
	}

	lp, err := tonlogpoller.NewServiceWith(ctx, lggr, chainID, clientProvider,
		&tonlogpoller.ServiceOptions{
			Config:      cfg,
			FilterStore: tonlpstore.NewFilterStore(chainID, lggr),
			TxLoader:    tonlploader.New(lggr, clientProvider),
			LogStore:    tonlpstore.NewLogStore(chainID, lggr),
		},
		[]tonlpmodels.Filter{{
			Name:     fmt.Sprintf("%s-%s", addr.String(), eventName),
			Address:  addr,
			EventSig: tonhash.CRC32(eventName),
			MsgType:  tlb.MsgTypeExternalOut,
		}},
	)
	if err != nil {
		return nil, fmt.Errorf("failed to create logpoller: %w", err)
	}
	if err := lp.Start(ctx); err != nil {
		_ = lp.Close()
		return nil, fmt.Errorf("failed to start logpoller: %w", err)
	}
	return lp, nil
}

func (c *Client) GetBalance(ctx context.Context, addrStr string) (string, error) {
	addr, err := address.ParseAddr(addrStr)
	if err != nil {
		return "", fmt.Errorf("failed to parse address: %w", err)
	}

	mc, err := c.client.CurrentMasterchainInfo(ctx)
	if err != nil {
		return "", fmt.Errorf("failed to get masterchain info: %w", err)
	}

	acc, err := c.client.WaitForBlock(mc.SeqNo).GetAccount(ctx, mc, addr)
	if err != nil {
		return "", fmt.Errorf("failed to get account: %w", err)
	}

	if !acc.IsActive {
		return "0", nil
	}

	// Convert nanoTON to TON (divide by 10^9)
	// acc.State.Balance is tlb.Coins which contains a *big.Int
	tonAmount := acc.State.Balance.Nano()
	ton := new(big.Float).Quo(new(big.Float).SetInt(tonAmount), new(big.Float).SetInt64(1e9))
	return ton.Text('f', 9), nil
}

func (c *Client) GetWalletAddress() (string, error) {
	if c.wallet == nil {
		return "", errors.New("wallet not initialized")
	}
	return c.wallet.Address().String(), nil
}

// mapStateProvider implements testadapters.StateProvider using a simple address map.
type mapStateProvider struct {
	addresses map[datastore.ContractType]string
}

var _ testadapters.StateProvider = (*mapStateProvider)(nil)

func (p *mapStateProvider) GetAddress(ty datastore.ContractType, _ ...string) (string, error) {
	addr, ok := p.addresses[ty]
	if !ok {
		return "", fmt.Errorf("address not found for contract type: %s", ty)
	}
	return addr, nil
}
