package timelock

import (
	"math/big"
	"strings"

	"github.com/xssnick/tonutils-go/address"
	"github.com/xssnick/tonutils-go/tlb"
	"github.com/xssnick/tonutils-go/tvm/cell"

	"github.com/smartcontractkit/chainlink-ton/cciplib/ccip/bindings/common"
	"github.com/smartcontractkit/chainlink-ton/cciplib/ton/hash"
	"github.com/smartcontractkit/chainlink-ton/cciplib/ton/tlbe"
	"github.com/smartcontractkit/chainlink-ton/cciplib/ton/tvm"
	"github.com/smartcontractkit/chainlink-ton/pkg/bindings/lib/access/rbac"
)

// --- Messages - incoming ---

// Initializes the contract with the following parameters:
//
// - `minDelay`: initial minimum delay for operations
// - `admin`: account to be granted admin role
// - `proposers`: accounts to be granted proposer role
// - `executors`: accounts to be granted executor role
// - `cancellers`: accounts to be granted canceller role
// - `bypassers`: accounts to be granted bypasser role
type Init struct {
	_ tlb.Magic `tlb:"#4982fcfd" json:"-"` //nolint:revive // (opcode) should stay uninitialized
	// Query ID of the change request.
	QueryID uint64 `tlb:"## 64"`

	// Minimum delay in seconds for future operations.
	MinDelay uint32 `tlb:"## 32"`

	// Address of the admin account.
	Admin *address.Address `tlb:"addr"`

	// Collection of addresses to be granted proposer, executor, canceller and bypasser roles.
	Proposers  common.SnakedCell[common.AddressWrap] `tlb:"^"`
	Executors  common.SnakedCell[common.AddressWrap] `tlb:"^"`
	Cancellers common.SnakedCell[common.AddressWrap] `tlb:"^"`
	Bypassers  common.SnakedCell[common.AddressWrap] `tlb:"^"`

	// Flag to enable/disable the executor role check (if disabled, anyone can execute)
	ExecutorRoleCheckEnabled bool `tlb:"bool"`
	// The timeout required to finalize the currently executing op
	OpFinalizationTimeout uint32 `tlb:"## 32"`
}

// Schedule an operation containing a batch of transactions.
//
// Emits one {Timelock_CallScheduled} event per transaction in the batch.
//
// Requirements:
//
// - the caller must have the 'proposer' or 'admin' role.
// - all payloads must not start with a blocked function selector.
type ScheduleBatch struct {
	_ tlb.Magic `tlb:"#094718f4" json:"-"` //nolint:revive // (opcode) should stay uninitialized
	// Query ID of the change request.
	QueryID uint64 `tlb:"## 64"`

	Calls       common.SnakedCell[Call] `tlb:"^"`     // Array of calls to be scheduled // vec<Timelock_Call>
	Predecessor *tlbe.Uint256           `tlb:"."`     // Predecessor operation ID
	Salt        *tlbe.Uint256           `tlb:"."`     // Salt used to derive the operation ID
	Delay       uint32                  `tlb:"## 32"` // Delay in seconds before the operation can be executed
}

// Cancel an operation.
//
// Requirements:
//
// - the caller must have the 'canceller' or 'admin' role.
type Cancel struct {
	_ tlb.Magic `tlb:"#af3bf1d0" json:"-"` //nolint:revive // (opcode) should stay uninitialized
	// Query ID of the change request.
	QueryID uint64 `tlb:"## 64"`

	// ID of the operation to cancel.
	ID *tlbe.Uint256 `tlb:"."`
}

// Execute an (ready) operation containing a batch of transactions.
//
// Emits one {Timelock_CallExecuted} event per transaction in the batch.
//
// Requirements:
//
// - the caller must have the 'executor' or 'admin' role.
type ExecuteBatch struct {
	_ tlb.Magic `tlb:"#6e9bf263" json:"-"` //nolint:revive // (opcode) should stay uninitialized
	// Query ID of the change request.
	QueryID uint64 `tlb:"## 64"`

	Calls       common.SnakedCell[Call] `tlb:"^"` // Array of calls to be scheduled // vec<Timelock_Call>
	Predecessor *tlbe.Uint256           `tlb:"."` // Predecessor operation ID
	Salt        *tlbe.Uint256           `tlb:"."` // Salt used to derive the operation ID
}

