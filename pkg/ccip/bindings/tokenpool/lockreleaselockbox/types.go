package lockreleaselockbox

import (
	"maps"

	"github.com/xssnick/tonutils-go/address"
	"github.com/xssnick/tonutils-go/tlb"

	"github.com/smartcontractkit/chainlink-ton/cciplib/ton/tvm"
	"github.com/smartcontractkit/chainlink-ton/pkg/bindings/jetton"
	"github.com/smartcontractkit/chainlink-ton/pkg/ccip/bindings/tokenpool"
)

// --- Constants ---

const (
	// ReceiverAccountDeployValue is the TON value sent when deploying the per-release
	// DepositAccount (off-ramp role). lock_release_lockbox deploys with value 0 and carries
	// the remaining message value through (SEND_MODE_CARRY_ALL_REMAINING_MESSAGE_VALUE).
	ReceiverAccountDeployValue = 0
)

// --- Data types ---

// LockContext represents the context for a lock operation. Carries the full forward payload
// for post-lock finalization.
type LockContext struct {
	_              tlb.Magic                          `tlb:"#60fdb63b" json:"-"` //nolint:revive // (opcode) should stay uninitialized
	ForwardPayload tokenpool.LockOrBurnForwardPayload `tlb:"^"`
	// TransferInitiator is the incoming transfer notification's initiator (the source DA); used
	// unless the request carries an explicit returnTo.
	TransferInitiator *address.Address `tlb:"addr required"`
}

// ReleaseContext represents the context passed to the DepositAccount (off-ramp role) for
// release operations. Carries the full forward payload for post-release finalization.
type ReleaseContext struct {
	_              tlb.Magic                             `tlb:"#90230477" json:"-"` //nolint:revive // (opcode) should stay uninitialized
	ForwardPayload tokenpool.ReleaseOrMintForwardPayload `tlb:"^"`
}

// --- Storage ---

// Storage represents the LockReleaseLockboxTokenPool contract storage.
type Storage struct {
	PoolData tokenpool.Storage `tlb:"^"`
	Lockbox  *address.Address  `tlb:"addr required"` // JettonLockBox address
}

// --- Exit Codes ---

// ExitCode represents a LockReleaseLockboxTokenPool-specific error code.
// FACILITY_ID = 209, base error = 20900.
type ExitCode tvm.ExitCode

//go:generate go run golang.org/x/tools/cmd/stringer@v0.50.0 -type=ExitCode -trimprefix=ExitCode -output=exitcode_string.go

const (
	ExitCodeLockBoxNotConfigured      ExitCode = 20900 // Facility ID 209 * 100
	ExitCodeLockBoxDepositFailed      ExitCode = 20902
	ExitCodeLockBoxWithdrawFailed     ExitCode = 20906
	ExitCodeLockBoxVerificationFailed ExitCode = 20907
	ExitCodeInvalidDepositPayload     ExitCode = 20908
	ExitCodeInvalidWithdrawPayload    ExitCode = 20909
)

// New converts an ExitCode to a tvm.ExitCode.
func (e ExitCode) New() tvm.ExitCode {
	return tvm.ExitCode(e)
}

// --- TLB Registry ---

// TLBs extends the base TokenPool messages, which this pool handles too.
var TLBs = func() tvm.TLBMap {
	m := maps.Clone(tokenpool.TLBs)
	delete(m, tvm.TLBMapKeyStorage)
	maps.Copy(m, tvm.MustNewTLBMap([]any{
		// Incoming
		jetton.ReturnExcessesBack{},
		// Context types
		LockContext{},
		ReleaseContext{},
	}))
	return m.MustWithStorageType(Storage{})
}()

// --- Standard interface ---

// Re-import common types from the parent tokenpool package for convenience.
type (
	LockOrBurn                   = tokenpool.LockOrBurn
	ReleaseOrMint                = tokenpool.ReleaseOrMint
	LockOrBurnTransferDetails    = tokenpool.LockOrBurnTransferDetails
	ReleaseOrMintTransferDetails = tokenpool.ReleaseOrMintTransferDetails
	LockOrBurnForwardPayload     = tokenpool.LockOrBurnForwardPayload
	ChainSelector                = tokenpool.ChainSelector
)
