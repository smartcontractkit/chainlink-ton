package resolvers

import (
	"testing"

	"github.com/stretchr/testify/require"
	"github.com/xssnick/tonutils-go/tvm/cell"

	"github.com/smartcontractkit/chainlink-ton/pkg/ton/codec"
)

func TestCellToStructResolver(t *testing.T) {
	r := NewCellToStructResolver(nil)

	_, err := r.Resolve(nil)
	require.Error(t, err, "nil is not a decodable cell")

	short := cell.BeginCell().MustStoreUInt(0xaa, 8).EndCell()
	_, err = r.Resolve(short)
	var nonFatal codec.NonFatalResolverError
	require.ErrorAs(t, err, &nonFatal)
}
