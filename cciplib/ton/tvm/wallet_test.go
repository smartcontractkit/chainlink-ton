package tvm

import (
	"context"
	"testing"

	"github.com/stretchr/testify/require"
	"github.com/xssnick/tonutils-go/address"
	"github.com/xssnick/tonutils-go/tlb"
	"github.com/xssnick/tonutils-go/ton/wallet"
)

// queryIDFromExternalMessage extracts the HighloadV3 queryId from a signed external message.
// Layout: signature:bits512 ^[subwallet_id:uint32 ^msg mode:uint8 query_id:uint23 created_at:uint64 ttl:uint22]
func queryIDFromExternalMessage(t *testing.T, msg *tlb.ExternalMessage) uint32 {
	t.Helper()

	body := msg.Body.MustBeginParse()
	body.MustLoadSlice(512) // signature
	payload := body.MustLoadRef()

	payload.MustLoadUInt(32)                // subwallet id
	payload.MustLoadRef()                   // message to send
	payload.MustLoadUInt(8)                 // send mode
	return uint32(payload.MustLoadUInt(23)) //nolint:gosec // 23-bit value fits in uint32
}

func TestHighloadV3QueryID(t *testing.T) {
	// The contract indexes processed queryIds by shift = id >> 10 and bit number = id & 1023,
	// and records them in a 1023-bit cell, so bit number 1023 must never be produced.
	// Walk a full cycle: every queryId must be valid and distinct.
	seen := make(map[uint32]struct{}, HighloadV3QueryIDCount)
	for n := range uint32(HighloadV3QueryIDCount) {
		id := HighloadV3QueryID(n)
		if id >= 1<<23 {
			t.Fatalf("n=%d: queryId %d does not fit in 23 bits", n, id)
		}
		if id&1023 == 1023 {
			t.Fatalf("n=%d: queryId %d has out-of-range bit number 1023", n, id)
		}
		if _, dup := seen[id]; dup {
			t.Fatalf("n=%d: duplicate queryId %d", n, id)
		}
		seen[id] = struct{}{}
	}

	// The sequence wraps around after a full cycle.
	require.Equal(t, HighloadV3QueryID(0), HighloadV3QueryID(HighloadV3QueryIDCount))
	require.Equal(t, HighloadV3QueryID(1), HighloadV3QueryID(HighloadV3QueryIDCount+1))
}

func TestNewRandomHighloadV3TestWalletQueryIDsAreDistinct(t *testing.T) {
	w, err := NewRandomHighloadV3TestWallet(nil)
	require.NoError(t, err)

	// Build several messages back to back, so they all share the same createdAt second.
	const messages = 64
	seen := make(map[uint32]struct{}, messages)
	for range messages {
		msg, err := w.PrepareExternalMessageForMany(context.Background(), false, []*wallet.Message{
			{
				Mode: wallet.PayGasSeparately,
				InternalMessage: &tlb.InternalMessage{
					IHRDisabled: true,
					Bounce:      false,
					DstAddr:     address.MustParseAddr("EQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAM9c"),
					Amount:      tlb.MustFromTON("0.1"),
				},
			},
		})
		require.NoError(t, err)

		id := queryIDFromExternalMessage(t, msg)
		_, duplicate := seen[id]
		require.False(t, duplicate, "duplicate queryId %d", id)
		seen[id] = struct{}{}
	}
}
