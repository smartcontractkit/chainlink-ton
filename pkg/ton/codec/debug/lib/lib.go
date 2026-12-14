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
		short: string(short),
		long:  string(long),
	}, nil
}

// NewMessageInfoFromCell decodes a cell. contractTLBs decides whether this
// contract owns the body; contextTLBs resolves the body and its nested payloads.
func NewMessageInfoFromCell(t tvm.FullyQualifiedName, msg *cell.Cell, contractTLBs tvm.TLBMap, contextTLBs tvm.TLBMap) (MessageInfo, error) {
	if !ownsOpcode(msg, contractTLBs) {
		return nil, codec.ErrUnknownMessage
	}
	if contextTLBs == nil {
		contextTLBs = contractTLBs
	}

	typeName, norm, err := codec.DecodeTLBValToJSON(msg, contextTLBs)
	if err != nil {
		return nil, fmt.Errorf("failed to decode message for contract %s: %w", t, err)
	}

	if typeName == "Cell" { // on decoder fallback (not decoded)
		return nil, codec.ErrUnknownMessage
	}

	name := fmt.Sprintf("%s:%s", t, typeName)
	// Marshal the final normalized map[string]any as JSON string
	return NewMessageInfo(name, norm)
}

func ownsOpcode(msg *cell.Cell, tlbs tvm.TLBMap) bool {
	if msg == nil {
		return false
	}
	s, err := msg.BeginParse()
	if err != nil || s.BitsLeft() < tvm.BitLenOpcode {
		return false
	}
	opcode, err := s.LoadUInt(tvm.BitLenOpcode)
	if err != nil {
		return false
	}
	_, ok := tlbs[opcode]
	return ok
}

type messageInfo struct {
	name  string
	short string
	long  string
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
	return m.short
}

func (m messageInfo) Describe() string {
	return m.long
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
