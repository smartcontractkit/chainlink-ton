package codec_test

import (
	"encoding/json"
	"reflect"
	"strconv"
	"strings"
	"testing"

	"github.com/stretchr/testify/require"
	"github.com/xssnick/tonutils-go/tlb"
	"github.com/xssnick/tonutils-go/tvm/cell"

	"github.com/smartcontractkit/chainlink-ton/cciplib/ton/tvm"
	"github.com/smartcontractkit/chainlink-ton/pkg/bindings"
	"github.com/smartcontractkit/chainlink-ton/pkg/bindings/lib/versioning/upgradeable"
	"github.com/smartcontractkit/chainlink-ton/pkg/ccip/bindings/ownable2step"
	"github.com/smartcontractkit/chainlink-ton/pkg/ccip/bindings/router"
	"github.com/smartcontractkit/chainlink-ton/pkg/ton/codec"
)

func TestNewMessageMetaFromValueRejectsNil(t *testing.T) {
	_, err := codec.NewMessageMetaFromValue(bindings.TypeRouter, nil)
	require.ErrorContains(t, err, "unsupported nil TL-B value")

	var typedNil *router.ApplyRampUpdates
	_, err = codec.NewMessageMetaFromValue(bindings.TypeRouter, typedNil)
	require.ErrorContains(t, err, "unsupported nil TL-B value of type *router.ApplyRampUpdates")

	_, err = codec.WrapMessage[any](bindings.TypeRouter, nil)
	require.ErrorContains(t, err, "unsupported nil TL-B value")

	_, err = codec.WrapMessage(bindings.TypeRouter, typedNil)
	require.ErrorContains(t, err, "unsupported nil TL-B value of type *router.ApplyRampUpdates")
}

