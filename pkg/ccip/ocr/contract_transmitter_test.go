package ocr

import (
	"context"
	"errors"
	"math"
	"math/big"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"github.com/xssnick/tonutils-go/address"
	"github.com/xssnick/tonutils-go/tlb"

	"github.com/smartcontractkit/libocr/offchainreporting2plus/ocr3types"
	ocrtypes "github.com/smartcontractkit/libocr/offchainreporting2plus/types"

	"github.com/smartcontractkit/chainlink-common/pkg/logger"
	commontypes "github.com/smartcontractkit/chainlink-common/pkg/types"

	"github.com/smartcontractkit/chainlink-ton/cciplib/ccip/bindings/common"
	"github.com/smartcontractkit/chainlink-ton/cciplib/ccip/bindings/ocr"
	"github.com/smartcontractkit/chainlink-ton/cciplib/ton/tlbe"
	"github.com/smartcontractkit/chainlink-ton/cciplib/ton/tvm"
	"github.com/smartcontractkit/chainlink-ton/pkg/ton/tracetracking"
	"github.com/smartcontractkit/chainlink-ton/pkg/txm"
)

func TestGetReportTxInfo(t *testing.T) {
	cfg := &Config{
		CommitPriceUpdateOnlyCostTON: 0.05,
		CommitPriceAndRootCostTON:    0.08,
		ExecuteCostTON:               0.1,
		ExecuteCostTONTokenTransfer:  0.2,
		MaxExecuteValueTON:           5,
	}

	t.Run("execute report with gas limit", func(t *testing.T) {
		// Create an execute report with 0.5 TON gas limit
		gasLimit := tlb.MustFromTON("0.5")
		onrampAddr := common.CrossChainAddress{0x01, 0x02, 0x03, 0x04, 0x05}
		executeReport := ocr.ExecuteReport{
			SourceChainSelector: 123,
			Message: ocr.Any2TVMRampMessage{
				Header: ocr.RampMessageHeader{
					MessageID:           make([]byte, 32),
					SourceChainSelector: 123,
					DestChainSelector:   456,
					SequenceNumber:      1,
					Nonce:               1,
				},
				Sender:       onrampAddr,
				Data:         []byte("test data"),
				Receiver:     address.MustParseAddr("EQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAM9c"),
				GasLimit:     gasLimit,
				TokenAmounts: nil,
			},
			OffChainTokenData: common.LispList[common.LispList[common.SnakeBytes]]{},
			Proofs:            common.SnakedCell[common.Proof]{},
			ProofFlagBits:     tlbe.BigUint256{Int: big.NewInt(0)},
		}

		reportCell, err := tlb.ToCell(executeReport)
		require.NoError(t, err)

		reportBytes := reportCell.ToBOC()

		// Test: ExecuteCostTON (0.1) + gasLimit (0.5) = 0.6 TON
		txID, cost, returnedGasLimit, err := getReportTxInfo(reportBytes, 1, cfg)
		require.NoError(t, err)

		// Verify txID format for execute report
		assert.Contains(t, txID, "seq-1-msg-")

		// Verify gas limit is returned
		require.NotNil(t, returnedGasLimit)
		assert.Equal(t, gasLimit.Nano(), returnedGasLimit.Nano(),
			"expected gas limit %s, got %s", gasLimit.String(), returnedGasLimit.String())

		// Verify cost is returned
		require.NotNil(t, cost)
		expectedCost := tlb.MustFromTON("0.6")
		assert.Equal(t, expectedCost.Nano(), cost.Nano(),
			"expected cost %s, got %s", expectedCost.String(), cost.String())
	})

	t.Run("execute report with large gas limit", func(t *testing.T) {
		gasLimit := tlb.MustFromTON("1.25")
		onrampAddr := common.CrossChainAddress{0x01, 0x02, 0x03, 0x04, 0x05}
		executeReport := ocr.ExecuteReport{
			SourceChainSelector: 123,
			Message: ocr.Any2TVMRampMessage{
				Header: ocr.RampMessageHeader{
					MessageID:           make([]byte, 32),
					SourceChainSelector: 123,
					DestChainSelector:   456,
					SequenceNumber:      1,
					Nonce:               1,
				},
				Sender:       onrampAddr,
				Data:         []byte("test data"),
				Receiver:     address.MustParseAddr("EQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAM9c"),
				GasLimit:     gasLimit,
				TokenAmounts: nil,
			},
			OffChainTokenData: common.LispList[common.LispList[common.SnakeBytes]]{},
			Proofs:            common.SnakedCell[common.Proof]{},
			ProofFlagBits:     tlbe.BigUint256{Int: big.NewInt(0)},
		}

		reportCell, err := tlb.ToCell(executeReport)
		require.NoError(t, err)

		reportBytes := reportCell.ToBOC()

		// Test: ExecuteCostTON (0.1) + gasLimit (1.25) = 1.35 TON
		txID, cost, returnedGasLimit, err := getReportTxInfo(reportBytes, 2, cfg)
		require.NoError(t, err)

		// Verify txID format for execute report
		assert.Contains(t, txID, "seq-2-msg-")

		// Verify gas limit is returned
		require.NotNil(t, returnedGasLimit)
		assert.Equal(t, gasLimit.Nano(), returnedGasLimit.Nano(),
			"expected gas limit %s, got %s", gasLimit.String(), returnedGasLimit.String())

		// Verify cost is returned
		require.NotNil(t, cost)
		expectedCost := tlb.MustFromTON("1.35")
		assert.Equal(t, expectedCost.Nano(), cost.Nano(),
			"expected cost %s, got %s", expectedCost.String(), cost.String())
	})

	t.Run("execute report with single token transfer", func(t *testing.T) {
		gasLimit := tlb.MustFromTON("0.5")
		destGasAmount := tlb.MustFromTON("0.3")
		onrampAddr := common.CrossChainAddress{0x01, 0x02, 0x03, 0x04, 0x05}
		destAddr := address.MustParseAddr("EQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAM9c")
		executeReport := ocr.ExecuteReport{
			SourceChainSelector: 123,
			Message: ocr.Any2TVMRampMessage{
				Header: ocr.RampMessageHeader{
					MessageID:           make([]byte, 32),
					SourceChainSelector: 123,
					DestChainSelector:   456,
					SequenceNumber:      1,
					Nonce:               1,
				},
				Sender:   onrampAddr,
				Data:     []byte("test data"),
				Receiver: destAddr,
				GasLimit: gasLimit,
				TokenAmounts: common.SnakedCell[ocr.Any2TVMTokenTransfer]{
					{
						SourcePoolAddress: onrampAddr,
						DestTokenAddress:  destAddr,
						DestGasAmount:     &destGasAmount,
						Amount:            tlbe.BigUint256{Int: big.NewInt(1000)},
					},
				},
			},
			OffChainTokenData: common.LispList[common.LispList[common.SnakeBytes]]{},
			Proofs:            common.SnakedCell[common.Proof]{},
			ProofFlagBits:     tlbe.BigUint256{Int: big.NewInt(0)},
		}

		reportCell, err := tlb.ToCell(executeReport)
		require.NoError(t, err)

		reportBytes := reportCell.ToBOC()

		// Test: ExecuteCostTON (0.1) + gasLimit (0.5) + ExecuteCostTONTokenTransfer (0.2) + destGasAmount (0.3) = 1.1 TON
		txID, cost, returnedGasLimit, err := getReportTxInfo(reportBytes, 3, cfg)
		require.NoError(t, err)

		assert.Contains(t, txID, "seq-3-msg-")

		require.NotNil(t, returnedGasLimit)
		assert.Equal(t, gasLimit.Nano(), returnedGasLimit.Nano(),
			"expected gas limit %s, got %s", gasLimit.String(), returnedGasLimit.String())

		require.NotNil(t, cost)
		expectedCost := tlb.MustFromTON("1.1")
		assert.Equal(t, expectedCost.Nano(), cost.Nano(),
			"expected cost %s, got %s", expectedCost.String(), cost.String())
	})

	t.Run("execute report with multiple token transfers", func(t *testing.T) {
		gasLimit := tlb.MustFromTON("0.5")
		destGasAmount1 := tlb.MustFromTON("0.1")
		destGasAmount2 := tlb.MustFromTON("0.4")
		onrampAddr := common.CrossChainAddress{0x01, 0x02, 0x03, 0x04, 0x05}
		destAddr := address.MustParseAddr("EQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAM9c")
		executeReport := ocr.ExecuteReport{
			SourceChainSelector: 123,
			Message: ocr.Any2TVMRampMessage{
				Header: ocr.RampMessageHeader{
					MessageID:           make([]byte, 32),
					SourceChainSelector: 123,
					DestChainSelector:   456,
					SequenceNumber:      1,
					Nonce:               1,
				},
				Sender:   onrampAddr,
				Data:     []byte("test data"),
				Receiver: destAddr,
				GasLimit: gasLimit,
				TokenAmounts: common.SnakedCell[ocr.Any2TVMTokenTransfer]{
					{
						SourcePoolAddress: onrampAddr,
						DestTokenAddress:  destAddr,
						DestGasAmount:     &destGasAmount1,
						Amount:            tlbe.BigUint256{Int: big.NewInt(1000)},
					},
					{
						SourcePoolAddress: onrampAddr,
						DestTokenAddress:  destAddr,
						DestGasAmount:     &destGasAmount2,
						Amount:            tlbe.BigUint256{Int: big.NewInt(2000)},
					},
				},
			},
			OffChainTokenData: common.LispList[common.LispList[common.SnakeBytes]]{},
			Proofs:            common.SnakedCell[common.Proof]{},
			ProofFlagBits:     tlbe.BigUint256{Int: big.NewInt(0)},
		}

		reportCell, err := tlb.ToCell(executeReport)
		require.NoError(t, err)

		reportBytes := reportCell.ToBOC()

		// Test: ExecuteCostTON (0.1) + gasLimit (0.5) +
		// 2 * ExecuteCostTONTokenTransfer (0.2 each) + destGasAmounts (0.1 + 0.4) = 1.5 TON
		txID, cost, returnedGasLimit, err := getReportTxInfo(reportBytes, 4, cfg)
		require.NoError(t, err)

		assert.Contains(t, txID, "seq-4-msg-")

		require.NotNil(t, returnedGasLimit)
		assert.Equal(t, gasLimit.Nano(), returnedGasLimit.Nano(),
			"expected gas limit %s, got %s", gasLimit.String(), returnedGasLimit.String())

		require.NotNil(t, cost)
		expectedCost := tlb.MustFromTON("1.5")
		assert.Equal(t, expectedCost.Nano(), cost.Nano(),
			"expected cost %s, got %s", expectedCost.String(), cost.String())
	})

	t.Run("commit report price only (no merkle roots)", func(t *testing.T) {
		commitReport := ocr.CommitReport{
			PriceUpdates: &ocr.PriceUpdates{
				TokenPriceUpdates: common.SnakedCell[ocr.TokenPriceUpdate]{
					{
						SourceToken: address.MustParseAddr("EQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAM9c"),
						UsdPerToken: tlbe.BigUint224{Int: big.NewInt(1000000)},
					},
				},
				GasPriceUpdates: common.SnakedCell[ocr.GasPriceUpdate]{
					{
						DestChainSelector:        456,
						ExecutionGasPrice:        tlbe.BigUint112{Int: big.NewInt(500000)},
						DataAvailabilityGasPrice: tlbe.BigUint112{Int: big.NewInt(0)},
					},
				},
			},
			MerkleRoots: common.SnakedCell[ocr.MerkleRoot]{}, // No merkle roots
		}

		reportCell, err := tlb.ToCell(commitReport)
		require.NoError(t, err)

		reportBytes := reportCell.ToBOC()

		// Test: CommitPriceUpdateOnlyCostTON (0.05) only
		txID, cost, gasLimit, err := getReportTxInfo(reportBytes, 10, cfg)
		require.NoError(t, err)

		assert.Equal(t, "seq-10", txID)
		assert.Nil(t, gasLimit)

		// Verify cost is returned
		require.NotNil(t, cost)
		expectedCost := tlb.MustFromTON("0.05")
		assert.Equal(t, expectedCost.Nano(), cost.Nano(),
			"expected cost %s, got %s", expectedCost.String(), cost.String())
	})

	t.Run("commit report with one merkle root", func(t *testing.T) {
		// Create a commit report with 1 merkle root
		onrampAddr := common.CrossChainAddress{0x01, 0x02, 0x03, 0x04, 0x05}
		commitReport := ocr.CommitReport{
			PriceUpdates: nil,
			MerkleRoots: common.SnakedCell[ocr.MerkleRoot]{
				{
					SourceChainSelector: 123,
					OnRampAddress:       onrampAddr,
					MinSeqNr:            1,
					MaxSeqNr:            1,
					MerkleRoot:          make([]byte, 32),
				},
			},
		}

		reportCell, err := tlb.ToCell(commitReport)
		require.NoError(t, err)

		reportBytes := reportCell.ToBOC()

		// Test: CommitPriceAndRootCostTON (0.08) - doesn't matter how many roots
		txID, cost, gasLimit, err := getReportTxInfo(reportBytes, 20, cfg)
		require.NoError(t, err)

		// Verify txID format for commit report
		assert.Equal(t, "seq-20", txID)

		// Verify no gas limit for commit report
		assert.Nil(t, gasLimit)

		// Verify cost is returned
		require.NotNil(t, cost)
		expectedCost := tlb.MustFromTON("0.08")
		assert.Equal(t, expectedCost.Nano(), cost.Nano(),
			"expected cost %s, got %s", expectedCost.String(), cost.String())
	})

	t.Run("commit report with three merkle roots", func(t *testing.T) {
		// Create a commit report with 3 merkle roots
		onrampAddr1 := common.CrossChainAddress{0x01, 0x02, 0x03, 0x04, 0x05}
		onrampAddr2 := common.CrossChainAddress{0x06, 0x07, 0x08, 0x09, 0x0a}
		onrampAddr3 := common.CrossChainAddress{0x0b, 0x0c, 0x0d, 0x0e, 0x0f}
		commitReport := ocr.CommitReport{
			PriceUpdates: nil,
			MerkleRoots: common.SnakedCell[ocr.MerkleRoot]{
				{
					SourceChainSelector: 123,
					OnRampAddress:       onrampAddr1,
					MinSeqNr:            1,
					MaxSeqNr:            1,
					MerkleRoot:          make([]byte, 32),
				},
				{
					SourceChainSelector: 456,
					OnRampAddress:       onrampAddr2,
					MinSeqNr:            2,
					MaxSeqNr:            2,
					MerkleRoot:          make([]byte, 32),
				},
				{
					SourceChainSelector: 789,
					OnRampAddress:       onrampAddr3,
					MinSeqNr:            3,
					MaxSeqNr:            3,
					MerkleRoot:          make([]byte, 32),
				},
			},
		}

		reportCell, err := tlb.ToCell(commitReport)
		require.NoError(t, err)

		reportBytes := reportCell.ToBOC()

		// Test: CommitPriceAndRootCostTON (0.08) - same cost regardless of number of roots
		txID, cost, gasLimit, err := getReportTxInfo(reportBytes, 30, cfg)
		require.NoError(t, err)

		// Verify txID format for commit report
		assert.Equal(t, "seq-30", txID)

		// Verify no gas limit for commit report
		assert.Nil(t, gasLimit)

		// Verify cost is returned
		require.NotNil(t, cost)
		expectedCost := tlb.MustFromTON("0.08")
		assert.Equal(t, expectedCost.Nano(), cost.Nano(),
			"expected cost %s, got %s", expectedCost.String(), cost.String())
	})

	t.Run("commit report with merkle roots and price updates", func(t *testing.T) {
		// Create a commit report with both merkle roots and price updates
		onrampAddr1 := common.CrossChainAddress{0x01, 0x02, 0x03, 0x04, 0x05}
		onrampAddr2 := common.CrossChainAddress{0x06, 0x07, 0x08, 0x09, 0x0a}
		commitReport := ocr.CommitReport{
			PriceUpdates: &ocr.PriceUpdates{
				TokenPriceUpdates: common.SnakedCell[ocr.TokenPriceUpdate]{
					{
						SourceToken: address.MustParseAddr("EQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAM9c"),
						UsdPerToken: tlbe.BigUint224{Int: big.NewInt(1000000)},
					},
				},
				GasPriceUpdates: common.SnakedCell[ocr.GasPriceUpdate]{
					{
						DestChainSelector:        456,
						ExecutionGasPrice:        tlbe.BigUint112{Int: big.NewInt(500000)},
						DataAvailabilityGasPrice: tlbe.BigUint112{Int: big.NewInt(0)},
					},
				},
			},
			MerkleRoots: common.SnakedCell[ocr.MerkleRoot]{
				{
					SourceChainSelector: 123,
					OnRampAddress:       onrampAddr1,
					MinSeqNr:            1,
					MaxSeqNr:            2,
					MerkleRoot:          make([]byte, 32),
				},
				{
					SourceChainSelector: 456,
					OnRampAddress:       onrampAddr2,
					MinSeqNr:            1,
					MaxSeqNr:            1,
					MerkleRoot:          make([]byte, 32),
				},
			},
		}

		reportCell, err := tlb.ToCell(commitReport)
		require.NoError(t, err)

		reportBytes := reportCell.ToBOC()

		// Test: CommitPriceAndRootCostTON (0.08) - has merkle roots
		txID, cost, gasLimit, err := getReportTxInfo(reportBytes, 40, cfg)
		require.NoError(t, err)

		// Verify txID format for commit report
		assert.Equal(t, "seq-40", txID)

		// Verify no gas limit for commit report
		assert.Nil(t, gasLimit)

		// Verify cost is returned
		require.NotNil(t, cost)
		expectedCost := tlb.MustFromTON("0.08")
		assert.Equal(t, expectedCost.Nano(), cost.Nano(),
			"expected cost %s, got %s", expectedCost.String(), cost.String())
	})

	t.Run("invalid BOC data", func(t *testing.T) {
		invalidBytes := []byte("not a valid BOC")

		txID, _, _, err := getReportTxInfo(invalidBytes, 50, cfg)
		require.Error(t, err)
		assert.Contains(t, err.Error(), "failed to decode report BOC")
		assert.Equal(t, "seq-50", txID) // Should still return a valid txID
	})

	t.Run("custom config values", func(t *testing.T) {
		customCfg := &Config{
			CommitPriceUpdateOnlyCostTON: 0.2,
			CommitPriceAndRootCostTON:    0.3,
			ExecuteCostTON:               0.5,
		}

		// Create a commit report with 2 merkle roots
		onrampAddr1 := common.CrossChainAddress{0x01, 0x02, 0x03, 0x04, 0x05}
		onrampAddr2 := common.CrossChainAddress{0x06, 0x07, 0x08, 0x09, 0x0a}
		commitReport := ocr.CommitReport{
			PriceUpdates: nil,
			MerkleRoots: common.SnakedCell[ocr.MerkleRoot]{
				{
					SourceChainSelector: 123,
					OnRampAddress:       onrampAddr1,
					MinSeqNr:            1,
					MaxSeqNr:            1,
					MerkleRoot:          make([]byte, 32),
				},
				{
					SourceChainSelector: 456,
					OnRampAddress:       onrampAddr2,
					MinSeqNr:            2,
					MaxSeqNr:            2,
					MerkleRoot:          make([]byte, 32),
				},
			},
		}

		reportCell, err := tlb.ToCell(commitReport)
		require.NoError(t, err)

		reportBytes := reportCell.ToBOC()

		// Test: CommitPriceAndRootCostTON (0.3) with custom config
		txID, cost, gasLimit, err := getReportTxInfo(reportBytes, 60, customCfg)
		require.NoError(t, err)

		// Verify txID format for commit report
		assert.Equal(t, "seq-60", txID)

		// Verify no gas limit for commit report
		assert.Nil(t, gasLimit)

		// Verify cost is returned
		require.NotNil(t, cost)
		expectedCost := tlb.MustFromTON("0.3")
		assert.Equal(t, expectedCost.Nano(), cost.Nano(),
			"expected cost %s, got %s", expectedCost.String(), cost.String())
	})
}

