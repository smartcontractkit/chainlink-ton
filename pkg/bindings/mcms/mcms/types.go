package mcms

import (
	"crypto/sha256"
	"math/big"

	"github.com/xssnick/tonutils-go/address"
	"github.com/xssnick/tonutils-go/tlb"
	"github.com/xssnick/tonutils-go/tvm/cell"

	// TODO: these should be outside pkg/ccip/
	"github.com/smartcontractkit/chainlink-ton/cciplib/ccip/bindings/common"
	"github.com/smartcontractkit/chainlink-ton/cciplib/ccip/bindings/ownable2step"
	"github.com/smartcontractkit/chainlink-ton/cciplib/ton/tlbe"
	"github.com/smartcontractkit/chainlink-ton/cciplib/ton/tvm"
)

// --- Messages - incoming ---

// Sets a new expiring root.
//
// @param root is the new expiring root.
// @param validUntil is the time by which root is valid
// @param metadata is the authenticated metadata about the root, which is stored as one of
// the leaves.
// @param metadataProof is the MerkleProof of inclusion of the metadata in the Merkle tree.
// @param signatures the ECDSA signatures on (root, validUntil).
//
// @dev the message (root, validUntil) should be signed by a sufficient set of signers.
// This signature authenticates also the metadata.
//
// @dev this method can be executed by anyone who has the root and valid signatures.
// as we validate the correctness of signatures, this imposes no risk.
type SetRoot struct {
	_ tlb.Magic `tlb:"#e7fabde3" json:"-"` //nolint:revive // (opcode) should stay uninitialized

	// Query ID of the change request.
	QueryID uint64 `tlb:"## 64"`

	Root       *tlbe.Uint256 `tlb:"."`     // The new expiring root.
	ValidUntil uint64        `tlb:"## 64"` // The time by which the root is valid.

	Metadata      RootMetadata                 `tlb:"."` // The metadata about the root, which is stored as one of the leaves.
	MetadataProof common.SnakedCell[Proof]     `tlb:"^"` // The MerkleProof of inclusion of the metadata in the Merkle tree.
	Signatures    common.SnakedCell[Signature] `tlb:"^"` // The ECDSA signatures on (root, validUntil).
}

// Execute the received op after verifying the proof of its inclusion in the
// current Merkle tree. The op should be the next op according to the order
// enforced by the merkle tree whose root is stored in data.expiringRootAndOpCount, i.e., the
// nonce of the op should be equal to data.expiringRootAndOpCount.opCount.
//
// @param op is Op to be executed
// @param proof is the MerkleProof for the op's inclusion in the MerkleTree which its
// root is the data.expiringRootAndOpCount.root.
//
// @dev ANYONE can call this function! That's intentional. Callers can only execute verified,
// ordered ops in the Merkle tree.
//
// @dev the gas limit of the call can be freely determined by the caller of this function.
// We expect callees to revert if they run out of gas.
type Execute struct {
	_ tlb.Magic `tlb:"#9b9ce96a" json:"-"` //nolint:revive // (opcode) should stay uninitialized
	// Query ID of the change request.
	QueryID uint64 `tlb:"## 64"`

	Op    Op                       `tlb:"^"` // The op to be executed. // Cell<Op>
	Proof common.SnakedCell[Proof] `tlb:"^"` // The MerkleProof for the op's inclusion in the MerkleTree
}

