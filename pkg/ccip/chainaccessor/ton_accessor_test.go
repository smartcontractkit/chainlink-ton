package chainaccessor

import (
	"context"
	"encoding/hex"
	"math/big"
	"testing"
	"time"

	"github.com/stretchr/testify/require"
	"github.com/xssnick/tonutils-go/address"
	"github.com/xssnick/tonutils-go/tlb"
	"github.com/xssnick/tonutils-go/ton"
	"github.com/xssnick/tonutils-go/tvm/cell"
	"go.uber.org/zap/zapcore"

	"github.com/smartcontractkit/chainlink-common/pkg/logger"
	"github.com/smartcontractkit/chainlink-common/pkg/types/ccip/consts"
	"github.com/smartcontractkit/chainlink-common/pkg/types/ccipocr3"
	"github.com/smartcontractkit/chainlink-common/pkg/types/query/primitives"

	"github.com/smartcontractkit/chainlink-ton/cciplib/ccip/bindings/ocr"
	"github.com/smartcontractkit/chainlink-ton/cciplib/ton/hash"
	"github.com/smartcontractkit/chainlink-ton/cciplib/ton/tlbe"
	"github.com/smartcontractkit/chainlink-ton/pkg/ccip/bindings/offramp"
	"github.com/smartcontractkit/chainlink-ton/pkg/logpoller"
	"github.com/smartcontractkit/chainlink-ton/pkg/logpoller/models"
	"github.com/smartcontractkit/chainlink-ton/pkg/logpoller/query"
	inmemory "github.com/smartcontractkit/chainlink-ton/pkg/logpoller/store/memory"
)

type queryOnlyLogPoller struct {
	logpoller.Service
	store logpoller.LogStore
}

func (p queryOnlyLogPoller) NewQuery() query.Builder {
	return query.NewQueryBuilder(p.store)
}

func TestProcessCommitReports_KeepsMerkleRootWhenPricesFail(t *testing.T) {
	a := &TONAccessor{lggr: logger.Test(t)}
	root := &ocr.MerkleRoot{
		SourceChainSelector: 1,
		OnRampAddress:       []byte{0x01},
		MinSeqNr:            1,
		MaxSeqNr:            2,
		MerkleRoot:          make([]byte, 32),
	}
	ts := time.Unix(1_700_000_000, 0)
	logs := []models.TypedLog[offramp.CommitReportAccepted]{{
		Log: models.Log{TxTimestamp: ts, MCBlockSeqno: 10},
		TypedData: offramp.CommitReportAccepted{
			MerkleRoot: root,
			PriceUpdates: &ocr.PriceUpdates{
				// A nil execution gas price passes validation but can't be packed.
				GasPriceUpdates: []ocr.GasPriceUpdate{{
					DestChainSelector:        2,
					DataAvailabilityGasPrice: tlbe.BigUint112{Int: big.NewInt(1)},
				}},
			},
		},
	}}

	reports := a.processCommitReports(context.Background(), logs, ts)
	require.Len(t, reports, 1)
	require.Equal(t, []ccipocr3.MerkleRootChain{a.processMerkleRoot(root)}, reports[0].Report.UnblessedMerkleRoots)
	require.Empty(t, reports[0].Report.PriceUpdates.GasPriceUpdates)
	require.Empty(t, reports[0].Report.PriceUpdates.TokenPriceUpdates)
}

func TestCommitReportsGTETimestamp_SkipsUndecodableLog(t *testing.T) {
	const chainID = "test-chain"
	offRampAddr := address.NewAddress(0, 0, make([]byte, 32))
	ts := time.Unix(1_700_000_000, 0)

	reportCell := func(seqNr uint64) *cell.Cell {
		c, err := tlb.ToCell(offramp.CommitReportAccepted{MerkleRoot: &ocr.MerkleRoot{
			SourceChainSelector: 1,
			OnRampAddress:       []byte{0x01},
			MinSeqNr:            seqNr,
			MaxSeqNr:            seqNr,
			MerkleRoot:          make([]byte, 32),
		}})
		require.NoError(t, err)
		return c
	}
	// Has the merkle root presence bit, so it passes the query filter, but no merkle root.
	undecodable := cell.BeginCell().MustStoreBoolBit(true).EndCell()

	logs := make([]models.Log, 0, 3)
	for i, data := range []*cell.Cell{reportCell(1), undecodable, reportCell(2)} {
		n := uint32(i + 1) //nolint:gosec // small test index
		logs = append(logs, models.Log{
			ChainID:      chainID,
			Address:      offRampAddr,
			EventSig:     hash.CRC32(consts.EventNameCommitReportAccepted),
			Data:         data,
			TxHash:       models.TxHash{byte(n)},
			TxLT:         uint64(n),
			TxTimestamp:  ts.Add(time.Duration(n) * time.Second),
			Block:        &ton.BlockIDExt{SeqNo: 100 + n},
			MCBlockSeqno: 200 + n,
		})
	}

	lggr, observed := logger.TestObserved(t, zapcore.ErrorLevel)
	store := inmemory.NewLogStore(chainID, lggr)
	_, err := store.SaveLogs(t.Context(), logs, logpoller.DefaultConfigSet.BatchInsertSize, logpoller.DefaultConfigSet.MinBatchSize)
	require.NoError(t, err)

	a := &TONAccessor{
		lggr:      lggr,
		logPoller: queryOnlyLogPoller{store: store},
		bindings:  map[string]*address.Address{consts.ContractNameOffRamp: offRampAddr},
	}

	reports, err := a.CommitReportsGTETimestamp(t.Context(), ts, primitives.Finalized, 10)
	require.NoError(t, err)
	require.Len(t, reports, 2)
	require.Equal(t, ccipocr3.SeqNum(1), reports[0].Report.UnblessedMerkleRoots[0].SeqNumsRange.Start())
	require.Equal(t, ccipocr3.SeqNum(2), reports[1].Report.UnblessedMerkleRoots[0].SeqNumsRange.Start())

	skipped := observed.FilterMessage("skipping undecodable CommitReportAccepted log").All()
	require.Len(t, skipped, 1)
	fields := skipped[0].ContextMap()
	require.Equal(t, hex.EncodeToString(logs[1].TxHash[:]), fields["txHash"])
	require.EqualValues(t, logs[1].MCBlockSeqno, fields["mcBlockSeqno"])
}
