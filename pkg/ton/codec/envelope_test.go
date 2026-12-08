package codec_test

import (
	"encoding/json"
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/smartcontractkit/chainlink-ton/pkg/bindings"
	"github.com/smartcontractkit/chainlink-ton/pkg/ccip/bindings/router"
	"github.com/smartcontractkit/chainlink-ton/pkg/ton/codec"
)

func TestMessageEnvelopeMarshalJSONPrefersCell(t *testing.T) {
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

func TestMessageEnvelopeCellOnlyJSONRoundTrip(t *testing.T) {
	env, err := codec.WrapMessage(bindings.PkgCCIP+".Router", router.ApplyRampUpdates{})
	require.NoError(t, err)
	wantCell, err := env.ToCell()
	require.NoError(t, err)

	// A cell-only envelope has no decoded value to reproduce the body from.
	cellOnly := codec.MessageEnvelope[*router.ApplyRampUpdates]{Cell: wantCell}

	raw, err := json.Marshal(cellOnly)
	require.NoError(t, err)
	require.Contains(t, string(raw), `"cell":`)
	require.Contains(t, string(raw), `"payload":null`)

	var decoded codec.MessageEnvelope[*router.ApplyRampUpdates]
	require.NoError(t, json.Unmarshal(raw, &decoded))
	require.NotNil(t, decoded.Cell)
	require.Nil(t, decoded.Payload)

	gotCell, err := decoded.ToCell()
	require.NoError(t, err)
	require.Equal(t, wantCell.Hash(), gotCell.Hash())

	require.NoError(t, decoded.LoadDecoded(bindings.Registry))
	require.NotNil(t, decoded.Value)
	require.Equal(t, "ApplyRampUpdates", decoded.Metadata.TypeName)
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

	t.Run("cell-only envelope", func(t *testing.T) {
		tampered := codec.MessageEnvelope[*router.ApplyRampUpdates]{
			Metadata: env.Metadata,
			Cell:     wantCell,
		}
		tampered.Metadata.TypeName = "NotApplyRampUpdates"

		raw, err := json.Marshal(tampered)
		require.NoError(t, err)
		require.Contains(t, string(raw), `"cell":`)

		var decoded codec.MessageEnvelope[*router.ApplyRampUpdates]
		require.NoError(t, json.Unmarshal(raw, &decoded))
		require.Nil(t, decoded.Payload)

		err = decoded.LoadDecoded(bindings.Registry)
		require.Error(t, err)
		require.Contains(t, err.Error(), "message type mismatch")
	})
}