// Sets a new data.config. If clearRoot is true, then it also invalidates
// data.expiringRootAndOpCount.root.
//
// @param signerAddresses holds the EVM addresses of the active signers. The addresses must be in
// ascending order.
// @param signerGroups maps each signer to its group
// @param groupQuorums holds the required number of valid signatures in each group.
// A group i is called successful group if at least groupQuorum[i] distinct signers provide a
// valid signature.
// @param groupParents holds each group's parent. The groups must be arranged in a tree s.t.
// group 0 is the root of the tree and the i-th group's parent has index j less than i.
// Iff setRoot is called with a set of signatures that causes the root group to be successful,
// setRoot allows a root to be set.
// @param clearRoot, if set to true, invalidates the current root. This option is needed to
// invalidate the current root, so to prevent further ops from being executed. This
// might be used when the current root was signed under a loser group configuration or when
// some previous signers aren't trusted any more.
type SetConfig struct {
	_ tlb.Magic `tlb:"#89277f4b" json:"-"` //nolint:revive // (opcode) should stay uninitialized
	// Query ID of the change request.
	QueryID uint64 `tlb:"## 64"`

	SignerAddresses common.SnakedCell[SignerAddress] `tlb:"^"`
	SignerGroups    common.SnakedCell[SignerGroup]   `tlb:"^"`
	GroupQuorums    *tlbe.Dict[uint8, uint8]         `tlb:"."` // indexed, iterable backwards
	GroupParents    *tlbe.Dict[uint8, uint8]         `tlb:"."` // indexed, iterable backwards
	ClearRoot       bool                             `tlb:"bool"`
}

// Starts a new staged config update. Any previously staged config is discarded.
type BeginConfigStaging struct {
	_ tlb.Magic `tlb:"#eaaf141c" json:"-"` //nolint:revive // (opcode) should stay uninitialized
	// Query ID of the change request.
	QueryID uint64 `tlb:"## 64"`

	GroupQuorums *tlbe.Dict[uint8, uint8] `tlb:"."` // indexed, iterable backwards
	GroupParents *tlbe.Dict[uint8, uint8] `tlb:"."` // indexed, iterable backwards
}

// Appends a chunk of signers to the staged config.
type StageConfig struct {
	_ tlb.Magic `tlb:"#2847bdb3" json:"-"` //nolint:revive // (opcode) should stay uninitialized
	// Query ID of the change request.
	QueryID uint64 `tlb:"## 64"`

	ExpectedNumSigners uint16                           `tlb:"## 16"`
	SignerAddresses    common.SnakedCell[SignerAddress] `tlb:"^"`
	SignerGroups       common.SnakedCell[SignerGroup]   `tlb:"^"`
}

// Atomically activates the staged config.
type CommitConfig struct {
	_ tlb.Magic `tlb:"#7a475aac" json:"-"` //nolint:revive // (opcode) should stay uninitialized
	// Query ID of the change request.
	QueryID uint64 `tlb:"## 64"`

	ExpectedNumSigners uint16 `tlb:"## 16"`
	ClearRoot          bool   `tlb:"bool"`
}

// Discards the staged config without changing the active config.
type AbortConfig struct {
	_ tlb.Magic `tlb:"#c95d42b1" json:"-"` //nolint:revive // (opcode) should stay uninitialized
	// Query ID of the change request.
	QueryID uint64 `tlb:"## 64"`
}

// Changes the timeout required to finalize the currently executing op
//
// Replies with {MCMS_OpFinalizationTimeoutChange} message.
//
// Requirements:
//
// - the caller must be the owner
type UpdateOpFinalizationTimeout struct {
	_ tlb.Magic `tlb:"#9dcbbab1" json:"-"` //nolint:revive // (opcode) should stay uninitialized
	// Query ID of the change request.
	QueryID uint64 `tlb:"## 64"`

	// The timeout required to finalize the currently executing op
	NewOpFinalizationTimeout uint32 `tlb:"## 32"`
}

// Submit an oracle error report, which marks the current root as invalid.
//
// The error report is used for a category of errors which might occur during execution
// of an operation, but can't be caught on-chain (OOG errors, and downstream tx-trace errors).
//
// @dev The error oracle can only report errors for the current non-expired root, to avoid reporting
// stale errors for operations that are no longer valid.
type SubmitErrorReport struct {
	_ tlb.Magic `tlb:"#4b3af0b5" json:"-"` //nolint:revive // (opcode) should stay uninitialized
	// Query ID of the change request.
	QueryID uint64 `tlb:"## 64"`

	Op       Op                       `tlb:"^"` // The operation which produced the error.
	Proof    common.SnakedCell[Proof] `tlb:"^"` // The MerkleProof for the op's inclusion in the MerkleTree
	OpTxHash *tlbe.Uint256            `tlb:"."` // The hash of the execute transaction.

	ErrorTxHash *tlbe.Uint256 `tlb:"."`     // The hash of the transaction which errored (part of the tx trace).
	ErrorCode   uint32        `tlb:"## 32"` // The error code.
}

