package txm_test

import (
	"math/big"
	"testing"

	"github.com/stretchr/testify/require"
	"github.com/xssnick/tonutils-go/tlb"
	"github.com/xssnick/tonutils-go/tvm/cell"

	"github.com/smartcontractkit/chainlink-ton/cciplib/ccip/bindings/feequoter"
	"github.com/smartcontractkit/chainlink-ton/pkg/ton/codec/debug"
	"github.com/smartcontractkit/chainlink-ton/pkg/ton/tracetracking"
	"github.com/smartcontractkit/chainlink-ton/pkg/ton/tracetracking/tracetest"
)

// TestTraceRenderBoundsKnownSharedDAG feeds the trace renderer a known message
// type whose two refs both point at the same child. The body is tiny and valid
// on TON, but a lossless JSON expansion is 2^depth. This is the worst shape a
// malicious receiver can put in a trace message that the decoder recognizes.
func TestTraceRenderBoundsKnownSharedDAG(t *testing.T) {
	leafMsg := cell.BeginCell().MustStoreUInt(0xdeadbeef, 32).EndCell()
	leafCtx := cell.BeginCell().MustStoreUInt(0xcafebabe, 32).EndCell()

	child, err := tlb.ToCell(feequoter.GetValidatedFee{Msg: leafMsg, Context: leafCtx})
	require.NoError(t, err)

	const depth = 18
	for i := 0; i < depth; i++ {
		child, err = tlb.ToCell(feequoter.GetValidatedFee{Msg: child, Context: child})
		require.NoError(t, err)
	}
	// Re-parse so repeated refs share one *cell.Cell, as they do in a real trace.
	child, err = cell.FromBOC(child.ToBOC())
	require.NoError(t, err)

	msg := &tracetracking.SentMessage{
		InternalMsg: &tlb.InternalMessage{
			SrcAddr: tracetest.Addr(2),
			DstAddr: tracetest.Addr(3),
			Amount:  tlb.MustFromTON("0.1"),
			Body:    child,
		},
		Amount: big.NewInt(0),
		FwdFee: big.NewInt(0),
	}

	out := debug.NewDebuggerTreeTrace(nil).DumpSent(msg)
	require.Contains(t, out, "expanded cell tree exceeds budget", "trace body should report the expansion limit")
	require.Less(t, len(out), 4096, "trace output should stay bounded")
}
