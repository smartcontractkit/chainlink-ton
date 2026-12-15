package codec

import (
	"errors"
	"fmt"

	"github.com/xssnick/tonutils-go/tvm/cell"
)

const (
	// DefaultMaxExpandedCells is four times the TON per-message cell limit. A
	// linear message stays comfortably below it; a shared-cell DAG does not.
	DefaultMaxExpandedCells = 4 * (1 << 13)
	// DefaultMaxExpandedCellDepth is the TON cell tree depth limit.
	DefaultMaxExpandedCellDepth = 1024
)

// ErrExpandedCellLimit reports that a cell graph expands beyond the decoding
// budget when its references are followed as a tree.
var ErrExpandedCellLimit = errors.New("expanded cell tree exceeds budget")

// ExpandedCellBudget bounds the expanded tree a decoder may materialize.
// Zero fields use the corresponding default.
type ExpandedCellBudget struct {
	MaxCells int
	MaxDepth int
}

// DefaultExpandedCellBudget is used when CheckExpandedCellBudget is called
// without an explicit budget.
var DefaultExpandedCellBudget = ExpandedCellBudget{
	MaxCells: DefaultMaxExpandedCells,
	MaxDepth: DefaultMaxExpandedCellDepth,
}

// CheckExpandedCellBudget reports whether c expands to more than budget.MaxCells
// cells or budget.MaxDepth references when references are counted once per path.
// A BOC is a DAG, so a small input can otherwise expand to an exponentially
// large tree.
func CheckExpandedCellBudget(c *cell.Cell, budget ...ExpandedCellBudget) error {
	b := DefaultExpandedCellBudget
	if len(budget) > 0 {
		if budget[0].MaxCells > 0 {
			b.MaxCells = budget[0].MaxCells
		}
		if budget[0].MaxDepth > 0 {
			b.MaxDepth = budget[0].MaxDepth
		}
	}

	memo := make(map[*cell.Cell]int)
	var walk func(*cell.Cell, int) (int, error)
	walk = func(c *cell.Cell, depth int) (int, error) {
		if c == nil {
			return 0, nil
		}
		if depth > b.MaxDepth {
			return 0, fmt.Errorf("%w: depth exceeds %d", ErrExpandedCellLimit, b.MaxDepth)
		}
		if n, ok := memo[c]; ok {
			return n, nil
		}

		n := 1
		for i := uint(0); i < c.RefsNum(); i++ {
			ref, err := c.PeekRef(int(i))
			if err != nil {
				return 0, fmt.Errorf("failed to read cell ref %d: %w", i, err)
			}
			child, err := walk(ref, depth+1)
			if err != nil {
				return 0, err
			}
			if child > b.MaxCells-n {
				return 0, fmt.Errorf("%w: more than %d cells", ErrExpandedCellLimit, b.MaxCells)
			}
			n += child
		}
		memo[c] = n
		return n, nil
	}

	_, err := walk(c, 0)
	return err
}
