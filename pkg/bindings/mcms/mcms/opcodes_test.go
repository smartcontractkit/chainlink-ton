package mcms

import (
	"reflect"
	"testing"

	"github.com/smartcontractkit/chainlink-ton/pkg/test/ton/tvmtest"
)

// TestMCMSMessageOpcodes verifies every registered MCMS message opcode matches
// crc32 of its Tolk struct name (MCMS_<GoTypeName>).
func TestMCMSMessageOpcodes(t *testing.T) {
	tvmtest.CheckOpcodes(t, TLBs, tvmtest.OpcodeSpec{
		Prefix:  "MCMS_",
		Package: reflect.TypeFor[Data]().PkgPath(),
	})
}