func TestEnsureTLBStructPointer(t *testing.T) {
	_, err := codec.EnsureTLBStructPointer(nil)
	require.ErrorContains(t, err, "unsupported nil TL-B value")

	var typedNil *router.ApplyRampUpdates
	_, err = codec.EnsureTLBStructPointer(typedNil)
	require.ErrorContains(t, err, "unsupported nil TL-B value of type *router.ApplyRampUpdates")

	v, err := codec.EnsureTLBStructPointer(router.ApplyRampUpdates{QueryID: 3})
	require.NoError(t, err)
	ptr, ok := v.(*router.ApplyRampUpdates)
	require.True(t, ok)
	require.Equal(t, uint64(3), ptr.QueryID)
}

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

	t.Run("pointer envelope", func(t *testing.T) {
		var decoded codec.MessageEnvelope[*router.ApplyRampUpdates]
		require.NoError(t, json.Unmarshal(raw, &decoded))
		require.Nil(t, decoded.Payload)

		gotCell, err := decoded.ToCell()
		require.NoError(t, err)
		require.Equal(t, wantCell.Hash(), gotCell.Hash())

		require.NoError(t, decoded.LoadDecoded(bindings.Registry))
		require.NotNil(t, decoded.Value)
		require.Equal(t, "ApplyRampUpdates", decoded.Metadata.TypeName)
		require.Equal(t, bindings.TypeRouter, decoded.Metadata.Contract)
		require.Equal(t, uint64(0x7db6745d), decoded.Metadata.Opcode)

		// Decoded metadata makes the envelope JSON-representable again.
		encoded, err := json.Marshal(&decoded)
		require.NoError(t, err)
		require.Contains(t, string(encoded), `"opcode":"0x7db6745d"`)

		var reloaded codec.MessageEnvelope[*router.ApplyRampUpdates]
		require.NoError(t, json.Unmarshal(encoded, &reloaded))
		require.NoError(t, reloaded.LoadDecoded(bindings.Registry))
		reloadedCell, err := reloaded.ToCell()
		require.NoError(t, err)
		require.Equal(t, wantCell.Hash(), reloadedCell.Hash())
	})

	t.Run("value envelope", func(t *testing.T) {
		var decoded codec.MessageEnvelope[router.ApplyRampUpdates]
		require.NoError(t, json.Unmarshal(raw, &decoded))

		gotCell, err := decoded.ToCell()
		require.NoError(t, err)
		require.Equal(t, wantCell.Hash(), gotCell.Hash())

		// A value-typed T is never nil, so before decoding its zero Value must
		// not be serialized as the payload: the raw BOC is preserved instead.
		encoded, err := json.Marshal(&decoded)
		require.NoError(t, err)
		require.Equal(t, string(raw), string(encoded))

		require.NoError(t, decoded.LoadDecoded(bindings.Registry))
		require.Equal(t, "ApplyRampUpdates", decoded.Metadata.TypeName)
		require.Equal(t, bindings.TypeRouter, decoded.Metadata.Contract)
		require.Equal(t, uint64(0x7db6745d), decoded.Metadata.Opcode)

		encoded, err = json.Marshal(&decoded)
		require.NoError(t, err)
		require.Contains(t, string(encoded), `"type":"ApplyRampUpdates"`)
		require.NotContains(t, string(encoded), `"payload":null`)
	})

	t.Run("undecoded cell round-trips", func(t *testing.T) {
		var env codec.MessageEnvelope[any]
		require.NoError(t, json.Unmarshal(raw, &env))

		encoded, err := json.Marshal(&env)
		require.NoError(t, err)
		require.Equal(t, string(raw), string(encoded))

		var reloaded codec.MessageEnvelope[any]
		require.NoError(t, json.Unmarshal(encoded, &reloaded))
		require.NoError(t, reloaded.LoadDecoded(bindings.Registry))
		reloadedCell, err := reloaded.ToCell()
		require.NoError(t, err)
		require.Equal(t, wantCell.Hash(), reloadedCell.Hash())
	})

	t.Run("shared message keeps the opcode and leaves the contract empty", func(t *testing.T) {
		registry := tvm.ContractTLBRegistry{
			"contract.A": tvm.MustNewTLBMap([]any{router.ApplyRampUpdates{}}),
			"contract.B": tvm.MustNewTLBMap([]any{router.ApplyRampUpdates{}}),
		}
		var decoded codec.MessageEnvelope[any]
		require.NoError(t, json.Unmarshal(raw, &decoded))

		require.NoError(t, decoded.LoadDecoded(registry))
		require.Equal(t, "ApplyRampUpdates", decoded.Metadata.TypeName)
		require.Empty(t, decoded.Metadata.Contract)
		require.Equal(t, uint64(0x7db6745d), decoded.Metadata.Opcode)

		// Decoding again from the cached cell resolves by opcode alone.
		require.NoError(t, decoded.LoadDecoded(registry))
		gotCell, err := decoded.ToCell()
		require.NoError(t, err)
		require.Equal(t, wantCell.Hash(), gotCell.Hash())

		encoded, err := json.Marshal(&decoded)
		require.NoError(t, err)
		require.Contains(t, string(encoded), `"contract":"","type":"ApplyRampUpdates","opcode":"0x7db6745d","payload":{`)

		var reloaded codec.MessageEnvelope[any]
		require.NoError(t, json.Unmarshal(encoded, &reloaded))
		require.NoError(t, reloaded.LoadDecoded(registry))
		reloadedCell, err := reloaded.ToCell()
		require.NoError(t, err)
		require.Equal(t, wantCell.Hash(), reloadedCell.Hash())
	})
}

// conflictingRampUpdates has the opcode of router.ApplyRampUpdates but is a
// different Go type.
type conflictingRampUpdates router.ApplyRampUpdates