// Changes the minimum timelock duration for future operations.
//
// Emits a {Timelock_MinDelayChange} event.
//
// Requirements:
//
// - the caller must have the 'admin' role.
type UpdateDelay struct {
	_ tlb.Magic `tlb:"#7a57a45c" json:"-"` //nolint:revive // (opcode) should stay uninitialized
	// Query ID of the change request.
	QueryID uint64 `tlb:"## 64"`

	// New minimum delay in seconds for future operations.
	NewDelay uint32 `tlb:"## 32"`
}

// Changes the timeout required to finalize the currently executing op
//
// Replies with {Timelock_OpFinalizationTimeoutChange} message.
//
// Requirements:
//
// - the caller must have the 'admin' role.
type UpdateOpFinalizationTimeout struct {
	_ tlb.Magic `tlb:"#94278d4f" json:"-"` //nolint:revive // (opcode) should stay uninitialized
	// Query ID of the change request.
	QueryID uint64 `tlb:"## 64"`

	// The timeout required to finalize the currently executing op
	NewOpFinalizationTimeout uint32 `tlb:"## 32"`
}

// Blocks a function selector from being used, i.e. schedule
// operations with this function selector will revert.
//
// Note that blocked selectors are only checked when an operation is being
// scheduled, not when it is executed. You may want to check any pending
// operations for whether they contain the blocked selector and cancel them.
//
// Requirements:
//
// - the caller must have the 'admin' role.
type BlockFunctionSelector struct {
	_ tlb.Magic `tlb:"#2637af77" json:"-"` //nolint:revive // (opcode) should stay uninitialized
	// Query ID of the change request.
	QueryID uint64 `tlb:"## 64"`

	// Function selector to block.
	Selector uint32 `tlb:"## 32"`
}

// Unblocks a previously blocked function selector so it can be used again.
//
// Requirements:
//
// - the caller must have the 'admin' role.
type UnblockFunctionSelector struct {
	_ tlb.Magic `tlb:"#26f19f4e" json:"-"` //nolint:revive // (opcode) should stay uninitialized
	// Query ID of the change request.
	QueryID uint64 `tlb:"## 64"`

	// Function selector to unblock.
	Selector uint32 `tlb:"## 32"`
}

// Directly execute a batch of transactions, bypassing any other checks.
//
// Emits one {Timelock_BypasserCallExecuted} event per transaction in the batch.
//
// Requirements:
//
// - the caller must have the 'bypasser' or 'admin' role.
type BypasserExecuteBatch struct {
	_ tlb.Magic `tlb:"#bb0e9f7d" json:"-"` //nolint:revive // (opcode) should stay uninitialized
	// Query ID of the change request.
	QueryID uint64 `tlb:"## 64"`

	// Array of calls to be scheduled
	Calls common.SnakedCell[Call] `tlb:"^"` // vec<Timelock_Call>
}

// Updates the executor role check (enabled/disabled) which guards the execution of operations.
//
// Replies with {Timelock_ExecutorRoleCheckUpdated} message.
//
// Requirements:
//
// - the caller must have the 'admin' role.
type UpdateExecutorRoleCheck struct {
	_ tlb.Magic `tlb:"#34d98baa" json:"-"` //nolint:revive // (opcode) should stay uninitialized
	// Query ID of the change request.
	QueryID uint64 `tlb:"## 64"`

	// Flag to enable/disable the executor role check (if disabled, anyone can execute)
	Enabled bool `tlb:"bool"`
}

