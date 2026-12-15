package resolvers

import (
	"testing"

	"github.com/stretchr/testify/require"
	"github.com/xssnick/tonutils-go/tvm/cell"

	"github.com/smartcontractkit/chainlink-ton/pkg/ton/codec"
)

func TestCellToStructResolverSkipsNonMessages(t *testing.T) {
	r := NewCellToStructResolver(nil)

	_, err := r.Resolve(nil)
	var nonFatal codec.NonFatalResolverError
	require.ErrorAs(t, err, &nonFatal)

	short := cell.BeginCell().MustStoreUInt(0xaa, 8).EndCell()
	_, err = r.Resolve(short)
	require.ErrorAs(t, err, &nonFatal)
}