func executeReportBOC(t *testing.T, gasLimit tlb.Coins, destGasAmounts ...tlb.Coins) []byte {
	onrampAddr := common.CrossChainAddress{0x01, 0x02, 0x03, 0x04, 0x05}
	destAddr := address.MustParseAddr("EQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAM9c")
	tokens := make(common.SnakedCell[ocr.Any2TVMTokenTransfer], 0, len(destGasAmounts))
	for i := range destGasAmounts {
		tokens = append(tokens, ocr.Any2TVMTokenTransfer{
			SourcePoolAddress: onrampAddr,
			DestTokenAddress:  destAddr,
			DestGasAmount:     &destGasAmounts[i],
			Amount:            tlbe.BigUint256{Int: big.NewInt(1000)},
		})
	}
	report := ocr.ExecuteReport{
		SourceChainSelector: 123,
		Message: ocr.Any2TVMRampMessage{
			Header: ocr.RampMessageHeader{
				MessageID:           make([]byte, 32),
				SourceChainSelector: 123,
				DestChainSelector:   456,
				SequenceNumber:      1,
				Nonce:               1,
			},
			Sender:       onrampAddr,
			Data:         []byte("test data"),
			Receiver:     destAddr,
			GasLimit:     gasLimit,
			TokenAmounts: tokens,
		},
		OffChainTokenData: common.LispList[common.LispList[common.SnakeBytes]]{},
		Proofs:            common.SnakedCell[common.Proof]{},
		ProofFlagBits:     tlbe.BigUint256{Int: big.NewInt(0)},
	}
	c, err := tlb.ToCell(report)
	require.NoError(t, err)
	return c.ToBOC()
}

