package codec_test

import (
	"encoding/json"
	"fmt"
	"sync/atomic"
	"testing"

	"github.com/stretchr/testify/require"
	"github.com/xssnick/tonutils-go/address"
	"github.com/xssnick/tonutils-go/tvm/cell"

	"github.com/smartcontractkit/chainlink-ton/cciplib/ccip/bindings/ownable2step"
	"github.com/smartcontractkit/chainlink-ton/cciplib/ton/tvm"
	"github.com/smartcontractkit/chainlink-ton/pkg/bindings"
	"github.com/smartcontractkit/chainlink-ton/pkg/ccip/bindings/router"
	"github.com/smartcontractkit/chainlink-ton/pkg/ton/codec"
)

func TestLoadNestedEnvelopes_LoadsConcreteNestedEnvelope(t *testing.T) {
	payloadValue := ownable2step.TransferOwnership{
		QueryID:  42,
		NewOwner: address.MustParseAddr("UQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAJKZ"),
	}
	payloadRaw, err := json.Marshal(payloadValue)
	require.NoError(t, err)

	inner := &codec.MessageEnvelope[ownable2step.TransferOwnership]{
		Metadata: codec.MessageMeta{
			Contract: bindings.TypeOwnable,
			Opcode:   0xf21b7da1,
			TypeName: "TransferOwnership",
		},
		Payload: payloadRaw,
	}
	outer := &router.RMNOwnableMessage[ownable2step.TransferOwnership]{
		Content: inner,
	}

	require.NoError(t, codec.LoadNestedEnvelopes(outer, bindings.Registry))
	require.Equal(t, uint64(42), outer.Content.Value.QueryID)
	require.NotNil(t, outer.Content.Value.NewOwner)
	require.NotNil(t, outer.Content.Cell)
}

type cycleNode struct {
	Next *cycleNode
	Env  *codec.MessageEnvelope[ownable2step.TransferOwnership]
}

func TestLoadNestedEnvelopes_HandlesPointerCycles(t *testing.T) {
	payloadValue := ownable2step.TransferOwnership{
		QueryID:  7,
		NewOwner: address.MustParseAddr("UQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAJKZ"),
	}
	payloadRaw, err := json.Marshal(payloadValue)
	require.NoError(t, err)

	node := &cycleNode{}
	node.Next = node
	node.Env = &codec.MessageEnvelope[ownable2step.TransferOwnership]{
		Metadata: codec.MessageMeta{
			Contract: bindings.TypeOwnable,
			Opcode:   0xf21b7da1,
			TypeName: "TransferOwnership",
		},
		Payload: payloadRaw,
	}

	require.NoError(t, codec.LoadNestedEnvelopes(node, bindings.Registry))
	require.Equal(t, uint64(7), node.Env.Value.QueryID)
	require.NotNil(t, node.Env.Value.NewOwner)
}

const (
	nestedTestContract tvm.FullyQualifiedName = "test.nesting"
	nestedTestOpcode   uint64                 = 0x11111111
)

// nestedTestDecodes counts how many times a nestingWrapper payload is decoded.
// Every loaded envelope decodes its payload exactly once, so the count equals the number of envelope loads.
var nestedTestDecodes atomic.Int64

// nestingWrapper mimics generic wrappers such as router.RMNOwnableMessage: its Content field is an
// erased MessageEnvelope that requires a registry lookup to decode.
type nestingWrapper struct {
	Content *codec.MessageEnvelope[any] `json:"Content,omitempty"`
}

func (w *nestingWrapper) UnmarshalJSON(data []byte) error {
	nestedTestDecodes.Add(1)

	type plain nestingWrapper
	return json.Unmarshal(data, (*plain)(w))
}

// ToCell is required so that envelope finalization can build a cell from the decoded value.
func (w nestingWrapper) ToCell() (*cell.Cell, error) {
	return cell.BeginCell().EndCell(), nil
}

func nestedTestRegistry() tvm.ContractTLBRegistry {
	return tvm.ContractTLBRegistry{
		nestedTestContract: tvm.TLBMap{nestedTestOpcode: nestingWrapper{}},
	}
}

// nestedEnvelopeJSON returns a chain of total nested JSON envelopes.
// The outermost envelope is the root (depth 0); the innermost envelope is at depth total-1.
func nestedEnvelopeJSON(total int) string {
	envelope := fmt.Sprintf(`{"contract":%q,"type":"nestingWrapper","opcode":"%#010x","payload":{}}`,
		nestedTestContract, nestedTestOpcode)

	for i := 1; i < total; i++ {
		envelope = fmt.Sprintf(`{"contract":%q,"type":"nestingWrapper","opcode":"%#010x","payload":{"Content":%s}}`,
			nestedTestContract, nestedTestOpcode, envelope)
	}

	return envelope
}

