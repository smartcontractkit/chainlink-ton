package mcms

import (
	"reflect"
	"testing"

	"github.com/smartcontractkit/chainlink-ton/pkg/test/ton/tvmtest"
)

// TestMCMSMessageOpcodes verifies every registered MCMS message opcode matches
// the opcode declared by its Tolk struct (MCMS_<GoTypeName>).
func TestMCMSMessageOpcodes(t *testing.T) {
	tvmtest.CheckOpcodes(t, TLBs, tvmtest.OpcodeSpec{
		Prefix:  "MCMS_",
		Package: reflect.TypeFor[Data]().PkgPath(),
	})
}