func TestGetReportTxInfoMaxExecuteValue(t *testing.T) {
	cfg := &Config{
		CommitPriceUpdateOnlyCostTON: 0.05,
		CommitPriceAndRootCostTON:    0.08,
		ExecuteCostTON:               0.1,
		ExecuteCostTONTokenTransfer:  0.2,
		MaxExecuteValueTON:           2,
	}

	tests := []struct {
		name    string
		report  []byte
		wantErr bool
	}{
		// 0.1 + 1.9 = 2
		{name: "at the cap", report: executeReportBOC(t, tlb.MustFromTON("1.9"))},
		{name: "gas limit above the cap", report: executeReportBOC(t, tlb.MustFromTON("1.900000001")), wantErr: true},
		// 0.1 + 1 + 0.2 + 0.7 = 2
		{name: "token transfer at the cap", report: executeReportBOC(t, tlb.MustFromTON("1"), tlb.MustFromTON("0.7"))},
		{name: "token dest gas above the cap", report: executeReportBOC(t, tlb.MustFromTON("1"), tlb.MustFromTON("0.8")), wantErr: true},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			txID, cost, gasLimit, err := getReportTxInfo(tt.report, 7, cfg)
			assert.Contains(t, txID, "seq-7-msg-")
			require.NotNil(t, gasLimit)
			if tt.wantErr {
				require.ErrorContains(t, err, "exceeds MaxExecuteValueTON")
				assert.Nil(t, cost)
				return
			}
			require.NoError(t, err)
			assert.Equal(t, tlb.MustFromTON("2").Nano(), cost.Nano())
		})
	}
}