// Submit an oracle error report, which marks an operation in error state.
//
// The error report is used for a category of errors which might occur during execution
// of an operation, but can't be caught on-chain (OOG errors, and downstream tx-trace errors).
type SubmitErrorReport struct {
	_ tlb.Magic `tlb:"#f4538b79" json:"-"` //nolint:revive // (opcode) should stay uninitialized
	// Query ID of the change request.
	QueryID uint64 `tlb:"## 64"`

	// The operation which produced the error (used to re-derive the op id).
	OpBatch OperationBatch `tlb:"^"`
	// The hash of the execute transaction.
	OpTxHash *tlbe.Uint256 `tlb:"."`

	// The hash of the transaction which errored (part of the tx trace).
	ErrorTxHash *tlbe.Uint256 `tlb:"."`
	// The error code.
	ErrorCode uint32 `tlb:"## 32"`
}

// --- Messages - outgoing ---

// Emitted when a call is scheduled as part of operation `id`.
type CallScheduled struct {
	_ tlb.Magic `tlb:"#c55fca54" json:"-"` //nolint:revive // (opcode) should stay uninitialized
	// Query ID of the change request.
	QueryID uint64 `tlb:"## 64"`

	ID          *tlbe.Uint256 `tlb:"."`     // ID of the operation that was scheduled.
	Index       uint64        `tlb:"## 64"` // Index of the call in the operation
	Call        Call          `tlb:"^"`     // Call to be executed as part of the operation.
	Predecessor *tlbe.Uint256 `tlb:"."`     // Predecessor operation ID
	Salt        *tlbe.Uint256 `tlb:"."`     // Salt used to derive the operation ID
	Delay       uint32        `tlb:"## 32"` // Delay in seconds before the operation can be executed
}

// Emitted when a call is performed as part of operation `id`.
type CallExecuted struct {
	_ tlb.Magic `tlb:"#49ea5d0e" json:"-"` //nolint:revive // (opcode) should stay uninitialized
	// Query ID of the change request.
	QueryID uint64 `tlb:"## 64"`

	ID     *tlbe.Uint256    `tlb:"."`     // ID of the operation that was executed.
	Index  uint64           `tlb:"## 64"` // Index of the call in the operation
	Target *address.Address `tlb:"addr"`  // Address of the target contract to call.
	Value  tlb.Coins        `tlb:"."`     // Value in TONs to send with the call.
	Data   *cell.Cell       `tlb:"^"`     // Data to send with the call - message body.
}

// Emitted when a call is performed via bypasser.
type BypasserCallExecuted struct {
	_ tlb.Magic `tlb:"#9c7f3010" json:"-"` //nolint:revive // (opcode) should stay uninitialized
	// Query ID of the change request.
	QueryID uint64 `tlb:"## 64"`

	Index  uint64           `tlb:"## 64"` // Index of the call in the operation
	Target *address.Address `tlb:"addr"`  // Address of the target contract to call.
	Value  tlb.Coins        `tlb:"."`     // Value in TONs to send with the call.
	Data   *cell.Cell       `tlb:"^"`     // Data to send with the call - message body.
}

// Emitted when operation `id` is cancelled.
type Cancelled struct {
	_ tlb.Magic `tlb:"#ddfcddb2" json:"-"` //nolint:revive // (opcode) should stay uninitialized
	// Query ID of the change request.
	QueryID uint64 `tlb:"## 64"`

	ID *tlbe.Uint256 `tlb:"."` // ID of the operation that was cancelled.
}

// Emitted when the minimum delay for future operations is modified.
type MinDelayChange struct {
	_ tlb.Magic `tlb:"#904b14e0" json:"-"` //nolint:revive // (opcode) should stay uninitialized
	// Query ID of the change request.
	QueryID uint64 `tlb:"## 64"`

	OldDuration uint32 `tlb:"## 32"` // Duration of the old minimum delay in seconds.
	NewDuration uint32 `tlb:"## 32"` // Duration of the new minimum delay in seconds.
}

// Replied to sender when the op finalization timeout is modified.
type OpFinalizationTimeoutChange struct {
	_ tlb.Magic `tlb:"#1f102718" json:"-"` //nolint:revive // (opcode) should stay uninitialized
	// Query ID of the change request.
	QueryID uint64 `tlb:"## 64"`

	OldDuration uint32 `tlb:"## 32"` // Duration of the old timeout in seconds.
	NewDuration uint32 `tlb:"## 32"` // Duration of the new timeout in seconds.
}