func TestMessageEnvelopeWithoutContract(t *testing.T) {
	const payload = `{"QueryID":3,"OnRampUpdates":null,"OffRampAdds":null,"OffRampRemoves":null}`
	load := func(t *testing.T, typeName, opcode string, registry tvm.ContractTLBRegistry) (codec.MessageEnvelope[any], error) {
		t.Helper()
		var env codec.MessageEnvelope[any]
		raw := `{"contract":"","type":"` + typeName + `","opcode":"` + opcode + `","payload":` + payload + `}`
		require.NoError(t, json.Unmarshal([]byte(raw), &env))
		return env, env.LoadDecoded(registry)
	}

	conflicting := tvm.ContractTLBRegistry{
		"contract.A": tvm.MustNewTLBMap([]any{router.ApplyRampUpdates{}}),
		"contract.B": tvm.MustNewTLBMap([]any{router.ApplyRampUpdates{}}),
		"contract.C": tvm.MustNewTLBMap([]any{conflictingRampUpdates{}}),
	}

	t.Run("fills the contract when only one registers the message", func(t *testing.T) {
		env, err := load(t, "ApplyRampUpdates", "0x7db6745d", bindings.Registry)
		require.NoError(t, err)
		require.Equal(t, bindings.TypeRouter, env.Metadata.Contract)
	})

	t.Run("rejects an opcode registered with different types", func(t *testing.T) {
		_, err := load(t, "ApplyRampUpdates", "0x7db6745d", conflicting)
		require.ErrorContains(t, err, "ambiguous message type for opcode=0x7db6745d")
	})

	t.Run("rejects an unknown opcode", func(t *testing.T) {
		_, err := load(t, "ApplyRampUpdates", "0x00000001", bindings.Registry)
		require.ErrorContains(t, err, "message type not found in registry")
	})

	t.Run("rejects a mismatched type", func(t *testing.T) {
		_, err := load(t, "Upgrade", "0x7db6745d", bindings.Registry)
		require.ErrorContains(t, err, "message type mismatch")
	})

	t.Run("falls back to raw BOC when the opcode is not enough", func(t *testing.T) {
		env := codec.MessageEnvelope[any]{Value: &router.ApplyRampUpdates{QueryID: 3}}
		require.NoError(t, env.LoadDecoded(conflicting))
		require.Empty(t, env.Metadata.Contract)
		require.Zero(t, env.Metadata.Opcode)

		want, err := json.Marshal(env.Cell)
		require.NoError(t, err)
		got, err := json.Marshal(&env)
		require.NoError(t, err)
		require.Equal(t, string(want), string(got))
	})
}

// Messages shared by several contracts in the real registry round-trip through
// the readable object form.
func TestMessageEnvelopeSharedRegistryMessageRoundTrip(t *testing.T) {
	want, err := tlb.ToCell(upgradeable.Upgrade{QueryID: 7, Code: cell.BeginCell().MustStoreUInt(1, 8).EndCell()})
	require.NoError(t, err)
	raw, err := json.Marshal(want)
	require.NoError(t, err)

	var env codec.MessageEnvelope[any]
	require.NoError(t, json.Unmarshal(raw, &env))
	require.NoError(t, env.LoadDecoded(bindings.Registry))

	encoded, err := json.Marshal(&env)
	require.NoError(t, err)
	require.Contains(t, string(encoded), `"contract":"","type":"Upgrade","opcode":"0x0aa811ed","payload":{"QueryID":7`)

	var reloaded codec.MessageEnvelope[any]
	require.NoError(t, json.Unmarshal(encoded, &reloaded))
	require.NoError(t, reloaded.LoadDecoded(bindings.Registry))
	got, err := reloaded.ToCell()
	require.NoError(t, err)
	require.Equal(t, want.Hash(), got.Hash())
}

// An opcode shared by several contracts must resolve to one message type, or it
// cannot be decoded without knowing the contract.
func TestRegistrySharedOpcodesHaveOneType(t *testing.T) {
	types := map[uint64]reflect.Type{}
	for contract, tlbs := range bindings.Registry {
		for opcode, v := range tlbs {
			if opcode == tvm.TLBMapKeyStorage {
				continue
			}
			typ := reflect.TypeOf(v)
			if typ.Kind() == reflect.Pointer {
				typ = typ.Elem()
			}
			if seen, ok := types[opcode]; ok {
				require.Equal(t, seen, typ, "opcode 0x%08x in %s", opcode, contract)
			}
			types[opcode] = typ
		}
	}
}

// LoadDecoded must not leave partially updated state when nested decoding fails.
func TestMessageEnvelopeLoadDecodedKeepsStateOnNestedError(t *testing.T) {
	raw := `{"contract":"link.chain.ton.ccip.Router","type":"RMNOwnableMessage","opcode":"0xaf7a9ac6","payload":{"Content":{"contract":"link.chain.ton.lib.access.Ownable","type":"AcceptOwnership","opcode":"0xf9e29e4a","payload":null}}}`

	var env codec.MessageEnvelope[any]
	require.NoError(t, json.Unmarshal([]byte(raw), &env))

	err := env.LoadDecoded(bindings.Registry)
	require.ErrorContains(t, err, "message payload is null")
	require.Nil(t, env.Value)
	require.Nil(t, env.Cell)
	require.Nil(t, env.Metadata.GoType)
	require.Equal(t, "RMNOwnableMessage", env.Metadata.TypeName)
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
		require.Contains(t, err.Error(), "message payload is null")
	})

	// A zero-valued Value is not nil for struct-typed T, so an absent payload
	// must be rejected by the payload check rather than falling back to Value.
	t.Run("value-typed envelope rejects null payload", func(t *testing.T) {
		raw := `{"contract":"link.chain.ton.ccip.Router","type":"ApplyRampUpdates","opcode":"0x7db6745d","payload":null}`

		var env codec.MessageEnvelope[router.ApplyRampUpdates]
		require.NoError(t, json.Unmarshal([]byte(raw), &env))

		err := env.LoadDecoded(bindings.Registry)
		require.Error(t, err)
		require.Contains(t, err.Error(), "message payload is null")
	})

	t.Run("value-typed envelope rejects missing payload", func(t *testing.T) {
		raw := `{"contract":"link.chain.ton.ccip.Router","type":"ApplyRampUpdates","opcode":"0x7db6745d"}`

		var env codec.MessageEnvelope[router.ApplyRampUpdates]
		require.NoError(t, json.Unmarshal([]byte(raw), &env))

		err := env.LoadDecoded(bindings.Registry)
		require.Error(t, err)
		require.Contains(t, err.Error(), "message payload is null")
	})
}

