package mcms

import (
	"math/big"
	"testing"

	"github.com/stretchr/testify/require"
	"github.com/xssnick/tonutils-go/address"
	"github.com/xssnick/tonutils-go/ton"
	"github.com/xssnick/tonutils-go/tvm/cell"
)

func TestGetOpPendingInfo_ContractLayouts(t *testing.T) {
	t.Parallel()

	receiver, err := address.ParseAddr("EQDtFpEwcFAEcRe5mLVh2N6C0x-_hJEM7W61_JLnSF74p4q2")
	require.NoError(t, err)
	// Slices are consumed while decoding, so build a fresh one per getter call.
	newReceiverSlice := func() *cell.Slice {
		return cell.BeginCell().MustStoreAddr(receiver).ToSlice()
	}

	validAfter := big.NewInt(1_700_000_000)
	opFinalizationTimeout := big.NewInt(42)

	assertCommonFields := func(t *testing.T, info OpPendingInfo) {
		t.Helper()
		require.Equal(t, validAfter.Uint64(), info.ValidAfter)
		require.Equal(t, uint32(opFinalizationTimeout.Uint64()), info.OpFinalizationTimeout)
		require.Equal(t, receiver, info.OpPendingReceiver)
	}

	t.Run("current layout", func(t *testing.T) {
		t.Parallel()

		info, err := GetOpPendingInfo.Decoder.Decode(ton.NewExecutionResult([]any{
			validAfter,
			opFinalizationTimeout,
			newReceiverSlice(),
			big.NewInt(987_654_321),
		}))
		require.NoError(t, err)
		assertCommonFields(t, info)
		require.Equal(t, uint64(987_654_321), info.OpPendingExecutionLt)
	})

	t.Run("legacy layout with opPendingBodyTruncated", func(t *testing.T) {
		t.Parallel()

		// The legacy fourth value is a 256-bit body hash, not a timestamp.
		bodyTruncated := new(big.Int).Lsh(big.NewInt(1), 200)

		info, err := GetOpPendingInfo.Decoder.Decode(ton.NewExecutionResult([]any{
			validAfter,
			opFinalizationTimeout,
			newReceiverSlice(),
			bodyTruncated,
		}))
		require.NoError(t, err)
		assertCommonFields(t, info)
		require.Zero(t, info.OpPendingExecutionLt)
	})

	t.Run("nil receiver", func(t *testing.T) {
		t.Parallel()

		info, err := GetOpPendingInfo.Decoder.Decode(ton.NewExecutionResult([]any{
			validAfter,
			opFinalizationTimeout,
			nil,
			big.NewInt(0),
		}))
		require.NoError(t, err)
		require.Nil(t, info.OpPendingReceiver)
		require.Zero(t, info.OpPendingExecutionLt)
	})
}
