package message

import (
	"errors"
	"fmt"

	"github.com/xssnick/tonutils-go/tlb"
	"github.com/xssnick/tonutils-go/tvm/cell"

	"github.com/smartcontractkit/chainlink-ton/cciplib/ton/tvm"
	"github.com/smartcontractkit/chainlink-ton/pkg/ton/event"
)

// ParseExtMsgOut returns body and event signature(topic) for an external out message.
func ParseExtMsgOut(msg *tlb.ExternalMessageOut) (sig uint32, body *cell.Cell, err error) {
	// for ExtMsgOut we use topic for event sig
	bucket := event.NewExtOutLogBucket(msg.DestAddr())
	topic, err := bucket.DecodeEventTopic()
	if err != nil {
		// decoding issue, don't panic
		return 0, nil, errors.New("failed to decode event topic")
	}

	return topic, msg.Payload(), nil
}

// ParseInternalMsg returns body and event signature(opcode) for an internal message.
// this function extracts opcode, and returns remaining body slice as a cell
//
// It returns a nil body when the message carries no opcode, either because it has
// no payload (a plain transfer) or because its body is shorter than an opcode.
func ParseInternalMsg(msg *tlb.InternalMessage) (sig uint32, body *cell.Cell, err error) {
	payload := msg.Payload()
	if payload == nil {
		return 0, nil, nil // no payload
	}

	// extract opcode and remaining body in separate operations to avoid state mutation
	opcode, remainingBody, err := extractOpcodeAndBody(payload)
	if err != nil {
		return 0, nil, fmt.Errorf("failed to extract opcode and body: %w", err)
	}

	return opcode, remainingBody, nil
}

// extractOpcodeAndBody safely extracts the opcode and remaining body without mutating the original cell.
// A body shorter than an opcode holds no event and is not an error: it returns a zero opcode and a nil body.
func extractOpcodeAndBody(payload *cell.Cell) (opcode uint32, remainingBody *cell.Cell, err error) {
	// create a slice for reading without mutating the original
	payloadSlice, err := payload.BeginParse()
	if err != nil {
		return 0, nil, fmt.Errorf("failed to begin parsing payload: %w", err)
	}

	// bodies shorter than an opcode (e.g. a plain transfer) carry no event signature: skip them
	if payloadSlice.BitsLeft() < 32 {
		return 0, nil, nil
	}

	// extract opcode (first 32 bits)
	opcode64, err := payloadSlice.LoadUInt(32)
	if err != nil {
		return 0, nil, fmt.Errorf("failed to load opcode: %w", err)
	}
	opcode = uint32(opcode64) //nolint:gosec // LoadUInt(32) guarantees this fits in uint32

	// create a new cell from the remaining data after opcode
	if payloadSlice.BitsLeft() == 0 {
		// no remaining bits, create empty cell
		remainingBody = tvm.EmptyCell
	} else {
		// convert remaining data to cell
		remainingBody, err = payloadSlice.ToCell()
		if err != nil {
			return 0, nil, fmt.Errorf("failed to convert remaining body to cell: %w", err)
		}
	}

	return opcode, remainingBody, nil
}
