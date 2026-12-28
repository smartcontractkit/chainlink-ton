package message_test

import (
	"testing"

	"github.com/stretchr/testify/require"
	"github.com/xssnick/tonutils-go/tlb"
	"github.com/xssnick/tonutils-go/tvm/cell"

	"github.com/smartcontractkit/chainlink-ton/pkg/ton/message"
)

func internalMsg(body *cell.Cell) *tlb.InternalMessage {
	return &tlb.InternalMessage{Body: body}
}

func shortBody(bits uint) *cell.Cell {
	if bits == 0 {
		return cell.BeginCell().EndCell()
	}
	return cell.BeginCell().MustStoreUInt(1, bits).EndCell()
}

func TestParseInternalMsg(t *testing.T) {
	const opcode = 0x12345678

	t.Run("no payload", func(t *testing.T) {
		op, body, err := message.ParseInternalMsg(internalMsg(nil))
		require.NoError(t, err)
		require.Zero(t, op)
		require.Nil(t, body)
	})

	t.Run("body shorter than an opcode", func(t *testing.T) {
		// plain transfers and other bodies without an opcode are skipped, not errors
		for _, bits := range []uint{0, 1, 31} {
			op, body, err := message.ParseInternalMsg(internalMsg(shortBody(bits)))
			require.NoError(t, err, "body of %d bits", bits)
			require.Zero(t, op, "body of %d bits", bits)
			require.Nil(t, body, "body of %d bits", bits)
		}
	})

	t.Run("opcode only", func(t *testing.T) {
		payload := cell.BeginCell().MustStoreUInt(opcode, 32).EndCell()
		op, body, err := message.ParseInternalMsg(internalMsg(payload))
		require.NoError(t, err)
		require.Equal(t, uint32(opcode), op)
		require.NotNil(t, body)
		s, err := body.BeginParse()
		require.NoError(t, err)
		require.Zero(t, s.BitsLeft())
	})

	t.Run("opcode and data", func(t *testing.T) {
		const data = 0xabc
		payload := cell.BeginCell().MustStoreUInt(opcode, 32).MustStoreUInt(data, 12).EndCell()
		op, body, err := message.ParseInternalMsg(internalMsg(payload))
		require.NoError(t, err)
		require.Equal(t, uint32(opcode), op)
		s, err := body.BeginParse()
		require.NoError(t, err)
		got, err := s.LoadUInt(12)
		require.NoError(t, err)
		require.Equal(t, uint64(data), got)
	})

	t.Run("does not mutate the payload", func(t *testing.T) {
		payload := cell.BeginCell().MustStoreUInt(opcode, 32).MustStoreUInt(1, 8).EndCell()
		hash := payload.Hash()
		for range 2 {
			_, _, err := message.ParseInternalMsg(internalMsg(payload))
			require.NoError(t, err)
			require.Equal(t, hash, payload.Hash())
		}
	})
}
