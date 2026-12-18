package timelock

import (
	"reflect"
	"testing"

	"github.com/smartcontractkit/chainlink-ton/pkg/test/ton/tvmtest"
)

// TestTimelockMessageOpcodes verifies every registered Timelock message opcode
// matches the opcode declared by its Tolk struct (Timelock_<GoTypeName>).
func TestTimelockMessageOpcodes(t *testing.T) {
	tvmtest.CheckOpcodes(t, TLBs, tvmtest.OpcodeSpec{
		Prefix:  "Timelock_",
		Package: reflect.TypeFor[Data]().PkgPath(),
	})
}
