package codec

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"reflect"
	"strconv"
	"strings"

	"github.com/samber/lo"
	"github.com/xssnick/tonutils-go/tlb"
	"github.com/xssnick/tonutils-go/tvm/cell"

	"github.com/smartcontractkit/chainlink-ton/cciplib/ton/tvm"
)

// MessageMeta keeps the information required to serialize/deserialize TL-B messages.
type MessageMeta struct {
	Contract tvm.FullyQualifiedName
	Opcode   uint64

	// Go runtime type information
	TypeName string
	GoType   reflect.Type
}

func NewMessageMetaFromValue(contract tvm.FullyQualifiedName, v any) (MessageMeta, error) {
	v, err := EnsureTLBStructPointer(v)
	if err != nil {
		return MessageMeta{}, fmt.Errorf("failed to ensure TL-B struct pointer: %w", err)
	}

	return NewMessageMeta(contract, reflect.TypeOf(v).Elem())
}

// EnsureTLBStructPointer ensures that the provided value is a pointer to a TL-B struct or struct itself.
func EnsureTLBStructPointer(value any) (any, error) {
	if value == nil {
		return nil, errors.New("unsupported nil TL-B value")
	}

	rv := reflect.ValueOf(value)
	// Traverse pointer indirections until we reach a struct or a nil pointer.
	for rv.Kind() == reflect.Pointer {
		if rv.IsNil() {
			return nil, fmt.Errorf("unsupported nil TL-B value of type %T", value)
		}
		if rv.Elem().Kind() == reflect.Struct {
			return value, nil
		}
		rv = rv.Elem()
		value = rv.Interface()
	}

	if rv.Kind() != reflect.Struct {
		return nil, fmt.Errorf("unsupported TL-B value type %T", value)
	}

	ptr := reflect.New(rv.Type())
	ptr.Elem().Set(rv)
	return ptr.Interface(), nil
}

func NewMessageMeta(contract tvm.FullyQualifiedName, typ reflect.Type) (MessageMeta, error) {
	opcode, err := tvm.ExtractMagic(typ)
	if err != nil {
		return MessageMeta{}, fmt.Errorf("failed to parse opcode for %s: %w", typ, err)
	}

	return MessageMeta{
		Contract: contract,
		TypeName: messageTypeName(typ),
		GoType:   typ,
		Opcode:   opcode,
	}, nil
}

// messageTypeName returns the bare registry name for a TL-B message type,
// dereferencing pointers and dropping generic instantiation suffixes.
func messageTypeName(typ reflect.Type) string {
	typ = derefType(typ)
	name := typ.Name()
	if i := strings.IndexByte(name, '['); i >= 0 {
		name = name[:i]
	}
	if name != "" {
		return name
	}
	return typ.String()
}

func (m MessageMeta) QualifiedKey() string {
	return fmt.Sprintf("%s:%d", m.Contract, m.Opcode)
}

// messageJSON is the JSON representation of a MessageEnvelope, used in marshaling/unmarshaling.
type messageJSON struct {
	Contract tvm.FullyQualifiedName `json:"contract"`
	Type     string                 `json:"type"`
	Opcode   string                 `json:"opcode"`
	Payload  json.RawMessage        `json:"payload"`
}

// MessageEnvelope is the JSON-friendly representation of a TL-B message.
// The generic type parameter T represents the specific message type being wrapped.
//
// The JSON wire shape is defined via MarshalJSON/UnmarshalJSON: messageJSON, or
// a raw BOC string for a cell without contract/opcode metadata. The struct
// fields themselves are never serialized by reflection.
type MessageEnvelope[T any] struct {
	Metadata MessageMeta
	Payload  json.RawMessage
	Cell     *cell.Cell
	Value    T
}

// WrapMessage prepares a type-safe envelope for the provided TL-B message.
func WrapMessage[T any](contract tvm.FullyQualifiedName, val T) (*MessageEnvelope[T], error) {
	meta, err := NewMessageMetaFromValue(contract, val)
	if err != nil {
		return nil, err
	}

	return &MessageEnvelope[T]{
		Metadata: meta,
		Value:    val,
	}, nil
}

