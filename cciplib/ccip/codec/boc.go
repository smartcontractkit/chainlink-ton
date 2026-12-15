package codec

import (
	"errors"
	"fmt"

	"github.com/xssnick/tonutils-go/tvm/cell"

	"github.com/smartcontractkit/chainlink-ton/cciplib/ccip/bindings/common"
	"github.com/smartcontractkit/chainlink-ton/cciplib/ton/tvm"
)

// fromBOC parses a BOC whose cells must all be ordinary and whose expanded tree
// must fit the decode limits. These decoders take bytes crossing a trust
// boundary (peer reports, on-chain events), and every decoder here reads cells
// with a schema-aware loader rather than TVM's CTOS, so a special cell anywhere
// in the tree would have its descriptor read as payload, while a shared-cell DAG
// could expand to an arbitrarily large tree.
//
// Callers may pass explicit limits; otherwise tvm's default budget applies.
// Exceeding a limit is a decode-policy failure, not a claim that the BOC is
// invalid on TVM.
//
// Framing-malformed bytes (truncated header, zero roots) are rejected by
// cell.FromBOC itself.
func fromBOC(data []byte, limits ...tvm.ExpandedCellBudget) (*cell.Cell, error) {
	c, err := cell.FromBOC(data)
	if err != nil {
		return nil, err
	}

	var decodeErr error
	if len(limits) > 0 {
		decodeErr = common.CheckDecodableTreeWithLimits(c, limits[0])
	} else {
		decodeErr = common.CheckDecodableTree(c)
	}
	if decodeErr != nil {
		if errors.Is(decodeErr, tvm.ErrExpandedCellLimit) {
			return nil, fmt.Errorf("BOC exceeds decode limits: %w", decodeErr)
		}
		return nil, fmt.Errorf("invalid BOC: %w", decodeErr)
	}
	return c, nil
}