// ToCell must refuse a JSON payload that has not been decoded instead of
// encoding a zero-valued message for value-typed T.
// Authored payload JSON with an unknown field is rejected instead of silently
// dropping the field.
func TestMessageEnvelopeRejectsUnknownPayloadFields(t *testing.T) {
	raw := `{"contract":"link.chain.ton.ccip.Router","type":"ApplyRampUpdates","opcode":"0x7db6745d","payload":{"QueryID":42,"QeuryID":7}}`

	var env codec.MessageEnvelope[any]
	require.NoError(t, json.Unmarshal([]byte(raw), &env))

	err := env.LoadDecoded(bindings.Registry)
	require.ErrorContains(t, err, `unknown field "QeuryID"`)
}

func TestMessageEnvelopeToCellRequiresDecodedPayload(t *testing.T) {
	sample := router.ApplyRampUpdates{QueryID: 9}
	env, err := codec.WrapMessage(bindings.PkgCCIP+".Router", sample)
	require.NoError(t, err)
	wantCell, err := env.ToCell()
	require.NoError(t, err)
	raw, err := json.Marshal(env)
	require.NoError(t, err)

	t.Run("pointer envelope", func(t *testing.T) {
		var decoded codec.MessageEnvelope[*router.ApplyRampUpdates]
		require.NoError(t, json.Unmarshal(raw, &decoded))

		_, err := decoded.ToCell()
		require.ErrorContains(t, err, "not decoded")

		require.NoError(t, decoded.LoadDecoded(bindings.Registry))
		got, err := decoded.ToCell()
		require.NoError(t, err)
		require.Equal(t, wantCell.Hash(), got.Hash())
	})

	t.Run("value envelope", func(t *testing.T) {
		var decoded codec.MessageEnvelope[router.ApplyRampUpdates]
		require.NoError(t, json.Unmarshal(raw, &decoded))

		_, err := decoded.ToCell()
		require.ErrorContains(t, err, "not decoded")

		require.NoError(t, decoded.LoadDecoded(bindings.Registry))
		require.Equal(t, uint64(9), decoded.Value.QueryID)
		got, err := decoded.ToCell()
		require.NoError(t, err)
		require.Equal(t, wantCell.Hash(), got.Hash())
	})
}

