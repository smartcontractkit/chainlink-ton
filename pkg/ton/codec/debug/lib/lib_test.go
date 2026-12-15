package lib

import (
	"testing"

	"github.com/stretchr/testify/require"
	"github.com/xssnick/tonutils-go/tlb"
	"github.com/xssnick/tonutils-go/tvm/cell"

	"github.com/smartcontractkit/chainlink-ton/cciplib/ton/tvm"
	"github.com/smartcontractkit/chainlink-ton/pkg/ton/codec"
)

type ctxRoot struct {
	_     tlb.Magic  `tlb:"#0000000d" json:"-"` //nolint:revive // magic opcode field
	Child *cell.Cell `tlb:"^"`
}

type ctxChild struct {
	_   tlb.Magic `tlb:"#0000000e" json:"-"` //nolint:revive // magic opcode field
	Val uint32    `tlb:"## 32"`
}

func TestNewMessageInfoFromCellUsesContextTLBs(t *testing.T) {
	contract := tvm.MustNewTLBMap([]any{ctxRoot{}})
	context := tvm.MustNewTLBMap([]any{ctxRoot{}, ctxChild{}})

	child, err := tlb.ToCell(ctxChild{Val: 42})
	require.NoError(t, err)
	root, err := tlb.ToCell(ctxRoot{Child: child})
	require.NoError(t, err)

	info, err := NewMessageInfoFromCell("test", root, contract, context)
	require.NoError(t, err)
	require.Equal(t, "test:ctxRoot", info.Name())
	compact, err := info.Body().Compact()
	require.NoError(t, err)
	require.Contains(t, compact, `"Val":42`)
}

func TestNewMessageInfoFromCellRequiresContractOwnership(t *testing.T) {
	contract := tvm.MustNewTLBMap([]any{ctxRoot{}})
	context := tvm.MustNewTLBMap([]any{ctxRoot{}, ctxChild{}})

	child, err := tlb.ToCell(ctxChild{Val: 42})
	require.NoError(t, err)

	_, err = NewMessageInfoFromCell("test", child, contract, context)
	require.ErrorIs(t, err, codec.ErrUnknownMessage)
}

type dupRef struct {
	_   tlb.Magic  `tlb:"#0000000f" json:"-"` //nolint:revive // magic opcode field
	Ref *cell.Cell `tlb:"^"`
}

type dupVal struct {
	_   tlb.Magic `tlb:"#0000000f" json:"-"` //nolint:revive // magic opcode field
	Val uint64    `tlb:"## 64"`
}

func TestNewMessageInfoFromCellFallsBackToContextMap(t *testing.T) {
	contract := tvm.MustNewTLBMap([]any{dupRef{}})
	context := tvm.MustNewTLBMap([]any{dupVal{}})

	c, err := tlb.ToCell(dupVal{Val: 42})
	require.NoError(t, err)

	info, err := NewMessageInfoFromCell("test", c, contract, context)
	require.NoError(t, err)
	require.Equal(t, "test:dupVal", info.Name())
	compact, err := info.Body().Compact()
	require.NoError(t, err)
	require.Contains(t, compact, `"Val":42`)
}

func TestMessageInfoReturnsRenderErrors(t *testing.T) {
	info := NewMessageInfo("bad", make(chan int))

	_, err := info.Body().Compact()
	require.Error(t, err)

	_, err = info.Body().Describe()
	require.Error(t, err)
}