// Message sent by the owner to transfer the oracle role.
type TransferOracleRole struct {
	_ tlb.Magic `tlb:"#f275742f" json:"-"` //nolint:revive // (opcode) should stay uninitialized
	// Query ID of the change request.
	QueryID uint64 `tlb:"## 64"`

	NewOracle *address.Address `tlb:"addr"` // The address of the new oracle.
}

// Delete expired roots from storage map to reduce rent
//
// Replies with {MCMS_ExpiredRootsCleaned} message.
//
// Requirements:
//
// - the caller must be the owner
type CleanExpiredRoots struct {
	_ tlb.Magic `tlb:"#a903c276" json:"-"` //nolint:revive // (opcode) should stay uninitialized
	// Query ID of the change request.
	QueryID uint64 `tlb:"## 64"`

	/// The roots to clean up - RootDescriptor{root, validUntil}
	Roots common.SnakedCell[RootDescriptor] `tlb:"^"`
}

// --- Messages - outgoing ---

// Sent back to sender when a new root is set.
type NewRoot struct {
	_ tlb.Magic `tlb:"#a6533a3d" json:"-"` //nolint:revive // (opcode) should stay uninitialized

	// Query ID of the change request.
	QueryID uint64 `tlb:"## 64"`

	Root       *tlbe.Uint256 `tlb:"."`     // The new expiring root.
	ValidUntil uint64        `tlb:"## 64"` // The time by which the root is valid.
	Metadata   RootMetadata  `tlb:"."`     // The metadata about the root, which is stored as one of the leaves.
}

// Sent back to sender when a new config is set.
type ConfigSet struct {
	_ tlb.Magic `tlb:"#d80be574" json:"-"` //nolint:revive // (opcode) should stay uninitialized

	// Query ID of the change request.
	QueryID uint64 `tlb:"## 64"`

	Config        Config `tlb:"."`    // The new config.
	IsRootCleared bool   `tlb:"bool"` // Whether the root was cleared.
}

// Sent back to sender after each staging message.
type ConfigStaged struct {
	_ tlb.Magic `tlb:"#3de839fe" json:"-"` //nolint:revive // (opcode) should stay uninitialized
	// Query ID of the change request.
	QueryID uint64 `tlb:"## 64"`

	NumSigners uint16 `tlb:"## 16"`
}

// Sent back to sender when a staged config is discarded.
type ConfigStagingAborted struct {
	_ tlb.Magic `tlb:"#381bbdc2" json:"-"` //nolint:revive // (opcode) should stay uninitialized
	// Query ID of the change request.
	QueryID uint64 `tlb:"## 64"`
}

// Replied to sender when the op finalization timeout is modified.
type OpFinalizationTimeoutChange struct {
	_ tlb.Magic `tlb:"#16fc10e6" json:"-"` //nolint:revive // (opcode) should stay uninitialized
	// Query ID of the change request.
	QueryID uint64 `tlb:"## 64"`

	OldDuration uint32 `tlb:"## 32"` // Duration of the old timeout in seconds.
	NewDuration uint32 `tlb:"## 32"` // Duration of the new timeout in seconds.
}

// Sent back to sender when an op gets successfully executed.
type OpExecuted struct {
	_ tlb.Magic `tlb:"#7cf37cbf" json:"-"` //nolint:revive // (opcode) should stay uninitialized

	// Query ID of the change request.
	QueryID uint64 `tlb:"## 64"`

	Nonce uint64           `tlb:"## 40"` // The nonce of the operation.
	To    *address.Address `tlb:"addr"`  // The address to which the operation is directed.
	Data  *cell.Cell       `tlb:"^"`     // The data to be sent with the operation. // body
	Value tlb.Coins        `tlb:"^"`     // The value to be sent with the operation. // coins
}