func TestLoadNestedEnvelopes_DecodesEachEnvelopeOnce(t *testing.T) {
	registry := nestedTestRegistry()

	// Work must grow linearly with depth: every envelope is decoded exactly once.
	// The innermost depth stays within MaxEnvelopeNestingDepth.
	depths := []int{1, 8, 20, codec.MaxEnvelopeNestingDepth + 1}
	for _, depth := range depths {
		t.Run(fmt.Sprintf("envelopes_%d", depth), func(t *testing.T) {
			nestedTestDecodes.Store(0)

			var env codec.MessageEnvelope[any]
			require.NoError(t, json.Unmarshal([]byte(nestedEnvelopeJSON(depth)), &env))
			require.NoError(t, env.LoadDecoded(registry))

			require.EqualValues(t, depth, nestedTestDecodes.Load())
			require.NotNil(t, env.Cell)

			// Every nested envelope has been loaded and finalized.
			wrapper, ok := env.Value.(*nestingWrapper)
			require.True(t, ok)
			for i := 1; i < depth; i++ {
				require.NotNil(t, wrapper.Content)
				require.NotNil(t, wrapper.Content.Value)
				require.NotNil(t, wrapper.Content.Cell)
				wrapper, ok = wrapper.Content.Value.(*nestingWrapper)
				require.True(t, ok)
			}
			require.Nil(t, wrapper.Content)
		})
	}
}

func TestLoadNestedEnvelopes_LoadsNestedRMNOwnableMessageChain(t *testing.T) {
	payloadValue := ownable2step.TransferOwnership{
		QueryID:  42,
		NewOwner: address.MustParseAddr("UQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAJKZ"),
	}
	payloadRaw, err := json.Marshal(payloadValue)
	require.NoError(t, err)

	// The innermost envelope carries the ownable message; each wrapper envelope embeds the previous
	// envelope in its Content field, matching the payload shape produced by router.RMNOwnableMessage.
	envelope := fmt.Sprintf(`{"contract":%q,"type":"TransferOwnership","opcode":"0xf21b7da1","payload":%s}`,
		bindings.TypeOwnable, payloadRaw)

	const wrappers = 6
	for i := 0; i < wrappers; i++ {
		envelope = fmt.Sprintf(`{"contract":%q,"type":"RMNOwnableMessage","opcode":"0xaf7a9ac6","payload":{"Content":%s}}`,
			bindings.TypeRouter, envelope)
	}

	var env codec.MessageEnvelope[any]
	require.NoError(t, json.Unmarshal([]byte(envelope), &env))
	require.NoError(t, env.LoadDecoded(bindings.Registry))

	wrapper, ok := env.Value.(*router.RMNOwnableMessage[any])
	require.True(t, ok)
	for i := 1; i < wrappers; i++ {
		require.NotNil(t, wrapper.Content)
		require.NotNil(t, wrapper.Content.Value)
		require.NotNil(t, wrapper.Content.Cell)
		wrapper, ok = wrapper.Content.Value.(*router.RMNOwnableMessage[any])
		require.True(t, ok)
	}

	require.NotNil(t, wrapper.Content)
	require.NotNil(t, wrapper.Content.Cell)
	leaf, ok := wrapper.Content.Value.(*ownable2step.TransferOwnership)
	require.True(t, ok)
	require.Equal(t, uint64(42), leaf.QueryID)
}

func TestLoadNestedEnvelopes_RejectsExcessiveNesting(t *testing.T) {
	registry := nestedTestRegistry()

	// depth total -> deepest envelope is at depth total-1; MaxEnvelopeNestingDepth is allowed.
	var allowed codec.MessageEnvelope[any]
	require.NoError(t, json.Unmarshal([]byte(nestedEnvelopeJSON(codec.MaxEnvelopeNestingDepth+1)), &allowed))
	require.NoError(t, allowed.LoadDecoded(registry))

	nestedTestDecodes.Store(0)

	var tooDeep codec.MessageEnvelope[any]
	require.NoError(t, json.Unmarshal([]byte(nestedEnvelopeJSON(codec.MaxEnvelopeNestingDepth+2)), &tooDeep))

	err := tooDeep.LoadDecoded(registry)
	require.ErrorIs(t, err, codec.ErrEnvelopeNestingTooDeep)
	require.ErrorContains(t, err, fmt.Sprintf("depth %d exceeds maximum %d", codec.MaxEnvelopeNestingDepth+1, codec.MaxEnvelopeNestingDepth))

	// The first MaxEnvelopeNestingDepth+1 envelopes decoded; the one above the cap was rejected before decoding.
	require.EqualValues(t, codec.MaxEnvelopeNestingDepth+1, nestedTestDecodes.Load())
}
