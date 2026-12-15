package resolvers

import (
	"testing"

	"github.com/stretchr/testify/require"
	"github.com/xssnick/tonutils-go/tvm/cell"

	"github.com/smartcontractkit/chainlink-ton/pkg/ton/codec"
)

func TestCellToStructResolverSkipsNonMessages(t *testing.T) {
	r := NewCellToStructResolver(nil)

	checker, ok := r.(codec.ResolverChecker[*cell.Cell])
	require.True(t, ok)
	require.False(t, checker.CanResolve(nil))

	_, err := r.Resolve(nil)
	require.Error(t, err, "nil is not a decodable cell")

	short := cell.BeginCell().MustStoreUInt(0xaa, 8).EndCell()
	require.True(t, checker.CanResolve(short))
	_, err = r.Resolve(short)
	var nonFatal codec.NonFatalResolverError
	require.ErrorAs(t, err, &nonFatal)
}
