package codec

import (
	"fmt"
	"reflect"

	"github.com/smartcontractkit/chainlink-ton/cciplib/ton/tvm"
)

// envelopeLoader is implemented by MessageEnvelope[T] so the walker can load any generic
// instantiation through its common unexported method.
type envelopeLoader interface {
	loadDecoded(tvm.ContractTLBRegistry, int) error
}

// LoadNestedEnvelopes recursively traverses value and loads any nested MessageEnvelope instances.
//
// It works for any concrete generic instantiation (for example MessageEnvelope[T], *MessageEnvelope[T],
// MessageEnvelope[any], etc.) by matching the common envelopeLoader method rather than a concrete
// generic type. Each envelope is loaded once: after loading an envelope the walker returns, because
// loadDecoded already traversed the envelope's decoded value for further nested envelopes.
// Cycles through pointers are detected and skipped.
// Nesting deeper than MaxEnvelopeNestingDepth is rejected with ErrEnvelopeNestingTooDeep.
func LoadNestedEnvelopes(value any, registry tvm.ContractTLBRegistry) error {
	return loadNestedEnvelopes(value, registry, 1)
}

// loadNestedEnvelopes starts a walk with a fresh visited map at the given envelope nesting depth.
func loadNestedEnvelopes(value any, registry tvm.ContractTLBRegistry, depth int) error {
	visited := make(map[uintptr]struct{})
	return loadNestedEnvelopesValue(reflect.ValueOf(value), registry, visited, depth)
}

// loadNestedEnvelopesValue is the recursive implementation of LoadNestedEnvelopes that operates on reflect.Value.
//
// depth is the nesting depth assigned to envelopes found in v. It stays constant while descending
// through non-envelope values and increases by one when descending into an envelope's decoded value.
func loadNestedEnvelopesValue(v reflect.Value, registry tvm.ContractTLBRegistry, visited map[uintptr]struct{}, depth int) error {
	if !v.IsValid() {
		return nil
	}

	for v.Kind() == reflect.Interface {
		if v.IsNil() {
			return nil
		}
		v = v.Elem()
	}

	if v.Kind() == reflect.Pointer {
		if v.IsNil() {
			return nil
		}

		ptr := v.Pointer()
		if ptr != 0 {
			if _, ok := visited[ptr]; ok {
				return nil
			}
			visited[ptr] = struct{}{}
		}
	}

	if loader, ok := asEnvelopeLoader(v); ok {
		if err := loader.loadDecoded(registry, depth); err != nil {
			return fmt.Errorf("failed to decode nested envelope: %w", err)
		}

		// loadDecoded already traversed the envelope's decoded value for nested envelopes.
		return nil
	}

	switch v.Kind() {
	case reflect.Pointer:
		return loadNestedEnvelopesValue(v.Elem(), registry, visited, depth)
	case reflect.Struct:
		for _, field := range v.Fields() {
			//nolint:staticcheck // skip De Morgan's law
			if !field.CanInterface() && !(field.CanAddr() && field.Addr().CanInterface()) {
				continue
			}
			if err := loadNestedEnvelopesValue(field, registry, visited, depth); err != nil {
				return err
			}
		}
	case reflect.Slice, reflect.Array:
		if v.Type().Elem().Kind() == reflect.Uint8 {
			// Byte slices (for example json.RawMessage payloads) cannot contain envelopes.
			return nil
		}
		for i := 0; i < v.Len(); i++ {
			if err := loadNestedEnvelopesValue(v.Index(i), registry, visited, depth); err != nil {
				return err
			}
		}
	case reflect.Map:
		iter := v.MapRange()
		for iter.Next() {
			if err := loadNestedEnvelopesValue(iter.Value(), registry, visited, depth); err != nil {
				return err
			}
		}
	default:
		// No further traversal needed for other kinds
		return nil
	}

	return nil
}

// asEnvelopeLoader returns the envelope loader implemented by the value,
// checking both value and pointer receivers.
func asEnvelopeLoader(v reflect.Value) (envelopeLoader, bool) {
	if !v.IsValid() {
		return nil, false
	}

	if v.CanInterface() {
		if loader, ok := v.Interface().(envelopeLoader); ok {
			return loader, true
		}
	}

	if v.CanAddr() && v.Addr().CanInterface() {
		if loader, ok := v.Addr().Interface().(envelopeLoader); ok {
			return loader, true
		}
	}

	return nil, false
}
