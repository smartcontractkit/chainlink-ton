package codec

import (
	"testing"

	"github.com/stretchr/testify/require"
	"github.com/xssnick/tonutils-go/tvm/cell"

	"github.com/smartcontractkit/chainlink-ton/cciplib/ccip/bindings/common"
)

func sharedRefDAG() *cell.Cell {
	c := cell.BeginCell().EndCell()
	for i := 0; i < 20; i++ {
		c = cell.BeginCell().MustStoreRef(c).MustStoreRef(c).EndCell()
	}
	return c
}

func TestFromBOCRejectsExpandedTreeBudget(t *testing.T) {
	// Each level references the previous cell twice, so 21 unique cells encode
	// 2^21-1 reference paths. This is valid on TVM, but expanding every path
	// would materialize millions of nodes; the decode budget rejects it.
	_, err := fromBOC(sharedRefDAG().ToBOC())
	require.Error(t, err)
	require.ErrorIs(t, err, common.ErrDecodeBudget)
	require.Contains(t, err.Error(), "exceeds decode limits")
}

func TestFromBOCAcceptsExplicitLimits(t *testing.T) {
	// The same TVM-valid DAG is accepted when the caller raises the budget.
	_, err := fromBOC(sharedRefDAG().ToBOC(), common.DecodeLimits{
		MaxCells: 1 << 22,
		MaxBytes: 1 << 22,
	})
	require.NoError(t, err)
}
