package timelock

import (
	"math/big"
	"testing"

	"github.com/stretchr/testify/require"
	"github.com/xssnick/tonutils-go/ton"
	"github.com/xssnick/tonutils-go/tvm/cell"

	"github.com/smartcontractkit/chainlink-ton/cciplib/ton/tlbe"
)

func TestGetOpPendingInfo_ContractLayouts(t *testing.T) {
	t.Parallel()

	validAfter := big.NewInt(1_700_000_000)
	opFinalizationTimeout := uint32(42)
	opFinalizationTimeoutBig := big.NewInt(int64(opFinalizationTimeout))
	opPendingID := big.NewInt(0x1234)

	assertCommonFields := func(t *testing.T, info OpPendingInfo) {
		t.Helper()
		require.Equal(t, validAfter.Uint64(), info.ValidAfter)
		require.Equal(t, opFinalizationTimeout, info.OpFinalizationTimeout)
		require.Equal(t, tlbe.NewUint256(opPendingID), info.OpPendingID)
	}

	t.Run("current layout", func(t *testing.T) {
		t.Parallel()

		info, err := GetOpPendingInfo.Decoder.Decode(ton.NewExecutionResult([]any{
			validAfter,
			opFinalizationTimeoutBig,
			opPendingID,
			big.NewInt(987_654_321),
		}))
		require.NoError(t, err)
		assertCommonFields(t, info)
		require.Equal(t, uint64(987_654_321), info.OpPendingExecutionLt)
	})

	t.Run("legacy layout with opPendingCalls dict", func(t *testing.T) {
		t.Parallel()

		info, err := GetOpPendingInfo.Decoder.Decode(ton.NewExecutionResult([]any{
			validAfter,
			opFinalizationTimeoutBig,
			opPendingID,
			cell.BeginCell().MustStoreUInt(1, 1).ToSlice(),
		}))
		require.NoError(t, err)
		assertCommonFields(t, info)
		require.Zero(t, info.OpPendingExecutionLt)
	})

	t.Run("legacy layout with opPendingCalls cell", func(t *testing.T) {
		t.Parallel()

		info, err := GetOpPendingInfo.Decoder.Decode(ton.NewExecutionResult([]any{
			validAfter,
			opFinalizationTimeoutBig,
			opPendingID,
			cell.BeginCell().MustStoreUInt(1, 1).EndCell(),
		}))
		require.NoError(t, err)
		assertCommonFields(t, info)
		require.Zero(t, info.OpPendingExecutionLt)
	})

	t.Run("legacy layout without fourth value", func(t *testing.T) {
		t.Parallel()

		info, err := GetOpPendingInfo.Decoder.Decode(ton.NewExecutionResult([]any{
			validAfter,
			opFinalizationTimeoutBig,
			opPendingID,
		}))
		require.NoError(t, err)
		assertCommonFields(t, info)
		require.Zero(t, info.OpPendingExecutionLt)
	})
}
