package wallet

import (
	"testing"

	"github.com/stretchr/testify/require"
	"github.com/xssnick/tonutils-go/address"
	"github.com/xssnick/tonutils-go/tlb"
	"github.com/xssnick/tonutils-go/tvm/cell"
)

func TestAskToTransferDecodesCustomAndForwardPayloads(t *testing.T) {
	addr := address.MustParseAddr("EQADa3W6G0nSiTV4a6euRA42fU9QxSEnb-WeDpcrtWzA2jM8")
	custom := cell.BeginCell().MustStoreUInt(0xdeadbeef, 32).EndCell()
	forward := cell.BeginCell().MustStoreUInt(0xaa, 8).EndCell()

	msg := AskToTransfer{
		QueryID:           1,
		JettonAmount:      tlb.MustFromTON("0.02"),
		TransferRecipient: addr,
		SendExcessesTo:    addr,
		CustomPayload:     custom,
		ForwardTonAmount:  tlb.MustFromTON("0.01"),
		ForwardPayload:    forward,
	}
	c, err := tlb.ToCell(msg)
	require.NoError(t, err)

	var got AskToTransfer
	require.NoError(t, tlb.LoadFromCell(&got, c.MustBeginParse()))
	require.NotNil(t, got.CustomPayload)
	require.Equal(t, custom.Hash(), got.CustomPayload.Hash())
	require.NotNil(t, got.ForwardPayload)
	require.Equal(t, forward.Hash(), got.ForwardPayload.Hash())

	reencoded, err := tlb.ToCell(got)
	require.NoError(t, err)
	require.Equal(t, c.Hash(), reencoded.Hash())
}

type transferNotificationWire struct {
	_                 tlb.Magic        `tlb:"#7362d09c" json:"-"` //nolint:revive // magic opcode field
	QueryID           uint64           `tlb:"## 64"`
	JettonAmount      tlb.Coins        `tlb:"."`
	TransferInitiator *address.Address `tlb:"addr"`
	ForwardPayload    *cell.Cell       `tlb:"either . ^"`
}

func TestTransferNotificationForRecipientDecodesInlineForwardPayload(t *testing.T) {
	addr := address.MustParseAddr("EQADa3W6G0nSiTV4a6euRA42fU9QxSEnb-WeDpcrtWzA2jM8")
	payload := cell.BeginCell().MustStoreUInt(0xaa, 8).EndCell()

	c, err := tlb.ToCell(transferNotificationWire{
		QueryID:           1,
		JettonAmount:      tlb.MustFromTON("0.02"),
		TransferInitiator: addr,
		ForwardPayload:    payload,
	})
	require.NoError(t, err)

	r := c.MustBeginParse()
	_, err = r.LoadUInt(32)
	require.NoError(t, err)
	_, err = r.LoadUInt(64)
	require.NoError(t, err)
	var coins tlb.Coins
	require.NoError(t, tlb.LoadFromCell(&coins, r))
	_, err = r.LoadAddr()
	require.NoError(t, err)
	isRef, err := r.LoadBoolBit()
	require.NoError(t, err)
	require.False(t, isRef, "test must encode an inline forward payload")

	var got TransferNotificationForRecipient
	require.NoError(t, tlb.LoadFromCell(&got, c.MustBeginParse()))
	require.NotNil(t, got.ForwardPayload)
	require.Equal(t, payload.Hash(), got.ForwardPayload.Hash())

	reencoded, err := tlb.ToCell(got)
	require.NoError(t, err)
	require.Equal(t, c.Hash(), reencoded.Hash())
}