// Emitted when a function selector is blocked.
type FunctionSelectorBlocked struct {
	_ tlb.Magic `tlb:"#9c4d6d94" json:"-"` //nolint:revive // (opcode) should stay uninitialized
	// Query ID of the change request.
	QueryID uint64 `tlb:"## 64"`

	// Function selector that was blocked.
	Selector uint32 `tlb:"## 32"`
}

// Emitted when a function selector is unblocked.
type FunctionSelectorUnblocked struct {
	_ tlb.Magic `tlb:"#f410a31b" json:"-"` //nolint:revive // (opcode) should stay uninitialized
	// Query ID of the change request.
	QueryID uint64 `tlb:"## 64"`

	// Function selector that was unblocked.
	Selector uint32 `tlb:"## 32"`
}

// Sent back to sender after the executor role check is updated.
type ExecutorRoleCheckUpdated struct {
	_ tlb.Magic `tlb:"#c6d451e2" json:"-"` //nolint:revive // (opcode) should stay uninitialized
	// Query ID of the change request.
	QueryID uint64 `tlb:"## 64"`

	// Flag to enable/disable the executor role check (if disabled, anyone can execute)
	Enabled bool `tlb:"bool"`
}

// Replied to sender after a batch is scheduled.
type BatchScheduled struct {
	_ tlb.Magic `tlb:"#df65b59e" json:"-"` //nolint:revive // (opcode) should stay uninitialized
	// Query ID of the change request.
	QueryID uint64 `tlb:"## 64"`

	// ID of the batch that was scheduled.
	ID *tlbe.Uint256 `tlb:"."`
	// Delay in seconds before the operation can be executed
	Delay uint32 `tlb:"## 32"`
}

// Replied to sender after a batch is executed.
type BatchExecuted struct {
	_ tlb.Magic `tlb:"#a941ea1a" json:"-"` //nolint:revive // (opcode) should stay uninitialized
	// Query ID of the change request.
	QueryID uint64 `tlb:"## 64"`

	// ID of the batch that was executed.
	ID *tlbe.Uint256 `tlb:"."`
}

// Replied to sender after a batch is executed via the bypasser escape hatch.
type BypasserBatchExecuted struct {
	_ tlb.Magic `tlb:"#539b4214" json:"-"` //nolint:revive // (opcode) should stay uninitialized
	// Query ID of the change request.
	QueryID uint64 `tlb:"## 64"`
}

// Replied to sender when an error report is successfully submitted.
type ErrorReportSubmitted struct {
	_ tlb.Magic `tlb:"#dbd4c8ee" json:"-"` //nolint:revive // (opcode) should stay uninitialized
	// Query ID of the change request.
	QueryID uint64 `tlb:"## 64"`

	// The id (hash) of the operation which produced the Timelock_Error.
	ID *tlbe.Uint256 `tlb:"."`
	// The hash of the operation execute transaction.
	OpTxHash *tlbe.Uint256 `tlb:"."`

	// The hash of the transaction which errored.
	ErrorTxHash *tlbe.Uint256 `tlb:"."`
	// The error code.
	ErrorCode uint32 `tlb:"## 32"`
}

// Emitted when a bounced message is handled.
type BounceHandled struct {
	_ tlb.Magic `tlb:"#3ed17038" json:"-"` //nolint:revive // (opcode) should stay uninitialized

	// The sender of the bounced message.
	Sender *address.Address `tlb:"addr"`
	// The opcode of the bounced message, if present.
	Opcode *uint32 `tlb:"maybe ## 32"`
	// The id of the currently pending operation (Timelock_OperationBatch hash)
	OpPendingID *tlbe.Uint256 `tlb:"."`
	// Whether the bounced message matched the pending op (one of the calls).
	MatchesPendingOp bool `tlb:"bool"`
}

