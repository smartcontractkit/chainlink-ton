package lib

import (
	"encoding/json"
	"fmt"
	"reflect"
	"strconv"

	"github.com/xssnick/tonutils-go/address"
	"github.com/xssnick/tonutils-go/tvm/cell"

	"github.com/smartcontractkit/chainlink-ton/cciplib/ton/tvm"
	"github.com/smartcontractkit/chainlink-ton/pkg/ton/codec"
)

type TxInfo struct {
	Msg      MessageInfo
	ExitCode string
}

// Describes a decoded message or event.
//
// - Name is a short name of the message/event type.
// - Body carries the contents of the message/event in both compact and detailed forms.
type MessageInfo interface {
	Name() string
	Body() BodyInfo
}

// BodyInfo describes the contents of a message or event.
//
// - Compact is a single-line representation.
// - Describe is a pretty-printed, multi-line representation.
type BodyInfo interface {
	Compact() string
	Describe() string
}

type ContractDecoder interface {
	ContractType() tvm.FullyQualifiedName
	InternalMessageInfo(body *cell.Cell) (MessageInfo, error)
	ExternalMessageInfo(body *cell.Cell) (MessageInfo, error)
	EventInfo(dstAddr *address.Address, msg *cell.Cell) (MessageInfo, error)
	ExitCodeInfo(exitCode tvm.ExitCode) (string, error)
}

func NewMessageInfo(name string, msg any) (MessageInfo, error) {
	short, err := json.Marshal(msg)
	if err != nil {
		return nil, err
	}
	long, err := json.MarshalIndent(msg, "", "  ")
	if err != nil {
		return nil, err
	}
	return messageInfo{
		name:  name,
		value: msg,
		short: string(short),
		long:  string(long),
	}, nil
}

// NewMessageInfoFromCell attempts to decode the given cell using the provided TL-B candidates mapped by their opcodes.
func NewMessageInfoFromCell(t tvm.FullyQualifiedName, msg *cell.Cell, tlbs tvm.TLBMap, tlbsCtx tvm.TLBMap) (MessageInfo, error) {
	typeName, norm, err := codec.DecodeTLBValToJSON(msg, tlbs)
	if err != nil {
		return nil, fmt.Errorf("failed to decode message for contract %s: %w", t, err)
	}

	if typeName == "Cell" { // on decoder fallback (not decoded)
		return nil, codec.ErrUnknownMessage
	}

	// Second round of decoding - internal payloads using TLBs from loaded context
	_, norm, err = codec.DecodeTLBValToJSON(norm, tlbsCtx)
	if err != nil {
		return nil, fmt.Errorf("failed to decode message for contract %s: %w", t, err)
	}

	name := fmt.Sprintf("%s:%s", t, typeName)
	// Marshal the final normalized map[string]any as JSON string
	return NewMessageInfo(name, norm)
}

type messageInfo struct {
	name  string
	value any
	short string
	long  string
	refs  bool
}

// Body implements lib.MessageInfo.
func (m messageInfo) Body() BodyInfo {
	return m
}

// Name implements lib.MessageInfo.
func (m messageInfo) Name() string {
	return m.name
}

func (m messageInfo) Compact() string {
	if !m.refs {
		return m.short
	}
	raw, err := json.Marshal(collapseShared(m.value))
	if err != nil {
		return m.short
	}
	return string(raw)
}

func (m messageInfo) Describe() string {
	if !m.refs {
		return m.long
	}
	raw, err := json.MarshalIndent(collapseShared(m.value), "", "  ")
	if err != nil {
		return m.long
	}
	return string(raw)
}

// WithSharedCellRefs renders repeated maps/slices in the body as references.
// Use it for untrusted trace data where full expansion can be exponential.
func WithSharedCellRefs(info MessageInfo) MessageInfo {
	m, ok := info.(messageInfo)
	if !ok {
		return info
	}
	m.refs = true
	return m
}

const cellRefKey = "$cell"

type refKey struct {
	kind reflect.Kind
	ptr  uintptr
	len  int
	cap  int
	typ  reflect.Type
}

type refRenderer struct {
	seen map[refKey]string
	next int
}

func collapseShared(v any) any {
	r := &refRenderer{seen: make(map[refKey]string)}
	return r.render(v)
}

func (r *refRenderer) render(v any) any {
	switch t := v.(type) {
	case map[string]any:
		if t == nil {
			return t
		}
		key := refKey{kind: reflect.Map, ptr: reflect.ValueOf(t).Pointer(), typ: reflect.TypeOf(t)}
		if id, ok := r.seen[key]; ok {
			return map[string]any{cellRefKey: id}
		}
		id := r.id()
		r.seen[key] = id
		out := make(map[string]any, len(t))
		for k, val := range t {
			out[k] = r.render(val)
		}
		return out
	case []any:
		rv := reflect.ValueOf(t)
		if rv.Len() == 0 {
			return t
		}
		key := refKey{kind: reflect.Slice, ptr: rv.Pointer(), len: rv.Len(), cap: rv.Cap(), typ: rv.Type()}
		if id, ok := r.seen[key]; ok {
			return map[string]any{cellRefKey: id}
		}
		id := r.id()
		r.seen[key] = id
		out := make([]any, len(t))
		for i := range t {
			out[i] = r.render(t[i])
		}
		return out
	case *cell.Cell:
		key := refKey{kind: reflect.Pointer, ptr: reflect.ValueOf(t).Pointer(), typ: reflect.TypeOf(t)}
		if id, ok := r.seen[key]; ok {
			return map[string]any{cellRefKey: id}
		}
		r.seen[key] = r.id()
		return t
	default:
		return v
	}
}

func (r *refRenderer) id() string {
	r.next++
	return strconv.Itoa(r.next)
}

type Wrapper struct {
	Type  string
	Value any
}

func (w Wrapper) MarshalJSON() ([]byte, error) {
	// Marshal the Value first
	valueJSON, err := json.Marshal(w.Value)
	if err != nil {
		return nil, err
	}

	// Build an object like: {"<Type>": <valueJSON>}
	// Note: json.Marshal needs a map[string]json.RawMessage
	obj := map[string]json.RawMessage{
		w.Type: valueJSON,
	}
	return json.Marshal(obj)
}