func MustWrapMessage[T any](contract tvm.FullyQualifiedName, val T) *MessageEnvelope[T] {
	env, err := WrapMessage(contract, val)
	if err != nil {
		panic(fmt.Sprintf("failed to wrap message: %v", err))
	}
	return env
}

// MarshalJSON ensures we persist the cached payload bytes when present.
// A cell without contract/opcode metadata is persisted as a raw BOC string.
func (e MessageEnvelope[T]) MarshalJSON() ([]byte, error) {
	// The object form is reloaded by opcode (and contract, when known), so without
	// metadata it could not be decoded again. Emit the raw BOC form UnmarshalJSON
	// accepts.
	if !e.hasTypeMetadata() && e.Cell != nil {
		return json.Marshal(e.Cell)
	}

	payload := json.RawMessage("null")
	//nolint:gocritic // allow if-else
	if e.Payload != nil && json.Valid(e.Payload) {
		payload = e.Payload
	} else if !lo.IsNil(e.Value) && e.Metadata.GoType != nil {
		// Only marshal Value when metadata records the Go type it was populated
		// from; for value-typed T a zero struct is never nil, so a cell-only
		// envelope must not lift its zero Value into the payload.
		data, err := json.Marshal(e.Value)
		if err != nil {
			return nil, fmt.Errorf("failed to marshal message value: %w", err)
		}
		payload = json.RawMessage(data)
	} else if e.Payload != nil {
		return nil, errors.New("failed to marshal message payload: invalid JSON payload bytes")
	}

	out := messageJSON{
		Contract: e.Metadata.Contract,
		Type:     e.Metadata.TypeName,
		Opcode:   fmt.Sprintf("0x%08x", e.Metadata.Opcode),
		Payload:  payload,
	}

	return json.Marshal(out)
}

// UnmarshalJSON populates the envelope metadata and rebuilds the typed value.
// It replaces the whole envelope: cached cell/value state from a previous use
// must not leak into the freshly unmarshaled one.
func (e *MessageEnvelope[T]) UnmarshalJSON(data []byte) error {
	// Try to unmarshal as raw cell first
	trimmed := bytes.TrimSpace(data)
	if len(trimmed) >= 2 && trimmed[0] == '"' && trimmed[len(trimmed)-1] == '"' {
		cellVal := new(cell.Cell)
		if err := cellVal.UnmarshalJSON(trimmed); err == nil {
			*e = MessageEnvelope[T]{Cell: cellVal}
			return nil
		}
	}

	// Fallback to full JSON envelope
	var raw messageJSON
	if err := json.Unmarshal(data, &raw); err != nil {
		return fmt.Errorf("failed to unmarshal message envelope: %w", err)
	}

	if !strings.HasPrefix(raw.Opcode, "0x") {
		return fmt.Errorf("invalid opcode format %s: missing 0x prefix", raw.Opcode)
	}

	opcode, err := strconv.ParseUint(raw.Opcode[2:], 16, 64)
	if err != nil {
		return fmt.Errorf("invalid opcode format %s: %w", raw.Opcode, err)
	}

	payload := raw.Payload
	if payload == nil {
		// An omitted payload is invalid envelope JSON. Record it as explicit
		// null so decode() rejects it for every instantiation of T (pointer or
		// value) instead of falling back to a zero-valued Value.
		payload = json.RawMessage("null")
	}

	*e = MessageEnvelope[T]{
		Metadata: MessageMeta{
			Contract: raw.Contract,
			TypeName: raw.Type,
			Opcode:   opcode,
		},
		Payload: payload,
	}
	return nil
}

// ToCell returns the encoded message body. A cached cell (from a raw BOC input
// or a previous decode) is authoritative; otherwise a set Value is encoded.
// An envelope that only carries a JSON payload must be decoded first.
func (e MessageEnvelope[T]) ToCell() (*cell.Cell, error) {
	if e.Cell != nil {
		return e.Cell, nil
	}

	if e.Payload != nil {
		return nil, errors.New("message payload is not decoded: call LoadDecoded before ToCell")
	}

	if !lo.IsNil(e.Value) {
		return tlb.ToCell(e.Value)
	}

	return nil, errors.New("no value or cell data to convert to cell")
}

