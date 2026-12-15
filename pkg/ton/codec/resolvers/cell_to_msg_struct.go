package resolvers

import (
	"errors"
	"fmt"

	"github.com/xssnick/tonutils-go/tvm/cell"

	"github.com/smartcontractkit/chainlink-ton/cciplib/ton/tvm"
	"github.com/smartcontractkit/chainlink-ton/pkg/ton/codec"
)

var (
	_ codec.Resolver[*cell.Cell, any]   = (*cellToStructResolver)(nil)
	_ codec.ResolverChecker[*cell.Cell] = (*cellToStructResolver)(nil)
)

// cellToStructResolver resolves a cell to a structured map (expansion)
type cellToStructResolver struct {
	TLBMap tvm.TLBMap // Maps opcodes to types
}

func NewCellToStructResolver(tlbMap tvm.TLBMap) codec.Resolver[*cell.Cell, any] {
	return &cellToStructResolver{TLBMap: tlbMap}
}

// CanResolve rejects nil cells: an absent optional field is not a message to decode.
func (r *cellToStructResolver) CanResolve(input *cell.Cell) bool {
	return input != nil
}

// Decode cell to struct using loaded TLB registry
func (r *cellToStructResolver) Resolve(input *cell.Cell) (any, error) {
	structVal, err := codec.DecodeTLBCellToAny(input, r.TLBMap)
	if err != nil {
		if errors.Is(err, codec.ErrUnknownMessage) {
			return nil, codec.NewNonFatalResolverError(err)
		}

		return nil, fmt.Errorf("failed to decode cell to struct: %w", err)
	}

	return structVal, nil
}
