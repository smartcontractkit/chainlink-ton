package chainaccessor

import (
	"context"
	"math/big"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"github.com/smartcontractkit/chainlink-common/pkg/logger"
	"github.com/smartcontractkit/chainlink-common/pkg/types/ccipocr3"

	"github.com/smartcontractkit/chainlink-ton/cciplib/ccip/bindings/ocr"
	"github.com/smartcontractkit/chainlink-ton/cciplib/ton/tlbe"
	"github.com/smartcontractkit/chainlink-ton/pkg/ccip/bindings/offramp"
	"github.com/smartcontractkit/chainlink-ton/pkg/logpoller/models"
)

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