func (e *MessageEnvelope[T]) LoadFromCell(slice *cell.Slice) error {
	if e == nil {
		return errors.New("invalid nil receiver")
	}

	cl, err := slice.ToCell()
	if err != nil {
		return err
	}
	*e = MessageEnvelope[T]{Cell: cl}
	return nil
}

// LoadFromRegistry attempts to populate the Value T field from the Payload or Cell using the provided registry.
func (e *MessageEnvelope[T]) LoadDecoded(r tvm.ContractTLBRegistry) error {
	val, err := e.decode(r)
	if err != nil {
		return fmt.Errorf("failed to load message from registry: %w", err)
	}

	if err = LoadNestedEnvelopes(val, r); err != nil {
		return fmt.Errorf("failed to load nested message envelopes: %w", err)
	}

	cellVal, err := tlb.ToCell(val)
	if err != nil {
		return fmt.Errorf("failed to convert loaded message to cell: %w", err)
	}

	// Unknown contract (e.g. raw BOC input): fill contract and opcode when the
	// decoded type identifies a single registered contract. When several contracts
	// share the message, fill only the opcode: it is enough to resolve the type
	// again, and the contract is left empty rather than guessed.
	valType := reflect.TypeOf(val)
	if e.Metadata.Contract == "" {
		if opcode, err := messageMagic(valType); err == nil {
			if contract, ok := uniqueContractForType(r, opcode, messageTypeName(valType)); ok {
				e.Metadata.Contract = contract
				e.Metadata.Opcode = opcode
			} else if shared, err := lookupSharedType(r, opcode); err == nil && derefType(reflect.TypeOf(shared)) == derefType(valType) {
				e.Metadata.Opcode = opcode
			}
		}
	}

	e.Value = val
	e.Metadata.TypeName = messageTypeName(valType)
	e.Metadata.GoType = valType
	e.Cell = cellVal
	return nil
}

// uniqueContractForType returns the contract whose TL-B map registers opcode
// under the given message type name, if exactly one contract does.
func uniqueContractForType(r tvm.ContractTLBRegistry, opcode uint64, typeName string) (tvm.FullyQualifiedName, bool) {
	var found tvm.FullyQualifiedName
	matches := 0
	for contract, tlbs := range r {
		registered, ok := tlbs[opcode]
		if !ok || messageTypeName(reflect.TypeOf(registered)) != typeName {
			continue
		}
		found = contract
		matches++
	}
	return found, matches == 1
}

// lookupSharedType resolves a message type by opcode alone, for envelopes whose
// contract is unknown. Several contracts may register the same opcode (e.g.
// shared library messages), which is unambiguous as long as they all register
// the same Go type; otherwise the contract is required and an error is returned.
func lookupSharedType(r tvm.ContractTLBRegistry, opcode uint64) (any, error) {
	var found any
	for _, tlbs := range r {
		registered, ok := tlbs[opcode]
		if !ok {
			continue
		}
		if found != nil && derefType(reflect.TypeOf(registered)) != derefType(reflect.TypeOf(found)) {
			return nil, fmt.Errorf("ambiguous message type for opcode=0x%08x: contracts register different types, envelope contract is required", opcode)
		}
		found = registered
	}
	if found == nil {
		return nil, fmt.Errorf("message type not found in registry for contract= opcode=0x%08x", opcode)
	}
	return found, nil
}

// derefType strips all pointer indirections from typ.
func derefType(typ reflect.Type) reflect.Type {
	for typ.Kind() == reflect.Pointer {
		typ = typ.Elem()
	}
	return typ
}

// coerceDecodedToType normalizes a decoded value to the envelope type parameter T.
//
// Decoders may return either a value or a single pointer layer, while
// MessageEnvelope[T] can be instantiated with either shape (for example T or *T).
//
// This helper performs a small, deterministic set of conversions:
//  1. Direct type assertion to T.
//  2. One-level pointer dereference and assertion to T.
//
// It returns (zero, false) when the decoded value cannot be safely represented as T.
func coerceDecodedToType[T any](inst any) (T, bool) {
	var zero T

	// 1. Direct assertion to T
	if val, ok := inst.(T); ok {
		return val, true
	}

	// 2. One-level pointer dereference and assertion to T
	decodedVal := reflect.ValueOf(inst)
	if !decodedVal.IsValid() {
		return zero, false
	}

	if decodedVal.Kind() == reflect.Pointer {
		if decodedVal.IsNil() {
			return zero, false
		}

		if val, ok := decodedVal.Elem().Interface().(T); ok {
			return val, true
		}
	}

	return zero, false
}