func TestGetReportTxInfoInvalidCosts(t *testing.T) {
	for _, v := range []float64{0, -1, math.NaN(), math.Inf(1)} {
		cfg := DefaultConfigSet
		cfg.ExecuteCostTON = v
		_, _, _, err := getReportTxInfo(executeReportBOC(t, tlb.MustFromTON("0.1")), 1, &cfg)
		require.ErrorContains(t, err, "invalid ExecuteCostTON", "value %v", v)
	}
}

func TestGetReportTxInfoMaxExecuteValueSubMicroTON(t *testing.T) {
	cfg := DefaultConfigSet
	cfg.ExecuteCostTON = 0.1

	tests := []struct {
		name     string
		cap      float64
		gasLimit string
		wantErr  bool
	}{
		{name: "total at a fractional microTON cap", cap: 1.9999996, gasLimit: "1.8999996"},
		{name: "total 1 nanoTON over a fractional microTON cap", cap: 1.9999996, gasLimit: "1.899999601", wantErr: true},
		{name: "round total above a fractional microTON cap", cap: 1.9999996, gasLimit: "1.9", wantErr: true},
		{name: "total below a cap that 6 decimals would round down", cap: 2.0000004, gasLimit: "1.9000002"},
		{name: "total at a cap that 6 decimals would round down", cap: 2.0000004, gasLimit: "1.9000004"},
		{name: "total 1 nanoTON over a cap that 6 decimals would round down", cap: 2.0000004, gasLimit: "1.900000401", wantErr: true},
		{name: "nanoTON precision cap", cap: 2.000000001, gasLimit: "1.900000001"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			cfg.MaxExecuteValueTON = tt.cap
			require.NoError(t, cfg.ValidateConfig())
			_, cost, _, err := getReportTxInfo(executeReportBOC(t, tlb.MustFromTON(tt.gasLimit)), 1, &cfg)
			if tt.wantErr {
				require.ErrorContains(t, err, "exceeds MaxExecuteValueTON")
				return
			}
			require.NoError(t, err)
			gas := tlb.MustFromTON(tt.gasLimit)
			want, err := tlb.MustFromTON("0.1").Add(gas)
			require.NoError(t, err)
			assert.Equal(t, want.Nano(), cost.Nano())
		})
	}
}

