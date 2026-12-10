package codec

import (
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"reflect"
	"strings"

	"github.com/samber/lo"
	"github.com/xssnick/tonutils-go/tlb"
	"github.com/xssnick/tonutils-go/tvm/cell"

	"github.com/smartcontractkit/chainlink-ton/cciplib/ton/tvm"
)

var ErrUnknownMessage = errors.New("unknown message type")

func DecodeTLBCellToAny(c *cell.Cell, tlbs tvm.TLBMap) (any, error) {
	if c == nil {
		return nil, errors.New("can't decode nil as cell")
	}

	// Try to decode *cell.Cell as one of the TLBs type by reading the opcode
	r, err := c.BeginParse()
	if err != nil {
		return nil, fmt.Errorf("failed to begin parsing cell: %w", err)
	}
	// Anything shorter than an opcode cannot be a known message. Treat it as
	// unknown so callers can keep it as an opaque cell instead of failing hard.
	if r.BitsLeft() < 32 {
		return nil, ErrUnknownMessage
	}
	opcode, err := r.PreloadUInt(32)
	if err != nil {
		return nil, fmt.Errorf("failed to preload opcode: %w", err)
	}

	i, ok := tlbs[opcode]
	if !ok {
		return nil, ErrUnknownMessage
	}

	// Create new instance of the candidate type
	rt := reflect.TypeOf(i)
	inst := reflect.New(rt).Interface() // pointer to zero value

	// Attempt decode - replace tlb.FromCell with the actual decode API you have
	if err = tlb.LoadFromCell(inst, r); err != nil {
		return nil, fmt.Errorf("failed to decode message for opcode 0x%X: %w", opcode, err)
	}

	return inst, nil
}

// cellRefKey is the JSON key of the compact marker emitted instead of expanding
// a cell that was already decoded. Expanding it again would repeatedly walk the
// same sub-DAG, which is exponential for shared-cell bodies.
const cellRefKey = "$cell"

// maxDecodeRawBytes bounds the BOC bytes emitted as raw-cell fallbacks in one
// decode call. A raw cell serializes its whole reachable BOC, so distinct
// unknown cells that share a subtree could otherwise multiply that output.
// Four times the TVM per-message data limit leaves headroom above a maximal
// message body.
const maxDecodeRawBytes = 4 * (1 << 21 / 8)

// DecodeTLBStructToJSON normalizes a TL-B struct to a JSON-friendly map. Shared
// cells are expanded on every reference, so callers must only pass trusted
// inputs. Use DecodeTLBStructToJSONBounded for untrusted trace data.
func DecodeTLBStructToJSON(v any, tlbs tvm.TLBMap) (string, map[string]any, error) {
	return newDecoder(tlbs, false).structToJSON(v)
}

// DecodeTLBStructToJSONBounded is DecodeTLBStructToJSON for untrusted inputs.
// Shared cells are memoized and rendered as references after the first path.
func DecodeTLBStructToJSONBounded(v any, tlbs tvm.TLBMap) (string, map[string]any, error) {
	return newDecoder(tlbs, true).structToJSON(v)
}

// DecodeTLBValToJSON normalizes a TL-B value to JSON. Shared cells are expanded
// on every reference, so callers must only pass trusted inputs. Use
// DecodeTLBValToJSONBounded for untrusted trace data.
func DecodeTLBValToJSON(v any, tlbs tvm.TLBMap) (string, any, error) {
	return newDecoder(tlbs, false).valToJSON(v)
}

// DecodeTLBValToJSONBounded is DecodeTLBValToJSON for untrusted inputs. Shared
// cells are memoized and rendered as references after the first path.
func DecodeTLBValToJSONBounded(v any, tlbs tvm.TLBMap) (string, any, error) {
	return newDecoder(tlbs, true).valToJSON(v)
}

// decoder carries per-call state. In bounded mode, seen guards against
// shared-cell DAGs: a cell reached more than once is emitted as a compact
// marker instead of being expanded again, keeping work and output linear in the
// number of distinct cells.
type decoder struct {
	tlbs     tvm.TLBMap
	seen     map[*cell.Cell]struct{}
	bounded  bool
	rawBytes int
}

func newDecoder(tlbs tvm.TLBMap, bounded bool) *decoder {
	return &decoder{tlbs: tlbs, seen: make(map[*cell.Cell]struct{}), bounded: bounded}
}

// cellRef is the compact marker emitted for a cell that will not be expanded
// again. It identifies the cell by its content hash.
func cellRef(c *cell.Cell) map[string]any {
	return map[string]any{cellRefKey: hex.EncodeToString(c.Hash())}
}