// Unmarshaling replaces the whole envelope so cached cell/value state from a
// previous use can never be encoded or returned for the new input.
func TestMessageEnvelopeUnmarshalClearsCachedState(t *testing.T) {
	msgA := router.ApplyRampUpdates{QueryID: 1}
	msgB := router.ApplyRampUpdates{QueryID: 2}

	cellOf := func(t *testing.T, msg router.ApplyRampUpdates) *cell.Cell {
		t.Helper()
		c, err := tlb.ToCell(msg)
		require.NoError(t, err)
		return c
	}
	envelopeJSON := func(t *testing.T, msg router.ApplyRampUpdates) []byte {
		t.Helper()
		raw, err := json.Marshal(codec.MustWrapMessage(bindings.PkgCCIP+".Router", msg))
		require.NoError(t, err)
		return raw
	}
	rawBOC := func(t *testing.T, c *cell.Cell) []byte {
		t.Helper()
		raw, err := json.Marshal(c)
		require.NoError(t, err)
		return raw
	}

	cellA := cellOf(t, msgA)
	cellB := cellOf(t, msgB)

	t.Run("object form replaces a raw BOC cell", func(t *testing.T) {
		var env codec.MessageEnvelope[any]
		require.NoError(t, json.Unmarshal(rawBOC(t, cellA), &env))
		require.NotNil(t, env.Cell)

		require.NoError(t, json.Unmarshal(envelopeJSON(t, msgB), &env))
		require.Nil(t, env.Cell, "stale cached cell must be cleared")
		require.NotNil(t, env.Payload)

		require.NoError(t, env.LoadDecoded(bindings.Registry))
		got, err := env.ToCell()
		require.NoError(t, err)
		require.Equal(t, cellB.Hash(), got.Hash())
		v, ok := env.Value.(*router.ApplyRampUpdates)
		require.True(t, ok)
		require.Equal(t, uint64(2), v.QueryID)
	})

	t.Run("object form replaces a decoded value and cell", func(t *testing.T) {
		var env codec.MessageEnvelope[any]
		require.NoError(t, json.Unmarshal(envelopeJSON(t, msgA), &env))
		require.NoError(t, env.LoadDecoded(bindings.Registry))

		require.NoError(t, json.Unmarshal(envelopeJSON(t, msgB), &env))
		require.Nil(t, env.Cell, "stale cached cell must be cleared")
		require.Nil(t, env.Value, "stale decoded value must be cleared")
		_, err := env.ToCell()
		require.ErrorContains(t, err, "not decoded")

		require.NoError(t, env.LoadDecoded(bindings.Registry))
		got, err := env.ToCell()
		require.NoError(t, err)
		require.Equal(t, cellB.Hash(), got.Hash())
	})

	t.Run("raw BOC form replaces a decoded value", func(t *testing.T) {
		var env codec.MessageEnvelope[any]
		require.NoError(t, json.Unmarshal(envelopeJSON(t, msgA), &env))
		require.NoError(t, env.LoadDecoded(bindings.Registry))

		require.NoError(t, json.Unmarshal(rawBOC(t, cellB), &env))
		require.Nil(t, env.Value, "stale decoded value must be cleared")
		require.Nil(t, env.Payload)

		got, err := env.ToCell()
		require.NoError(t, err)
		require.Equal(t, cellB.Hash(), got.Hash())

		require.NoError(t, env.LoadDecoded(bindings.Registry))
		v, ok := env.Value.(*router.ApplyRampUpdates)
		require.True(t, ok)
		require.Equal(t, uint64(2), v.QueryID)
	})

	t.Run("value-typed envelope does not reuse the decoded value", func(t *testing.T) {
		var env codec.MessageEnvelope[router.ApplyRampUpdates]
		require.NoError(t, json.Unmarshal(envelopeJSON(t, msgA), &env))
		require.NoError(t, env.LoadDecoded(bindings.Registry))
		require.Equal(t, uint64(1), env.Value.QueryID)

		require.NoError(t, json.Unmarshal(envelopeJSON(t, msgB), &env))
		require.Equal(t, uint64(0), env.Value.QueryID, "stale decoded value must be cleared")
		_, err := env.ToCell()
		require.ErrorContains(t, err, "not decoded")

		require.NoError(t, env.LoadDecoded(bindings.Registry))
		require.Equal(t, uint64(2), env.Value.QueryID)
		got, err := env.ToCell()
		require.NoError(t, err)
		require.Equal(t, cellB.Hash(), got.Hash())
	})
}