// Sent back to sender when an error report is successfully submitted.
type ErrorReportSubmitted struct {
	_ tlb.Magic `tlb:"#bbc4deb4" json:"-"` //nolint:revive // (opcode) should stay uninitialized

	// Query ID of the change request.
	QueryID uint64 `tlb:"## 64"`

	OpLeafHash *tlbe.Uint256 `tlb:"."` // The (merkle leaf) hash of the operation which produced the error.
	OpTxHash   *tlbe.Uint256 `tlb:"."` // The hash of the operation execute transaction.

	ErrorTxHash *tlbe.Uint256 `tlb:"."`     // The hash of the transaction which errored.
	ErrorCode   uint32        `tlb:"## 32"` // The error code.

	Root             *cell.Cell `tlb:"^"`    // The current root which was invalidated. // Cell<uint256>
	MatchesPendingOp bool       `tlb:"bool"` // Whether the operation that was pending was the one for which the error was reported.
}

// Sent back to sender when the oracle role is transferred.
type OracleRoleTransferred struct {
	_ tlb.Magic `tlb:"#ff4176a3" json:"-"` //nolint:revive // (opcode) should stay uninitialized

	// Query ID of the change request.
	QueryID uint64 `tlb:"## 64"`

	OldOracle *address.Address `tlb:"addr"` // The address of the old oracle.
	NewOracle *address.Address `tlb:"addr"` // The address of the new oracle.
}

// Sent back to sender once roots are cleaned from storage
type ExpiredRootsCleaned struct {
	_ tlb.Magic `tlb:"#a86846d5" json:"-"` //nolint:revive // (opcode) should stay uninitialized
	// Query ID of the change request.
	QueryID uint64 `tlb:"## 64"`

	Roots       common.SnakedCell[Root]       `tlb:"^"` // The cleaned up roots
	ValidUntils common.SnakedCell[ValidUntil] `tlb:"^"` // The validUntil times for respective roots
}

// Emitted when a bounced message is handled.
type BounceHandled struct {
	_ tlb.Magic `tlb:"#e695431e" json:"-"` //nolint:revive // (opcode) should stay uninitialized

	// The sender of the bounced message.
	Sender *address.Address `tlb:"addr"`
	// The opcode of the bounced message, if present.
	Opcode *uint32 `tlb:"maybe ## 32"`
	// The current root
	Root *tlbe.Uint256 `tlb:"."`
	// The current root op count (nonce).
	Nonce uint64 `tlb:"## 40"`
	// Whether the bounced message matched the pending op.
	MatchesPendingOp bool `tlb:"bool"`
	// Whether the bounce caused the root to be overridden.
	RootExpired bool `tlb:"bool"`
}

var TLBs = tvm.MustNewTLBMap([]any{
	SetRoot{},
	Execute{},
	SetConfig{},
	BeginConfigStaging{},
	StageConfig{},
	CommitConfig{},
	AbortConfig{},
	UpdateOpFinalizationTimeout{},
	SubmitErrorReport{},
	TransferOracleRole{},
	CleanExpiredRoots{},
	NewRoot{},
	ConfigSet{},
	ConfigStaged{},
	ConfigStagingAborted{},
	OpFinalizationTimeoutChange{},
	OpExecuted{},
	ErrorReportSubmitted{},
	OracleRoleTransferred{},
	ExpiredRootsCleaned{},
	BounceHandled{},
}).MustWithStorageType(Data{})

// --- Data (storage & structures) ---

