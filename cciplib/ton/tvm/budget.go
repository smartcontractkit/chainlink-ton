package tvm

import (
	"errors"
	"fmt"

	"github.com/xssnick/tonutils-go/tvm/cell"
)

const (
	// tvmMaxMessageCells is TON's ConfigParam 20 MaxMsgCells default (1 << 13).
	// It is the number of cells allowed in a single message.
	tvmMaxMessageCells = 1 << 13

	// DefaultMaxExpandedCells is a decode-policy budget, not a TVM limit. A
	// canonical CCIP execute report at the maximum payload sizes expands to
	// roughly 1,900 cells, so 4x the TVM message limit leaves room for
	// legitimate hash-shared cells while still rejecting fan-out DAGs that
	// expand by orders of magnitude.
	DefaultMaxExpandedCells = 4 * tvmMaxMessageCells

	// DefaultMaxExpandedCellDepth matches tonutils' BOC cell depth limit. It is
	// a defensive bound for callers that pass cells built outside FromBOC.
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
	return WalkExpandedCells(c, nil, budget...)
}

// WalkExpandedCells is CheckExpandedCellBudget with a visitor that runs once per
// distinct cell, before that cell's children are walked. It lets callers fold a
// per-cell validation into the same bounded walk, for example rejecting special
// cells in addition to enforcing the expansion budget.
func WalkExpandedCells(c *cell.Cell, visit func(*cell.Cell) error, budget ...ExpandedCellBudget) error {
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
		if visit != nil {
			if err := visit(c); err != nil {
				return subtree{}, err
			}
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