// validateTypeName rejects an envelope whose displayed type does not match the
// concrete type selected by the registry or decoded from the cell. Envelopes
// written before generic instantiation suffixes were stripped carry the
// instantiated name (e.g. "RMNOwnableMessage[github.com/.../AcceptOwnership]");
// accept those too while continuing to emit the bare name.
func (e MessageEnvelope[T]) validateTypeName(typ reflect.Type) error {
	want := e.Metadata.TypeName
	if want == "" {
		return nil
	}
	got := messageTypeName(typ)
	if want != got && !isInstantiatedTypeName(want, got) {
		return fmt.Errorf("message type mismatch: envelope has %q, decoded type is %q for contract=%s opcode=0x%08x", want, got, e.Metadata.Contract, e.Metadata.Opcode)
	}
	return nil
}

// isInstantiatedTypeName reports whether name is a legacy generic-instantiated
// form of the bare type name, e.g. "RMNOwnableMessage[github.com/.../AcceptOwnership]".
func isInstantiatedTypeName(name, bare string) bool {
	return strings.HasPrefix(name, bare+"[") && strings.HasSuffix(name, "]")
}

// hasTypeMetadata reports whether the envelope carries contract/opcode
// metadata. Metadata-free envelopes come from raw BOC strings. The contract may
// be empty with the opcode set when several contracts share the message.
func (e MessageEnvelope[T]) hasTypeMetadata() bool {
	return e.Metadata.Contract != "" || e.Metadata.Opcode != 0
}

// messageMagic returns the TL-B magic (message opcode) of a message type.
func messageMagic(typ reflect.Type) (uint64, error) {
	typ = derefType(typ)
	opcode, err := tvm.ExtractMagic(typ)
	if err != nil {
		return 0, fmt.Errorf("failed to extract opcode for decoded type %s: %w", messageTypeName(typ), err)
	}
	return opcode, nil
}

// lookupType resolves the registry type for opcode, scoped to the envelope
// contract when known and across all contracts otherwise.
func (e MessageEnvelope[T]) lookupType(r tvm.ContractTLBRegistry, opcode uint64) (any, error) {
	if e.Metadata.Contract == "" {
		return lookupSharedType(r, opcode)
	}
	registered, ok := r.Lookup(e.Metadata.Contract, opcode)
	if !ok {
		return nil, fmt.Errorf("message type not found in registry for contract=%s opcode=0x%08x", e.Metadata.Contract, opcode)
	}
	return registered, nil
}

// lookupMetadataType resolves the registry type selected by envelope metadata
// and checks that its opcode matches opcode. It returns nil when metadata is
// absent (metadata-free raw BOC envelopes).
func (e MessageEnvelope[T]) lookupMetadataType(r tvm.ContractTLBRegistry, opcode uint64) (any, error) {
	if !e.hasTypeMetadata() {
		return nil, nil
	}
	if opcode != e.Metadata.Opcode {
		return nil, fmt.Errorf("message opcode mismatch: envelope has 0x%08x, message has 0x%08x", e.Metadata.Opcode, opcode)
	}
	return e.lookupType(r, opcode)
}

// validateMetadata checks that envelope metadata, when present, matches a
// value-typed message: the opcode is the type's magic and (contract, opcode)
// resolves in the registry to the same message type. The payload and cell
// paths select their type from the registry, so they only validate the type
// name against the metadata.
func (e MessageEnvelope[T]) validateMetadata(r tvm.ContractTLBRegistry, typ reflect.Type) error {
	if err := e.validateTypeName(typ); err != nil {
		return err
	}
	if !e.hasTypeMetadata() {
		return nil
	}
	opcode, err := messageMagic(typ)
	if err != nil {
		return err
	}
	registered, err := e.lookupMetadataType(r, opcode)
	if err != nil {
		return err
	}
	registeredName := messageTypeName(reflect.TypeOf(registered))
	if got := messageTypeName(typ); got != registeredName {
		return fmt.Errorf("message type mismatch: registry resolves contract=%s opcode=0x%08x to %q, decoded type is %q", e.Metadata.Contract, e.Metadata.Opcode, registeredName, got)
	}
	return nil
}