// MCMS contract storage, auto-serialized to/from cell.
type Data struct {
	// ID allows multiple independent instances, since contract address depends on initial state.
	ID uint32 `tlb:"## 32"`

	// Ownable trait data
	Ownable ownable2step.Storage `tlb:"."`

	// Address of the error oracle account, which can submit error reports.
	Oracle *address.Address `tlb:"addr"`

	// Signers is used to easily validate the existence of the signer by its public key. We still
	// have signers stored in config in order to easily deactivate them when a new config is set.
	Signers *tlbe.Dict[tlbe.Uint160, Signer] `tlb:"."` // exists if the public key is a signer

	// The current configuration and any staged config (split out as cell to avoid size limits)
	Config ConfigState `tlb:"^"`

	// Remember signedHashes that this contract has seen. Each signedHash can only be set once.
	SeenSignedHashes *tlbe.Dict[tlbe.Uint256, bool] `tlb:"."`

	// The current RootMetadata and ExpiringRootAndOpCount wrapped in a cell bc size limits.
	RootInfo RootInfo `tlb:"^"`
}

// Length of serialized signer structure in bytes.
const LenSignerBytes = (160 + 8 + 8) / 8

// Signer information
type Signer struct {
	// The EVM address of the signer.
	Address *tlbe.Uint160 `tlb:"."`
	// The index of the signer in data.config.signers
	Index uint8 `tlb:"## 8"` // 0 <= index < MAX_NUM_SIGNERS
	// 0 <= group < NUM_GROUPS. Each signer can only be in one group.
	Group uint8 `tlb:"## 8"`
}

// Signing groups are arranged in a tree. Each group is an interior node and has its own quorum.
// Signers are the leaves of the tree. A signer/leaf node is successful iff it furnishes a valid
// signature. A group/interior node is successful iff a quorum of its children are successful.
// setRoot succeeds only if the root group is successful.
// Here is an example:
//
//		                  ┌──────┐
//		               ┌─►│2-of-3│◄───────┐
//		               │  └──────┘        │
//		               │        ▲         │
//		               │        │         │
//		            ┌──┴───┐ ┌──┴───┐ ┌───┴────┐
//		        ┌──►│1-of-2│ │2-of-2│ │signer A│
//		        │   └──────┘ └──────┘ └────────┘
//		        │       ▲      ▲  ▲
//		        │       │      │  │     ┌──────┐
//		        │       │      │  └─────┤1-of-2│◄─┐
//		        │       │      │        └──────┘  │
//		┌───────┴┐ ┌────┴───┐ ┌┴───────┐ ▲        │
//		│signer B│ │signer C│ │signer D│ │        │
//		└────────┘ └────────┘ └────────┘ │        │
//		                                 │        │
//		                          ┌──────┴─┐ ┌────┴───┐
//		                          │signer E│ │signer F│
//		                          └────────┘ └────────┘
//
//	  - If signers [A, B] sign, they can set a root.
//	  - If signers [B, D, E] sign, they can set a root.
//	  - If signers [B, D, E, F] sign, they can set a root. (Either E's or F's signature was
//	    superfluous.)
//	  - If signers [B, C, D] sign, they cannot set a root, because the 2-of-2 group on the second
//	    level isn't successful and therefore the root group isn't successful either.
//
// To map this tree to a Config, we:
//   - create an entry in signers for each signer (sorted by address in ascending order)
//   - assign the root group to index 0 and have it be its own parent
//   - assign an index to each non-root group, such that each group's parent has a lower index
//     than the group itself
//
// For example, we could transform the above tree structure into:
// groupQuorums = [2, 1, 2, 1] + [0, 0, ...] (rightpad with 0s to NUM_GROUPS)
// groupParents = [0, 0, 0, 2] + [0, 0, ...] (rightpad with 0s to NUM_GROUPS)
// and assuming that address(A) < address(C) < address(E) < address(F) < address(D) < address(B)
// signers = [
//
//	  {addr: address(A), index: 0, group: 0}, {addr: address(C), index: 1, group: 1},
//	  {addr: address(E), index: 2, group: 3}, {addr: address(F), index: 3, group: 3},
//	  {addr: address(D), index: 4, group: 2}, {addr: address(B), index: 5, group: 1},
//	]
//
// Active config plus the optional config being staged for an atomic commit.
type ConfigState struct {
	Config       Config        `tlb:"^"`
	StagedConfig *StagedConfig `tlb:"maybe ^"`
}

