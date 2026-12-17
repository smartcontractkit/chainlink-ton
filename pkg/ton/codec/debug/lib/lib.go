package lib

import (
	"encoding/json"
	"fmt"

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
	Compact() (string, error)
	Describe() (string, error)
}

type ContractDecoder interface {
	ContractType() tvm.FullyQualifiedName
	InternalMessageInfo(body *cell.Cell) (MessageInfo, error)
	ExternalMessageInfo(body *cell.Cell) (MessageInfo, error)
	EventInfo(dstAddr *address.Address, msg *cell.Cell) (MessageInfo, error)
	ExitCodeInfo(exitCode tvm.ExitCode) (string, error)
}

func NewMessageInfo(name string, msg any) MessageInfo {
	return messageInfo{
		name:  name,
		value: msg,
	}
}

// NewMessageInfoFromCell decodes a cell. tlbs decides whether this contract
// owns the body; tlbsCtx resolves the body and its nested payloads.
func NewMessageInfoFromCell(t tvm.FullyQualifiedName, msg *cell.Cell, tlbs tvm.TLBMap, tlbsCtx tvm.TLBMap) (MessageInfo, error) {
	if !codec.IsKnownOpcode(msg, tlbs) {
		return nil, codec.ErrUnknownMessage
	}
	if err := codec.CheckExpandedCellBudget(msg); err != nil {
		return nil, fmt.Errorf("message body exceeds decode budget: %w", err)
	}

	maps := []tvm.TLBMap{tlbs}
	if tlbsCtx != nil {
		maps = append(maps, tlbsCtx)
	}
	typeName, norm, err := codec.DecodeTLBValToJSON(msg, maps...)
	if err != nil {
		return nil, fmt.Errorf("failed to decode message for contract %s: %w", t, err)
	}

	if typeName == "Cell" { // on decoder fallback (not decoded)
		return nil, codec.ErrUnknownMessage
	}

	name := fmt.Sprintf("%s:%s", t, typeName)
	return NewMessageInfo(name, norm), nil
}

type messageInfo struct {
	name  string
	value any
}

// Body implements lib.MessageInfo.
func (m messageInfo) Body() BodyInfo {
	return m
}

// Name implements lib.MessageInfo.
func (m messageInfo) Name() string {
	return m.name
}

func (m messageInfo) Compact() (string, error) {
	b, err := json.Marshal(m.value)
	if err != nil {
		return "", err
	}
	return string(b), nil
}

func (m messageInfo) Describe() (string, error) {
	b, err := json.MarshalIndent(m.value, "", "  ")
	if err != nil {
		return "", err
	}
	return string(b), nil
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