// isJSONNull reports whether data is the JSON null literal.
func isJSONNull(data json.RawMessage) bool {
	return bytes.Equal(bytes.TrimSpace(data), []byte("null"))
}

// decode attempts to decode the message using either the Payload or Cell and the provided registry.
func (e MessageEnvelope[T]) decode(r tvm.ContractTLBRegistry) (T, error) {
	var zero T

	if e.Payload == nil && e.Cell == nil && !lo.IsNil(e.Value) {
		if err := e.validateMetadata(r, reflect.TypeOf(e.Value)); err != nil {
			return zero, err
		}
		return e.Value, nil
	}

	// TODO: (ops): map contract name to opcode (as a fallback) !!
	// Try to load from JSON payload + registry
	if e.Payload != nil {
		// The envelope JSON is the human-reviewable authoring format: a null
		// payload is invalid input, not a zero-valued message.
		if isJSONNull(e.Payload) {
			return zero, fmt.Errorf("message payload is null for contract=%s opcode=0x%08x", e.Metadata.Contract, e.Metadata.Opcode)
		}

		typ, err := e.lookupType(r, e.Metadata.Opcode)
		if err != nil {
			return zero, err
		}

		// Create pointer to concrete decode target type (avoid **T when registry stores *T)
		rt := reflect.TypeOf(typ)
		if rt.Kind() == reflect.Pointer {
			rt = rt.Elem()
		}
		if err := e.validateTypeName(rt); err != nil {
			return zero, err
		}
		inst := reflect.New(rt).Interface()
		// Authored payload JSON must match the message type exactly: unknown
		// fields are almost always typos and must not silently zero a field.
		dec := json.NewDecoder(bytes.NewReader(e.Payload))
		dec.DisallowUnknownFields()
		if err := dec.Decode(inst); err != nil {
			return zero, fmt.Errorf("failed to unmarshal payload into type %s: %w", rt.String(), err)
		}
		if err := dec.Decode(new(struct{})); !errors.Is(err, io.EOF) {
			return zero, fmt.Errorf("failed to unmarshal payload into type %s: trailing data after JSON value", rt.String())
		}

		val, ok := coerceDecodedToType[T](inst)
		if !ok {
			return zero, fmt.Errorf("decoded value type %T does not match envelope type parameter %T", inst, zero)
		}

		return val, nil
	}

	// Try to load cell + registry
	if e.Cell != nil {
		// Metadata-free envelopes decode by the cell's own opcode across all
		// contracts. When metadata is present it selects the type and must
		// match the opcode carried by the cell.
		tlbs := r.Snapshot()
		if e.hasTypeMetadata() {
			opcode, err := cellOpcode(e.Cell)
			if err != nil {
				return zero, fmt.Errorf("failed to decode cell for contract=%s opcode=0x%08x: %w", e.Metadata.Contract, e.Metadata.Opcode, err)
			}
			registered, err := e.lookupMetadataType(r, opcode)
			if err != nil {
				return zero, err
			}
			tlbs = tvm.TLBMap{opcode: registered}
		}
		inst, err := DecodeTLBCellToAny(e.Cell, tlbs)
		if err != nil {
			return zero, fmt.Errorf("failed to decode cell for contract=%s opcode=0x%08x: %w", e.Metadata.Contract, e.Metadata.Opcode, err)
		}
		if err := e.validateTypeName(reflect.TypeOf(inst)); err != nil {
			return zero, err
		}

		val, ok := coerceDecodedToType[T](inst)
		if !ok {
			return zero, fmt.Errorf("decoded value type %T does not match envelope type parameter %T", inst, zero)
		}

		return val, nil
	}

	return zero, errors.New("no data available to decode message")
}