type Config struct {
	Signers *tlbe.Dict[uint8, Signer] `tlb:"."` // indexed
	// groupQuorums[i] stores the quorum for the i-th signer group. Any group with
	// groupQuorums[i] = 0 is considered disabled. The i-th group is successful if
	// it is enabled and at least groupQuorums[i] of its children are successful.
	GroupQuorums *tlbe.Dict[uint8, uint8] `tlb:"."` // indexed, iterable backwards
	// groupParents[i] stores the parent group of the i-th signer group. We ensure that the
	// groups form a tree structure (where the root/0-th signer group points to itself as
	// parent) by enforcing
	// - (i != 0) implies (groupParents[i] < i)
	// - groupParents[0] == 0
	GroupParents *tlbe.Dict[uint8, uint8] `tlb:"."` // indexed, iterable backwards
}

// Config assembled across multiple transactions before being activated atomically.
type StagedConfig struct {
	Config              Config                           `tlb:"^"`
	Signers             *tlbe.Dict[tlbe.Uint160, Signer] `tlb:"."`
	NumSigners          uint16                           `tlb:"## 16"`
	QueryID             uint64                           `tlb:"## 64"`
	LastAddress         *tlbe.Uint160                    `tlb:"."`
	GroupChildrenCounts *tlbe.Dict[uint8, uint8]         `tlb:"."`
}

// Information about the current root, extracted into a separate struct (wrapped in a cell).
type RootInfo struct {
	// The current expiring root and the number of ops in it.
	ExpiringRootAndOpCount ExpiringRootAndOpCount `tlb:"."`
	// The current metadata about the root.
	RootMetadata RootMetadata `tlb:"."`
}

// MerkleRoots are a bit tricky since they reveal almost no information about the contents of
// the tree they authenticate. To mitigate this, we enforce that this contract can only execute
// ops from a single root at any given point in time. We further associate an expiry
// with each root to ensure that messages are executed in a timely manner. setRoot and various
// execute calls are expected to happen in quick succession. We put the expiring root and
// opCount in same struct in order to reduce gas costs of reading and writing.
type ExpiringRootAndOpCount struct {
	/// The expiring root.
	Root *tlbe.Uint256 `tlb:"."`
	/// We prefer using block.timestamp instead of block.number, as a single
	/// root may target many chains. We assume that block.timestamp can
	/// be manipulated by block producers but only within relatively tight
	/// bounds (a few minutes at most).
	ValidUntil uint64 `tlb:"## 64"`
	/// each ManyChainMultiSig instance has it own independent opCount.
	OpCount uint64 `tlb:"## 40"`
	/// Information about the currently pending operation.
	OpPendingInfo OpPendingInfo `tlb:"^"`
}

// Information about the currently pending operation.
//
// @dev TON-specific additional data required to support reliable execution in the async environment.
type OpPendingInfo struct {
	// The time at which the root becomes valid [executionTime(opCount - 1) + opFinalizationTimeout].
	// At this time the previous executed operation is considered optimistically final and successful,
	// meaning no bounce was received and we can continue executing.
	ValidAfter uint64 `tlb:"## 64"`
	// The timeout required to finalize the currently executing op
	OpFinalizationTimeout uint32 `tlb:"## 32"`
	// The address that the (pending) operation was sent to (and could bounce from).
	OpPendingReceiver *address.Address `tlb:"addr"`
	// The transaction logical time at which the pending op was executed.
	// Used to reject late bounces from previous ops even when their bodies match.
	// Zero when read from a contract that still returns opPendingBodyTruncated here.
	OpPendingExecutionLt uint64 `tlb:"## 64"`
}

