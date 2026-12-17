package codec

import (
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

// IsKnownOpcode reports whether c's opcode exists in any of the TLB maps.
func IsKnownOpcode(c *cell.Cell, tlbs ...tvm.TLBMap) bool {
	opcode, err := cellOpcode(c)
	if err != nil {
		return false
	}
	for _, tlbMap := range tlbs {
		if _, ok := tlbMap[opcode]; ok {
			return true
		}
	}
	return false
}

// DecodeTLBCellToAny decodes c using the first TLB map that contains its
// opcode and can decode the cell. A candidate may leave bits/refs behind for
// TL-B fields that represent inline remainders (for example either . ^).
func DecodeTLBCellToAny(c *cell.Cell, tlbs ...tvm.TLBMap) (any, error) {
	opcode, err := cellOpcode(c)
	if err != nil {
		return nil, err
	}

	var lastErr error
	for _, tlbMap := range tlbs {
		typ, ok := tlbMap[opcode]
		if !ok {
			continue
		}

		// tlb.LoadFromCell consumes the slice, so parse again for each candidate.
		r, err := c.BeginParse()
		if err != nil {
			return nil, fmt.Errorf("failed to begin parsing cell: %w", err)
		}
		inst := reflect.New(reflect.TypeOf(typ)).Interface()
		if err = tlb.LoadFromCell(inst, r); err != nil {
			lastErr = fmt.Errorf("failed to decode message for opcode 0x%X: %w", opcode, err)
			continue
		}
		return inst, nil
	}
	if lastErr != nil {
		return nil, lastErr
	}
	return nil, ErrUnknownMessage
}

func cellOpcode(c *cell.Cell) (uint64, error) {
	if c == nil {
		return 0, errors.New("can't decode nil as cell")
	}
	r, err := c.BeginParse()
	if err != nil {
		return 0, fmt.Errorf("failed to begin parsing cell: %w", err)
	}
	// Anything shorter than an opcode cannot be a known message. Treat it as
	// unknown so callers can keep it as an opaque cell instead of failing hard.
	if r.BitsLeft() < tvm.BitLenOpcode {
		return 0, ErrUnknownMessage
	}
	opcode, err := r.PreloadUInt(tvm.BitLenOpcode)
	if err != nil {
		return 0, fmt.Errorf("failed to preload opcode: %w", err)
	}
	return opcode, nil
}

// DecodeTLBStructToJSON normalizes v into a JSON-friendly map. The returned map
// may share nested maps when cells are referenced more than once; callers must
// treat it as read-only.
func DecodeTLBStructToJSON(v any, tlbs ...tvm.TLBMap) (string, map[string]any, error) {
	return newDecoder(tlbs...).structToJSON(v)
}

// DecodeTLBValToJSON normalizes v into a JSON-friendly value. The returned
// value may contain shared maps when cells are referenced more than once;
// callers must treat it as read-only.
func DecodeTLBValToJSON(v any, tlbs ...tvm.TLBMap) (string, any, error) {
	return newDecoder(tlbs...).valToJSON(v)
}

// decodedCell caches the result of decoding one cell.
type decodedCell struct {
	typeName string
	value    map[string]any
	err      error
}

// decoder holds per-call state. memo caches results by cell identity, so shared
// references in a parsed BOC are decoded once.
type decoder struct {
	tlbs []tvm.TLBMap
	memo map[*cell.Cell]decodedCell
}

func newDecoder(tlbs ...tvm.TLBMap) *decoder {
	return &decoder{
		tlbs: tlbs,
		memo: make(map[*cell.Cell]decodedCell),
	}
}

func (d *decoder) structToJSON(v any) (string, map[string]any, error) {
	// Checks if a value is nil or if it's a reference type with a nil underlying value.
	if lo.IsNil(v) {
		return "", nil, errors.New("can't decode nil as struct")
	}

	switch t := v.(type) {
	case *cell.Cell:
		if cached, ok := d.memo[t]; ok {
			if cached.err != nil {
				return "", nil, cached.err
			}
			return cached.typeName, cached.value, nil
		}

		inst, err := DecodeTLBCellToAny(t, d.tlbs...)
		if err != nil {
			err = fmt.Errorf("failed to decode cell to struct type (any): %w", err)
			d.memo[t] = decodedCell{err: err}
			return "", nil, err
		}

		// Now decode loaded struct (internal *cell.Cell) fields recursively.
		typeName, out, err := d.structToJSON(inst)
		d.memo[t] = decodedCell{typeName: typeName, value: out, err: err}
		return typeName, out, err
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
			return "Cell", t, nil // fallback if not a known struct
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
