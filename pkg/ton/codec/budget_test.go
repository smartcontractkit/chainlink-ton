package codec

import (
	"testing"

	"github.com/stretchr/testify/require"
	"github.com/xssnick/tonutils-go/tvm/cell"
)

func sharedDAG(depth int) *cell.Cell {
	root := cell.BeginCell().MustStoreUInt(0, 8).EndCell()
	for i := 0; i < depth; i++ {
		root = cell.BeginCell().
			MustStoreRef(root).
			MustStoreRef(root).
			EndCell()
	}
	return root
}

func linearChain(depth int) *cell.Cell {
	root := cell.BeginCell().MustStoreUInt(0, 8).EndCell()
	for i := 0; i < depth; i++ {
		root = cell.BeginCell().MustStoreRef(root).EndCell()
	}
	return root
}

func memoizedDepthCell(reverse bool) *cell.Cell {
	wrap := func(c *cell.Cell) *cell.Cell {
		return cell.BeginCell().MustStoreRef(c).EndCell()
	}

	tail := cell.BeginCell().MustStoreUInt(0, 8).EndCell()
	tail = wrap(wrap(tail))
	prefix := wrap(tail)

	// The tail is reached first through a shallow path. The prefix reaches the
	// same tail one level deeper, so the memoized tail must still be depth-checked.
	b := cell.BeginCell()
	if reverse {
		b.MustStoreRef(prefix)
		b.MustStoreRef(tail)
	} else {
		b.MustStoreRef(tail)
		b.MustStoreRef(prefix)
	}
	return b.EndCell()
}

func TestCheckExpandedCellBudget(t *testing.T) {
	t.Run("linear chain passes", func(t *testing.T) {
		require.NoError(t, CheckExpandedCellBudget(linearChain(100), ExpandedCellBudget{MaxCells: 1024}))
	})

	t.Run("shared DAG fails", func(t *testing.T) {
		require.ErrorIs(t, CheckExpandedCellBudget(sharedDAG(10), ExpandedCellBudget{MaxCells: 1024}), ErrExpandedCellLimit)
	})

	t.Run("larger budget passes", func(t *testing.T) {
		require.NoError(t, CheckExpandedCellBudget(sharedDAG(10), ExpandedCellBudget{MaxCells: 4096}))
	})

	t.Run("default budget rejects deep DAG", func(t *testing.T) {
		require.ErrorIs(t, CheckExpandedCellBudget(sharedDAG(20)), ErrExpandedCellLimit)
	})

	t.Run("max-depth linear passes", func(t *testing.T) {
		require.NoError(t, CheckExpandedCellBudget(linearChain(1024)))
	})

	t.Run("depth budget fails", func(t *testing.T) {
		require.ErrorIs(t, CheckExpandedCellBudget(linearChain(10), ExpandedCellBudget{MaxDepth: 5}), ErrExpandedCellLimit)
	})

	t.Run("memoized subtree depth is checked per path", func(t *testing.T) {
		for _, reverse := range []bool{false, true} {
			root := memoizedDepthCell(reverse)
			require.ErrorIs(t, CheckExpandedCellBudget(root, ExpandedCellBudget{MaxDepth: 3}), ErrExpandedCellLimit)
		}
	})

	t.Run("nil passes", func(t *testing.T) {
		require.NoError(t, CheckExpandedCellBudget(nil))
	})
}

func BenchmarkCheckExpandedCellBudget(b *testing.B) {
	c := linearChain(1024)
	b.ReportAllocs()
	for i := 0; i < b.N; i++ {
		if err := CheckExpandedCellBudget(c); err != nil {
			b.Fatal(err)
		}
	}
}
