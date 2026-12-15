package codec

import (
	"errors"
	"fmt"

	"github.com/xssnick/tonutils-go/tvm/cell"
)

// DefaultMaxExpandedCells is four times the TON per-message cell limit. A
// linear message stays comfortably below it; a shared-cell DAG does not.
const DefaultMaxExpandedCells = 4 * (1 << 13)

const maxCellTreeDepth = 1024

// ErrExpandedCellLimit reports that a cell graph expands beyond the decoding
// budget when its references are followed as a tree.
var ErrExpandedCellLimit = errors.New("expanded cell tree exceeds budget")

// CheckExpandedCellBudget reports whether c expands to more than maxCells cells
// when references are counted once per path. A BOC is a DAG, so a small input
// can otherwise expand to an exponentially large tree.
//
// maxCells is optional and defaults to DefaultMaxExpandedCells. Only the first
// value is used; omitted or non-positive values use the default.
func CheckExpandedCellBudget(c *cell.Cell, maxCells ...int) error {
	limit := DefaultMaxExpandedCells
	if len(maxCells) > 0 && maxCells[0] > 0 {
		limit = maxCells[0]
	}

	memo := make(map[*cell.Cell]int)
	var walk func(*cell.Cell, int) (int, error)
	walk = func(c *cell.Cell, depth int) (int, error) {
		if c == nil {
			return 0, nil
		}
		if depth > maxCellTreeDepth {
			return 0, fmt.Errorf("%w: depth exceeds %d", ErrExpandedCellLimit, maxCellTreeDepth)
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
			if child > limit-n {
				return 0, fmt.Errorf("%w: more than %d", ErrExpandedCellLimit, limit)
			}
			n += child
		}
		memo[c] = n
		return n, nil
	}

	_, err := walk(c, 0)
	return err
}
