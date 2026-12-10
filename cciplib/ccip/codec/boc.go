package codec

import (
	"errors"
	"fmt"

	"github.com/xssnick/tonutils-go/tvm/cell"

	"github.com/smartcontractkit/chainlink-ton/cciplib/ccip/bindings/common"
)

// fromBOC parses a BOC whose cells must all be ordinary and whose expanded tree
// must fit the decode limits. These decoders take bytes crossing a trust
// boundary (peer reports, on-chain events), and every decoder here reads cells
// with a schema-aware loader rather than TVM's CTOS, so a special cell anywhere
// in the tree would have its descriptor read as payload, while a shared-cell DAG
// could expand to an arbitrarily large tree.
//
// Callers may pass explicit limits; the default is common.DefaultDecodeLimits.
// Exceeding a limit is a decode-policy failure, not a claim that the BOC is
// invalid on TVM.
//
// Framing-malformed bytes (truncated header, zero roots) are rejected by
// cell.FromBOC itself.
func fromBOC(data []byte, limits ...common.DecodeLimits) (*cell.Cell, error) {
	c, err := cell.FromBOC(data)
	if err != nil {
		return nil, err
	}

	l := common.DefaultDecodeLimits
	if len(limits) > 0 {
		l = limits[0]
	}
	if err := common.CheckDecodableTreeWithLimits(c, l); err != nil {
		if errors.Is(err, common.ErrDecodeBudget) || errors.Is(err, common.ErrDecodeDepth) {
			return nil, fmt.Errorf("BOC exceeds decode limits: %w", err)
		}
		return nil, fmt.Errorf("invalid BOC: %w", err)
	}
	return c, nil
}