func (d *decoder) structToJSON(v any) (string, map[string]any, error) {
	// Checks if a value is nil or if it's a reference type with a nil underlying value.
	if lo.IsNil(v) {
		return "", nil, errors.New("can't decode nil as struct")
	}

	switch t := v.(type) {
	case *cell.Cell:
		if d.bounded {
			if _, seen := d.seen[t]; seen {
				return "Cell", cellRef(t), nil
			}
			// Mark failed decodes too: valToJSON falls back on the first
			// occurrence, and later occurrences should be references.
			d.seen[t] = struct{}{}
		}

		inst, err := DecodeTLBCellToAny(t, d.tlbs)
		if err != nil {
			return "", nil, fmt.Errorf("failed to decode cell to struct type (any): %w", err)
		}

		// Now decode loaded struct (internal *cell.Cell) fields recursively
		return d.structToJSON(inst)
	default:
		// Iterate over the fields of the struct (reflect)
		rv := reflect.ValueOf(v)
		if rv.Kind() == reflect.Pointer {
			rv = rv.Elem()
		}
		if !rv.IsValid() {
			return "", nil, fmt.Errorf("failed to decode TLB struct - not valid value: type=%T; val=%v", t, rv)
		}

		if rv.Kind() != reflect.Struct {
			return "", nil, fmt.Errorf("unable to decode as JSON map - not a structure: type=%T; val=%v", t, rv)
		}

		out := make(map[string]any, rv.NumField())
		rt := rv.Type()
		for i := 0; i < rv.NumField(); i++ {
			sf := rt.Field(i)
			// skip unexported fields (e.g. the magic field)
			if sf.PkgPath != "" {
				continue
			}

			// check the json tag to determine the expected key
			k := sf.Name
			jsonTag := sf.Tag.Get("json")
			if jsonTag != "" {
				k = strings.Split(jsonTag, ",")[0] // parse json tag options (key)
			}

			fv := rv.Field(i)
			_, decoded, err := d.valToJSON(fv.Interface())
			if err != nil {
				return "", nil, fmt.Errorf("failed to decode TLB value: %w", err)
			}
			out[k] = decoded
		}
		return rt.Name(), out, nil
	}
}

func (d *decoder) valToJSON(v any) (string, any, error) {
	// Checks if a value is nil or if it's a reference type with a nil underlying value.
	if lo.IsNil(v) {
		return "<nil>", v, nil
	}

	switch t := v.(type) {
	case *cell.Cell:
		typeName, decoded, err := d.structToJSON(t)
		if err != nil {
			if !d.bounded {
				return "Cell", t, nil // fallback if not a known struct
			}
			// A raw cell serializes its whole reachable BOC, so budget it;
			// distinct unknown cells that share a subtree would otherwise
			// multiply that output.
			boc := len(t.ToBOC())
			if d.rawBytes+boc > maxDecodeRawBytes {
				return "Cell", cellRef(t), nil
			}
			d.rawBytes += boc
			return "Cell", t, nil
		}

		return typeName, decoded, nil
	default:
		// for slices/arrays/structs/maps repeat normalization recursively
		rv := reflect.ValueOf(t)
		if !rv.IsValid() {
			return "<invalid>", nil, nil
		}

		switch rv.Kind() {
		case reflect.Slice, reflect.Array:
			if rv.Type().Elem().Kind() == reflect.Uint8 {
				// Early exit for []byte / [N]byte and any alias
				return rv.Type().Name(), t, nil
			}

			out := make([]any, rv.Len())
			for i := 0; i < rv.Len(); i++ {
				_, decoded, err := d.valToJSON(rv.Index(i).Interface())
				if err != nil {
					return "", nil, err
				}
				out[i] = decoded
			}
			return rv.Type().String(), out, nil
		case reflect.Map:
			out := map[string]any{}
			for _, k := range rv.MapKeys() {
				keyStr := fmt.Sprint(k.Interface())
				_, decoded, err := d.valToJSON(rv.MapIndex(k).Interface())
				if err != nil {
					return "", nil, err
				}
				out[keyStr] = decoded
			}
			return rv.Type().String(), out, nil
		case reflect.Struct:
			// recurse on nested struct
			// create pointer to struct so structToJSON can handle exported fields
			ptr := reflect.New(rv.Type()).Interface()
			reflect.ValueOf(ptr).Elem().Set(rv)

			// if there is a json.Marshaler (either on the value or the pointer), prefer it.
			jmType := reflect.TypeFor[json.Marshaler]()
			if rv.CanAddr() && rv.Addr().Type().Implements(jmType) || rv.Type().Implements(jmType) {
				return "", v, nil
			}

			typeName, decoded, err := d.structToJSON(ptr)
			if err != nil {
				return "", nil, fmt.Errorf("failed to decode TLB struct: %w; val=%v", err, t)
			}

			return typeName, decoded, nil
		default:
			return rv.Type().Name(), t, nil
		}
	}
}

// Returns ordered keys based TL-B annotated struct type
func DecodeTLBStructKeys(v any, tlbs tvm.TLBMap) ([]string, error) {
	// Checks if a value is nil or if it's a reference type with a nil underlying value.
	if lo.IsNil(v) {
		return nil, errors.New("can't decode nil as struct")
	}

	switch t := v.(type) {
	case *cell.Cell:
		inst, err := DecodeTLBCellToAny(t, tlbs)
		if err != nil {
			return nil, fmt.Errorf("failed to decode cell to struct type (any): %w", err)
		}

		// Now decode loaded struct (internal *cell.Cell) fields recursively
		return DecodeTLBStructKeys(inst, tlbs)
	default:
		// Iterate over the fields of the struct (reflect)
		rv := reflect.ValueOf(v)
		if rv.Kind() == reflect.Pointer {
			rv = rv.Elem()
		}
		if !rv.IsValid() {
			return nil, fmt.Errorf("failed to decode TLB struct - not valid value: type=%T; val=%v", t, rv)
		}

		if rv.Kind() != reflect.Struct {
			return nil, fmt.Errorf("unable to decode as JSON map - not a structure: type=%T; val=%v", t, rv)
		}

		out := []string{}
		rt := rv.Type()
		for i := 0; i < rv.NumField(); i++ {
			sf := rt.Field(i)
			// skip unexported fields (e.g. the magic field)
			if sf.PkgPath != "" {
				continue
			}

			// check the json tag to determine the expected key
			k := sf.Name
			jsonTag := sf.Tag.Get("json")
			if jsonTag != "" {
				k = strings.Split(jsonTag, ",")[0] // parse json tag options (key)
			}

			if k == "" {
				continue
			}

			out = append(out, k)
		}
		return out, nil
	}
}