var TLBs = tvm.MustNewTLBMap([]any{
	Init{},
	ScheduleBatch{},
	Cancel{},
	ExecuteBatch{},
	UpdateDelay{},
	UpdateOpFinalizationTimeout{},
	BlockFunctionSelector{},
	UnblockFunctionSelector{},
	BypasserExecuteBatch{},
	UpdateExecutorRoleCheck{},
	SubmitErrorReport{},
	BatchScheduled{},
	CallScheduled{},
	BatchExecuted{},
	CallExecuted{},
	BypasserBatchExecuted{},
	BypasserCallExecuted{},
	Cancelled{},
	MinDelayChange{},
	OpFinalizationTimeoutChange{},
	FunctionSelectorBlocked{},
	FunctionSelectorUnblocked{},
	ExecutorRoleCheckUpdated{},
	ErrorReportSubmitted{},
	BounceHandled{},
}).MustWithStorageType(Data{})

// --- Data (storage & structures) ---

// RBACTimelock contract storage, auto-serialized to/from cell.
type Data struct {
	// ID allows multiple independent instances, since contract address depends on initial state.
	ID uint32 `tlb:"## 32"`

	// Address allowed to initialize this timelock, bound at deployment (stateInit).
	Initializer *address.Address `tlb:"addr required"`

	// Minimum delay for operations in seconds
	MinDelay uint32 `tlb:"## 32"`
	// Map of operation id to timestamp
	Timestamps *tlbe.Dict[tlbe.Uint256, uint64] `tlb:"."`

	// Number of fn selectors blocked by the contract.
	BlockedFnSelectorsLen uint32 `tlb:"## 32"`

	// Map of blocked function selectors.
	BlockedFnSelectors *tlbe.Dict[uint32, bool] `tlb:"."`

	// Flag to enable/disable the executor role check (if disabled, anyone can execute)
	ExecutorRoleCheckEnabled bool `tlb:"bool"`
	// Information about the currently pending operation.
	OpPendingInfo OpPendingInfo `tlb:"."`

	// AccessControl trait data
	RBAC rbac.Data `tlb:"^"`
}

// Represents a single call
type Call struct {
	// Address of the target contract to call.
	Target *address.Address `tlb:"addr"`
	// Value in TONs to send with the call.
	Value tlb.Coins `tlb:"."`
	// Data to send with the call - message body.
	Data *cell.Cell `tlb:"^"`
}

// Batch of transactions represented as a operation, which can be scheduled and executed.
type OperationBatch struct {
	// Array of calls to be scheduled
	Calls common.SnakedCell[Call] `tlb:"^"` // vec<Timelock_Call>
	// Predecessor operation ID
	Predecessor *tlbe.Uint256 `tlb:"."`
	// Salt used to derive the operation ID
	Salt *tlbe.Uint256 `tlb:"."`
}

// Information about the currently pending operation.
//
// @dev TON-specific additional data required to support reliable execution in the async environment.
type OpPendingInfo struct {
	// The time at which the scheduled ops becomes valid to execute [executionTime(opCount -
	// At this time the previous executed operation is considered optimistically final and successful,
	// meaning no bounce was received and we can continue executing.
	ValidAfter uint64 `tlb:"## 64"`
	// The timeout required to finalize the currently executing op
	OpFinalizationTimeout uint32 `tlb:"## 32"`
	// The id of the currently pending operation (OperationBatch hash)
	OpPendingID *tlbe.Uint256 `tlb:"."`
	// The logical time of the transaction that executed the pending operation.
	// Zero when read from a contract deployed before this field was introduced.
	OpPendingExecutionLt uint64 `tlb:"## 64"`
}

// --- Constants ---

func mustHexToBigInt(hexStr string) *big.Int {
	// Remove "0x" prefix if present
	if strings.HasPrefix(hexStr, "0x") || strings.HasPrefix(hexStr, "0X") {
		hexStr = hexStr[2:]
	}

	value, success := new(big.Int).SetString(hexStr, 16)
	if !success {
		panic("invalid hex string")
	}
	return value
}

// crc32 hash of the event name
type Topic = uint32

// role identifier (keccak256 hash of the role name)
type Role = *big.Int