func TestGetReportTxInfoPreservesNanoTONCosts(t *testing.T) {
	cfg := DefaultConfigSet
	cfg.ExecuteCostTON = 0.085000001
	cfg.ExecuteCostTONTokenTransfer = 0.0545007
	_, cost, _, err := getReportTxInfo(executeReportBOC(t, tlb.MustFromTON("1"), tlb.MustFromTON("0.2")), 1, &cfg)
	require.NoError(t, err)
	// 0.085000001 + 1 + 0.0545007 + 0.2
	assert.Equal(t, tlb.MustFromTON("1.339500701").Nano(), cost.Nano())
}

func TestParseOfframpAddress(t *testing.T) {
	t.Run("user-friendly address", func(t *testing.T) {
		const addrStr = "EQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAM9c"
		addr, err := parseOfframpAddress(addrStr)
		require.NoError(t, err)
		assert.True(t, addr.Equals(address.MustParseAddr(addrStr)))
	})

	t.Run("raw zero address", func(t *testing.T) {
		addr, err := parseOfframpAddress(tvm.ZeroAddressStr)
		require.NoError(t, err)
		assert.True(t, addr.Equals(tvm.ZeroAddress))
	})

	t.Run("raw address", func(t *testing.T) {
		const addrStr = "0:1111111111111111111111111111111111111111111111111111111111111111"
		addr, err := parseOfframpAddress(addrStr)
		require.NoError(t, err)
		assert.True(t, addr.Equals(address.MustParseRawAddr(addrStr)))
	})

	t.Run("invalid raw address", func(t *testing.T) {
		_, err := parseOfframpAddress("0:not-hex")
		require.Error(t, err)
	})

	t.Run("invalid address", func(t *testing.T) {
		_, err := parseOfframpAddress("not-an-address")
		require.Error(t, err)
	})

	t.Run("empty address", func(t *testing.T) {
		_, err := parseOfframpAddress("")
		require.Error(t, err)
	})
}

