package timelock

import (
	"reflect"
	"testing"

	"github.com/smartcontractkit/chainlink-ton/pkg/test/ton/tvmtest"
)

// TestTimelockMessageOpcodes verifies every registered Timelock message opcode
// matches crc32 of its Tolk struct name (Timelock_<GoTypeName>).
func TestTimelockMessageOpcodes(t *testing.T) {
	tvmtest.CheckOpcodes(t, TLBs, tvmtest.OpcodeSpec{
		Prefix:  "Timelock_",
		Package: reflect.TypeFor[Data]().PkgPath(),
		TolkNames: map[string]string{
			// The Tolk struct is spelled with a single "l".
			"Cancelled": "Timelock_Canceled",
		},
	})
}
