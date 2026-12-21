package codec_test

import (
	"encoding/json"
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/smartcontractkit/chainlink-ton/pkg/bindings"
	"github.com/smartcontractkit/chainlink-ton/pkg/ccip/bindings/router"
	"github.com/smartcontractkit/chainlink-ton/pkg/ton/codec"
)

func TestMessageEnvelopeMarshalJSON(t *testing.T) {
	sample := router.ApplyRampUpdates{}

	env, err := codec.WrapMessage(bindings.PkgCCIP+".Router", sample)
	require.NoError(t, err)

	want := `{"contract":"link.chain.ton.ccip.Router","type":"ApplyRampUpdates","opcode":"0x7db6745d","payload":{"QueryID":0,"OnRampUpdates":null,"OffRampAdds":null,"OffRampRemoves":null}}`

	got, err := json.Marshal(env)
	require.NoError(t, err)
	require.Equal(t, want, string(got))

	var decoded codec.MessageEnvelope[*router.ApplyRampUpdates]
	require.NoError(t, json.Unmarshal(got, &decoded))
	require.NoError(t, decoded.LoadDecoded(bindings.Registry))
	require.NotNil(t, decoded.Cell)
	require.NotNil(t, decoded.Value)
}

// A raw BOC string keeps the body as an opaque cell (used for bodies that are
// not authored as decoded payloads).
func TestMessageEnvelopeRawBOCStringInput(t *testing.T) {
	env, err := codec.WrapMessage(bindings.PkgCCIP+".Router", router.ApplyRampUpdates{})
	require.NoError(t, err)
	wantCell, err := env.ToCell()
	require.NoError(t, err)

	raw, err := json.Marshal(wantCell)
	require.NoError(t, err)

	var decoded codec.MessageEnvelope[*router.ApplyRampUpdates]
	require.NoError(t, json.Unmarshal(raw, &decoded))
	require.Nil(t, decoded.Payload)

	gotCell, err := decoded.ToCell()
	require.NoError(t, err)
	require.Equal(t, wantCell.Hash(), gotCell.Hash())

	require.NoError(t, decoded.LoadDecoded(bindings.Registry))
	require.NotNil(t, decoded.Value)
	require.Equal(t, "ApplyRampUpdates", decoded.Metadata.TypeName)
}

// Envelope JSON without a decoded payload is invalid input: it must not
// silently encode a zero-valued message.
func TestMessageEnvelopeRejectsNullOrMissingPayload(t *testing.T) {
	t.Run("null payload", func(t *testing.T) {
		raw := `{"contract":"link.chain.ton.ccip.Router","type":"ApplyRampUpdates","opcode":"0x7db6745d","payload":null}`

		var env codec.MessageEnvelope[*router.ApplyRampUpdates]
		require.NoError(t, json.Unmarshal([]byte(raw), &env))

		err := env.LoadDecoded(bindings.Registry)
		require.Error(t, err)
		require.Contains(t, err.Error(), "message payload is null")
	})

	t.Run("missing payload", func(t *testing.T) {
		raw := `{"contract":"link.chain.ton.ccip.Router","type":"ApplyRampUpdates","opcode":"0x7db6745d"}`

		var env codec.MessageEnvelope[*router.ApplyRampUpdates]
		require.NoError(t, json.Unmarshal([]byte(raw), &env))

		err := env.LoadDecoded(bindings.Registry)
		require.Error(t, err)
		require.Contains(t, err.Error(), "no data available to decode message")
	})
}

func TestMessageEnvelopeRejectsTypeMismatch(t *testing.T) {
	env, err := codec.WrapMessage(bindings.PkgCCIP+".Router", router.ApplyRampUpdates{})
	require.NoError(t, err)
	wantCell, err := env.ToCell()
	require.NoError(t, err)

	t.Run("value envelope", func(t *testing.T) {
		tampered := *env
		tampered.Metadata.TypeName = "NotApplyRampUpdates"

		err := tampered.LoadDecoded(bindings.Registry)
		require.Error(t, err)
		require.Contains(t, err.Error(), "message type mismatch")
	})

	t.Run("payload envelope", func(t *testing.T) {
		tampered := *env
		tampered.Metadata.TypeName = "NotApplyRampUpdates"

		raw, err := json.Marshal(tampered)
		require.NoError(t, err)

		var decoded codec.MessageEnvelope[*router.ApplyRampUpdates]
		require.NoError(t, json.Unmarshal(raw, &decoded))
		err = decoded.LoadDecoded(bindings.Registry)
		require.Error(t, err)
		require.Contains(t, err.Error(), "message type mismatch")
	})

	t.Run("cell envelope", func(t *testing.T) {
		tampered := codec.MessageEnvelope[*router.ApplyRampUpdates]{
			Metadata: env.Metadata,
			Cell:     wantCell,
		}
		tampered.Metadata.TypeName = "NotApplyRampUpdates"

		err := tampered.LoadDecoded(bindings.Registry)
		require.Error(t, err)
		require.Contains(t, err.Error(), "message type mismatch")
	})
}
