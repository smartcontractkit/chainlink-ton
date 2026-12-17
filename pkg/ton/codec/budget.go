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
// Non-positive fields use the corresponding default.
type ExpandedCellBudget struct {
	MaxCells int // Maximum expanded cells.
	MaxDepth int // Maximum reference depth.
}

// CheckExpandedCellBudget reports whether c expands to more than budget.MaxCells
// cells or budget.MaxDepth references when references are counted once per path.
// A BOC is a DAG, so a small input can otherwise expand to an exponentially
// large tree.
//
// The budget is optional; the first value is used and non-positive fields fall
// back to the default budget.
func CheckExpandedCellBudget(c *cell.Cell, budget ...ExpandedCellBudget) error {
	b := ExpandedCellBudget{
		MaxCells: DefaultMaxExpandedCells,
		MaxDepth: DefaultMaxExpandedCellDepth,
	}
	if len(budget) > 0 {
		override := budget[0]
		if override.MaxCells > 0 {
			b.MaxCells = override.MaxCells
		}
		if override.MaxDepth > 0 {
			b.MaxDepth = override.MaxDepth
		}
	}

	type subtree struct {
		cells  int // Expanded cells in this subtree.
		height int // Longest reference path to a leaf.
	}
	memo := make(map[*cell.Cell]subtree)
	var walk func(*cell.Cell, int) (subtree, error)
	walk = func(c *cell.Cell, depth int) (subtree, error) {
		if c == nil {
			return subtree{}, nil
		}
		if depth > b.MaxDepth {
			return subtree{}, fmt.Errorf("%w: depth exceeds %d", ErrExpandedCellLimit, b.MaxDepth)
		}
		if cached, ok := memo[c]; ok {
			// A shared subtree may be reached through a deeper path on a later visit.
			if depth+cached.height > b.MaxDepth {
				return subtree{}, fmt.Errorf("%w: depth exceeds %d", ErrExpandedCellLimit, b.MaxDepth)
			}
			return cached, nil
		}

		sub := subtree{cells: 1}
		for i := uint(0); i < c.RefsNum(); i++ {
			ref, err := c.PeekRef(int(i))
			if err != nil {
				return subtree{}, fmt.Errorf("failed to read cell ref %d: %w", i, err)
			}
			child, err := walk(ref, depth+1)
			if err != nil {
				return subtree{}, err
			}
			if child.cells > b.MaxCells-sub.cells {
				return subtree{}, fmt.Errorf("%w: more than %d cells", ErrExpandedCellLimit, b.MaxCells)
			}
			sub.cells += child.cells
			sub.height = max(sub.height, child.height+1)
		}

		memo[c] = sub
		return sub, nil
	}

	_, err := walk(c, 0)
	return err
}
