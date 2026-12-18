package lockreleaselockbox

import (
	"reflect"
	"testing"

	"github.com/smartcontractkit/chainlink-ton/pkg/test/ton/tvmtest"
)

// TestLockReleaseLockboxMessageOpcodes verifies every registered message opcode
// matches the opcode declared by its Tolk struct (LockReleaseLockboxTokenPool_<GoTypeName>).
func TestLockReleaseLockboxMessageOpcodes(t *testing.T) {
	tvmtest.CheckOpcodes(t, TLBs, tvmtest.OpcodeSpec{
		Prefix:  "LockReleaseLockboxTokenPool_",
		Package: reflect.TypeFor[Storage]().PkgPath(),
		Skip: map[string]bool{
			// Standard jetton opcode 0xd53276db; `nolint:opcode` on-chain, so it
			// intentionally deviates from crc32("ReturnExcessesBack").
			"ReturnExcessesBack": true,
		},
	})
}