type fakeTxManager struct {
	enqueued []txm.Request
}

func (f *fakeTxManager) Start(context.Context) error    { return nil }
func (f *fakeTxManager) Close() error                   { return nil }
func (f *fakeTxManager) Ready() error                   { return nil }
func (f *fakeTxManager) HealthReport() map[string]error { return nil }
func (f *fakeTxManager) Name() string                   { return "fakeTxManager" }
func (f *fakeTxManager) InflightCount() (int, int)      { return 0, 0 }
func (f *fakeTxManager) Enqueue(req txm.Request) error {
	f.enqueued = append(f.enqueued, req)
	return nil
}

func (f *fakeTxManager) GetTransactionStatus(context.Context, uint64) (commontypes.TransactionStatus, tvm.ExitCode, tlb.Coins, error) {
	return 0, 0, tlb.Coins{}, errors.New("not implemented")
}

func (f *fakeTxManager) GetClient(context.Context) (tracetracking.SignedAPIClient, error) {
	return tracetracking.SignedAPIClient{}, errors.New("not implemented")
}

func TestTransmitRejectsZeroOfframpAddress(t *testing.T) {
	txm := &fakeTxManager{}
	transmitter, err := NewCCIPTransmitter(txm, logger.Test(t), tvm.ZeroAddressStr, CommitCallData, &Config{})
	require.NoError(t, err)

	err = transmitter.Transmit(
		t.Context(),
		ocrtypes.ConfigDigest{},
		1,
		ocr3types.ReportWithInfo[[]byte]{},
		nil,
	)
	require.ErrorContains(t, err, "zero offramp address placeholder")
	assert.Empty(t, txm.enqueued)
}