var (
	// TODO[TOOLING-MCMS]: [NONEVM-6578] compute with Go implementation of keccak256
	// Notice: role constants are kept as original Ethereum implementation (keccak256)
	RoleAdmin     = mustHexToBigInt("0xa49807205ce4d355092ef5a8a18f56e8913cf4a201fbe287825b095693c21775") // keccak256('ADMIN_ROLE')
	RoleProposer  = mustHexToBigInt("0xb09aa5aeb3702cfd50b6b62bc4532604938f21248a27a1d5ca736082b6819cc1") // keccak256('PROPOSER_ROLE')
	RoleCanceller = mustHexToBigInt("0xfd643c72710c63c0180259aba6b2d05451e3591a24e58b62239378085726f783") // keccak256('CANCELLER_ROLE')
	RoleExecutor  = mustHexToBigInt("0xd8aa0f3194971a2a116679f7c2090f6939c8d4e01a2a8d7e41d55e5351469e63") // keccak256('EXECUTOR_ROLE')
	RoleBypasser  = mustHexToBigInt("0xa1b2b8005de234c4b8ce8cd0be058239056e0d54f6097825b5117101469d5a8d") // keccak256('BYPASSER_ROLE')
	// @dev: new role, can report errors for executed operations
	RoleOracle = mustHexToBigInt("0x68e79a7bf1e0bc45d0a330c573bc367f9cf464fd326078812f301165fbda4ef1") // keccak256('ORACLE_ROLE')

	TopicBypasserCallExecuted Topic = hash.CRC32("Timelock_BypasserCallExecuted")
	TopicCallScheduled        Topic = hash.CRC32("Timelock_CallScheduled")
	TopicCallExecuted         Topic = hash.CRC32("Timelock_CallExecuted")
)

const (
	// Timestamp value used to mark an operation as done
	DoneTimestamp = 1
	// Timestamp value used to mark an operation as error
	ErrorTimestamp = 2
)

// Minimum value required for the schedule call (fails with Error.InsufficientValue)
var ScheduleCallMinValue = tlb.MustFromTON("0.012")

//go:generate go run golang.org/x/tools/cmd/stringer@v0.50.0 -type=ExitCode
type ExitCode tvm.ExitCode

var ExitCodeCodec tvm.ExitCodeCodecInt[ExitCode] = ExitCode(tvm.ExitCode(-1))

func (ExitCode) NewFrom(ec tvm.ExitCode) (ExitCode, error) {
	const (
		ecMin = int32(ErrorSelectorIsBlocked)
		ecMax = int32(ErrorBatchTooLarge)
	)
	return tvm.NewExitCodeInRange(ExitCode(ec), ecMin, ecMax)
}

const (
	// Thrown when trying to schedule an operation which contains a blocked function selector.
	ErrorSelectorIsBlocked ExitCode = iota + 60600 // Facility ID * 100
	// Thrown when trying to execute an operation which is not ready yet.
	ErrorOperationNotReady
	// Thrown when an operation is missing a required dependency (predecessor not done).
	ErrorOperationMissingDependency
	// Thrown when trying to cancel a non-pending operation.
	ErrorOperationCannotBeCancelled
	// Thrown when trying to schedule an already scheduled operation.
	ErrorOperationAlreadyScheduled
	// Thrown when the provided delay is less than the minimum delay.
	ErrorInsufficientDelay
	// Thrown when trying to execute a pending operation while another pending operation is not yet final
	ErrorPendingOperationNotFinal
	// Thrown when the provided op.value is insufficient (min required value not met).
	ErrorInsufficientValue
	// Thrown when trying to submit an error report for an operation that is not done.
	ErrorOperationNotDone
	// Thrown when trying to initialize the contract more than once.
	ErrorContractAlreadyInitialized
	// Thrown when trying to call a function on an uninitialized contract.
	ErrorContractNotInitialized
	// Value attached to incoming message is not enough to pay for handler execution
	InsufficientFee
	// Thrown when the caller is not the configured initializer.
	ErrorUnauthorizedInitializer
	// Thrown when trying to report an error for an operation that is not the current pending operation.
	ErrorOperationNotPending
	// Thrown when a batch contains more calls than fit in a single transaction's action phase.
	ErrorBatchTooLarge
)