// Each root also authenticates metadata about itself (stored as one of the leaves)
// which must be revealed when the root is set.
//
// @dev We need to be careful that abi.encode(MANY_CHAIN_MULTI_SIG_DOMAIN_SEPARATOR_METADATA, RootMetadata)
// is greater than 64 bytes to prevent collisions with internal nodes in the Merkle tree. See
// openzeppelin-contracts/contracts/utils/cryptography/MerkleProof.sol:15 for details.
type RootMetadata struct {
	// chainId and multiSig uniquely identify a ManyChainMultiSig contract instance that the
	// root is destined for.
	// int256 since it is unclear if we can represent chainId as uint64 (and TON introduces negative chain IDs).
	// There is a proposal (https://ethereum-magicians.org/t/eip-2294-explicit-bound-to-chain-id/11090) to
	// bound chainid to 64 bits, but it is still unresolved.
	ChainID  *big.Int         `tlb:"## 256"`
	MultiSig *address.Address `tlb:"addr"`
	// opCount before adding this root
	PreOpCount uint64 `tlb:"## 40"`
	// opCount after executing all ops in this root
	PostOpCount uint64 `tlb:"## 40"`
	// override whatever root was already stored in this contract even if some of its
	// ops weren't executed.
	// Important: it is strongly recommended that offchain code set this to false by default.
	// Be careful setting this to true as it may break assumptions about what transactions from
	// the previous root have already been executed.
	OverridePreviousRoot bool `tlb:"bool"`
}

// An ECDSA secp256k1 signature.
type Signature struct {
	V uint8    `tlb:"## 8"`
	R *big.Int `tlb:"## 256"`
	S *big.Int `tlb:"## 256"`
}

// An op to be executed by the ManyChainMultiSig contract
type Op struct {
	ChainID  *big.Int         `tlb:"## 256"` // The chain ID of the operation.
	MultiSig *address.Address `tlb:"addr"`   // The address of the multisig contract.
	Nonce    uint64           `tlb:"## 40"`  // The nonce of the operation.
	To       *address.Address `tlb:"addr"`   // The address to which the operation is directed.
	Value    tlb.Coins        `tlb:"."`      // The value to be sent with the operation. // coins
	Data     *cell.Cell       `tlb:"^"`      // The data to be sent with the operation. // body
}

// Data container used to derive the root ID (hash)
type RootDescriptor struct {
	Root       *tlbe.Uint256 `tlb:"."`     // The merkle tree root
	ValidUntil uint64        `tlb:"## 64"` // The time until which root is valid
}

// --- Data (storage & structures) - value wrapper types ---

type Proof struct {
	Val *tlbe.Uint256 `tlb:"."`
}

type SignerAddress struct {
	Val *tlbe.Uint160 `tlb:"."` // 20 byte EVM address
}

type SignerGroup struct {
	Val uint8 `tlb:"## 8"`
}

// Data.SeenSignedHashes value wrapper
type SeenSignedHash struct {
	Val bool `tlb:"bool"`
}

// Roots as vec<uint256> value wrapper
type Root struct {
	Val *tlbe.Uint256 `tlb:"."`
}

// ValidUntils as vec<uint64> value wrapper
type ValidUntil struct {
	Val uint64 `tlb:"## 64"`
}

// --- Constants ---

// Should be used as the first 32 bytes of the pre-image of the leaf that holds a
// op. This value is for domain separation of the different values stored in the
// Merkle tree.
var ManyChainMultiSigDomainSeparatorOp = sha256.Sum256([]byte("MANY_CHAIN_MULTI_SIG_DOMAIN_SEPARATOR_OP_TON"))

// Should be used as the first 32 bytes of the pre-image of the leaf that holds the
// root metadata. This value is for domain separation of the different values stored in the
// Merkle tree.
var ManyChainMultiSigDomainSeparatorMetadata = sha256.Sum256([]byte("MANY_CHAIN_MULTI_SIG_DOMAIN_SEPARATOR_METADATA_TON"))

// Minimum value required for the execute call (fails with Error.InsufficientValue)
var ExecMinValue = tlb.MustFromTON("0.012")

//go:generate go run golang.org/x/tools/cmd/stringer@v0.50.0 -type=ExitCode
type ExitCode tvm.ExitCode

