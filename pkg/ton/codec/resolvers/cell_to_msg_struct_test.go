package resolvers

import (
	"errors"
	"testing"

	"github.com/stretchr/testify/require"
	"github.com/xssnick/tonutils-go/tvm/cell"

	"github.com/smartcontractkit/chainlink-ton/pkg/ton/codec"
)

func TestCellToStructResolverSkipsNonMessages(t *testing.T) {
	r := NewCellToStructResolver(nil)

	v, err := r.Resolve(nil)
	require.NoError(t, err)
	require.Nil(t, v)

	short := cell.BeginCell().MustStoreUInt(0xaa, 8).EndCell()
	_, err = r.Resolve(short)
	var nonFatal codec.NonFatalResolverError
	require.True(t, errors.As(err, &nonFatal), "expected NonFatalResolverError, got %v", err)
}