// Envelopes written before generic instantiation suffixes were stripped carry
// the instantiated type name; validation still accepts that legacy form while
// emission stays on the bare name.
func TestMessageEnvelopeAcceptsLegacyGenericTypeName(t *testing.T) {
	inner := codec.MustWrapMessage(bindings.TypeOwnable, ownable2step.AcceptOwnership{QueryID: 42})
	outer := codec.MustWrapMessage(bindings.TypeRouter, router.RMNOwnableMessage[ownable2step.AcceptOwnership]{Content: inner})

	raw, err := json.Marshal(outer)
	require.NoError(t, err)
	require.Contains(t, string(raw), `"type":"RMNOwnableMessage"`)

	concreteName := reflect.TypeFor[router.RMNOwnableMessage[ownable2step.AcceptOwnership]]().Name()
	require.NotEqual(t, "RMNOwnableMessage", concreteName)
	registryName := reflect.TypeFor[router.RMNOwnableMessage[any]]().Name()
	require.NotEqual(t, "RMNOwnableMessage", registryName)

	withTypeName := func(name string) []byte {
		legacy := strings.Replace(string(raw), `"type":"RMNOwnableMessage"`, `"type":`+strconv.Quote(name), 1)
		require.NotEqual(t, string(raw), legacy, "fixture must contain the bare type name")
		return []byte(legacy)
	}

	t.Run("payload envelope", func(t *testing.T) {
		for name, typeName := range map[string]string{
			"concrete instantiation": concreteName,
			"registry instantiation": registryName,
		} {
			t.Run(name, func(t *testing.T) {
				var env codec.MessageEnvelope[any]
				require.NoError(t, json.Unmarshal(withTypeName(typeName), &env))

				require.NoError(t, env.LoadDecoded(bindings.Registry))
				got, err := env.ToCell()
				require.NoError(t, err)
				want, err := outer.ToCell()
				require.NoError(t, err)
				require.Equal(t, want.Hash(), got.Hash())
			})
		}
	})

	t.Run("value envelope", func(t *testing.T) {
		legacy := *outer
		legacy.Metadata.TypeName = concreteName

		require.NoError(t, legacy.LoadDecoded(bindings.Registry))
		got, err := legacy.ToCell()
		require.NoError(t, err)
		want, err := outer.ToCell()
		require.NoError(t, err)
		require.Equal(t, want.Hash(), got.Hash())
	})

	t.Run("unrelated instantiated name is rejected", func(t *testing.T) {
		var env codec.MessageEnvelope[any]
		require.NoError(t, json.Unmarshal(withTypeName("NotRMNOwnableMessage"+concreteName[len("RMNOwnableMessage"):]), &env))

		err := env.LoadDecoded(bindings.Registry)
		require.ErrorContains(t, err, "message type mismatch")
	})
}

// Metadata, when present, must agree with the decoded/value type and the
// registry: opcode is the type's magic, (contract, opcode) resolves to the
// same message type, and a cell carries the metadata opcode.
func TestMessageEnvelopeRejectsMetadataMismatch(t *testing.T) {
	env, err := codec.WrapMessage(bindings.TypeRouter, router.ApplyRampUpdates{})
	require.NoError(t, err)
	cell, err := env.ToCell()
	require.NoError(t, err)

	t.Run("value envelope with wrong opcode", func(t *testing.T) {
		tampered := *env
		tampered.Metadata.Opcode = 0xdeadbeef

		err := tampered.LoadDecoded(bindings.Registry)
		require.ErrorContains(t, err, "message opcode mismatch")
	})

	t.Run("value envelope with unknown contract", func(t *testing.T) {
		tampered := *env
		tampered.Metadata.Contract = "unknown.Contract"

		err := tampered.LoadDecoded(bindings.Registry)
		require.ErrorContains(t, err, "message type not found in registry")
	})

	t.Run("value envelope with registry resolving another type", func(t *testing.T) {
		registry := tvm.ContractTLBRegistry{
			bindings.TypeRouter: tvm.TLBMap{0x7db6745d: router.GetSenderAccount{}},
		}

		err := env.LoadDecoded(registry)
		require.ErrorContains(t, err, "registry resolves")
	})

	t.Run("cell envelope with wrong metadata opcode", func(t *testing.T) {
		tampered := codec.MessageEnvelope[*router.ApplyRampUpdates]{
			Metadata: env.Metadata,
			Cell:     cell,
		}
		tampered.Metadata.Opcode = 0xdeadbeef

		err := tampered.LoadDecoded(bindings.Registry)
		require.ErrorContains(t, err, "message opcode mismatch")
	})

	t.Run("cell envelope opcode differs from metadata", func(t *testing.T) {
		otherCell, err := tlb.ToCell(router.GetSenderAccount{})
		require.NoError(t, err)
		tampered := codec.MessageEnvelope[*router.ApplyRampUpdates]{
			Metadata: env.Metadata,
			Cell:     otherCell,
		}

		err = tampered.LoadDecoded(bindings.Registry)
		require.ErrorContains(t, err, "message opcode mismatch")
	})

	t.Run("cell envelope with unknown contract", func(t *testing.T) {
		tampered := codec.MessageEnvelope[*router.ApplyRampUpdates]{
			Metadata: env.Metadata,
			Cell:     cell,
		}
		tampered.Metadata.Contract = "unknown.Contract"

		err := tampered.LoadDecoded(bindings.Registry)
		require.ErrorContains(t, err, "message type not found in registry")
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