var ExitCodeCodec tvm.ExitCodeCodecInt[ExitCode] = ExitCode(tvm.ExitCode(-1))

func (ExitCode) NewFrom(ec tvm.ExitCode) (ExitCode, error) {
	const (
		ecMin = int32(ErrorOutOfBoundsNumSigners)
		ecMax = int32(ErrorConfigStagingSessionMismatch)
	)
	return tvm.NewExitCodeInRange(ExitCode(ec), ecMin, ecMax)
}

const (
	// Thrown when number of signers is 0 or greater than MAX_NUM_SIGNERS.
	ErrorOutOfBoundsNumSigners ExitCode = iota + 10400 // Facility ID * 100

	// Thrown when signerAddresses and signerGroups have different lengths.
	ErrorSignerGroupsLengthMismatch

	// Thrown when number of some signer's group is greater than (NUM_GROUPS-1).
	ErrorOutOfBoundsGroup

	// Thrown when the group tree isn't well-formed.
	ErrorGroupTreeNotWellFormed

	// Thrown when the quorum of some group is larger than the number of signers in it.
	ErrorOutOfBoundsGroupQuorum

	// Thrown when a disabled group contains a signer.
	ErrorSignerInDisabledGroup

	// Thrown when the signers' public keys are not a strictly increasing monotone sequence.
	// Prevents signers from including more than one signature.
	ErrorSignersAdderssesMustBeStrictlyIncreasing

	// Thrown when the signature corresponds to invalid signer.
	ErrorInvalidSigner

	// Thrown when there is no sufficient set of valid signatures provided to make the
	// root group successful.
	ErrorInsufficientSigners

	// Thrown when attempt to set metadata or execute op for another chain.
	ErrorWrongChainID

	// Thrown when the multiSig address in metadata or op is
	// incompatible with the address of this contract.
	ErrorWrongMultiSig

	// Thrown when the preOpCount <= postOpCount invariant is violated.
	ErrorWrongPostOpCount

	// Thrown when attempting to set a new root while there are still pending ops
	// from the previous root without explicitly overriding it.
	ErrorPendingOps

	// Thrown when preOpCount in metadata is incompatible with the current opCount.
	ErrorWrongPreOpCount

	// Thrown when the provided merkle proof cannot be verified.
	ErrorProofCannotBeVerified

	// Thrown when attempt to execute an op after
	// data.expiringRootAndOpCount.validUntil has passed.
	ErrorRootExpired

	// Thrown when attempt to bypass the enforced ops' order in the merkle tree or
	// re-execute an op.
	ErrorWrongNonce

	// Thrown when attempting to execute an op even though opCount equals
	// metadata.postOpCount.
	ErrorPostOpCountReached

	// Thrown when the underlying call in _execute() reverts.
	ErrorCallReverted

	// Thrown when attempt to set past validUntil for the root.
	ErrorValidUntilHasAlreadyPassed

	// Thrown when setRoot() is called before setting a config.
	ErrorMissingConfig

	// Thrown when attempt to set the same (root, validUntil) in setRoot().
	ErrorSignedHashAlreadySeen

	// Thrown when the root has not been finalized yet (can't execute next op before finalization).
	ErrorRootNotFinalized

	// Thrown when the provided op.value is insufficient (min required value not met).
	ErrorInsufficientValue

	// Thrown when the error report sender is not the authorized oracle.
	ErrorUnauthorizedOracle

	// Thrown when attempt to cleanup a non-expired root (validUntil has not passed)
	ErrorRootNotExpired

	// Value attached to incomming message is not enough to pay for handler execution
	InsufficientFee

	// Thrown when staging a config chunk without an active staging session.
	ErrorConfigStagingNotStarted

	// Thrown when the staged signer count does not match the expected count.
	ErrorConfigStagingIncomplete

	// Thrown when a staging chunk exceeds MAX_SIGNERS_PER_STAGE.
	ErrorConfigStagingChunkTooLarge

	// Thrown when a staging message does not belong to the active staging session.
	ErrorConfigStagingSessionMismatch
)
