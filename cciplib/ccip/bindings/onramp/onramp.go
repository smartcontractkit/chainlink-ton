package onramp

import (
	"github.com/xssnick/tonutils-go/address"
	"github.com/xssnick/tonutils-go/tlb"
	"github.com/xssnick/tonutils-go/ton"
	"github.com/xssnick/tonutils-go/tvm/cell"

	"github.com/smartcontractkit/chainlink-ton/cciplib/ccip/bindings/common"
	"github.com/smartcontractkit/chainlink-ton/cciplib/ccip/bindings/feequoter"
	"github.com/smartcontractkit/chainlink-ton/cciplib/ccip/bindings/ocr"
	"github.com/smartcontractkit/chainlink-ton/cciplib/ccip/bindings/ownable2step"
	"github.com/smartcontractkit/chainlink-ton/cciplib/ton/tlbe"
	"github.com/smartcontractkit/chainlink-ton/cciplib/ton/tvm"
)

// OnRamp opcodes
const (
	OpcodeOnRampSend                         = 0xdcf993c2
	OpcodeOnRampExecutorFinishedSuccessfully = 0xCFA6B336
	OpcodeOnRampExecutorFinishedWithError    = 0xC4068E21
	OpcodeSetDynamicConfig                   = 0xa178c62e
	OpcodeSetTokenAdminRegistry              = 0x1c3f167d
	OpcodeUpdateDestChainConfigs             = 0x1a246b6c
	OpcodeUpdateAllowlists                   = 0x9dc06185
	OpcodeUpdateSendExecutor                 = 0x82901c45
	OpcodeWithdrawFeeTokens                  = 0x7052dc75
)

// Topics
const (
	TopicCCIPMessageSent        = 0xA45D293C // CRC32("CCIPMessageSent")
	TopicDestChainSelectorAdded = 0xD3D104FF // CRC32("DestChainSelectorAdded")
	TopicDestChainConfigUpdated = 0x3AA25CF1 // CRC32("DestChainConfigUpdated")
	TopicConfigSet              = 0x1E32222C // CRC32("ConfigSet")
)

// Registry method names
const (
	destChainConfigGetter    = "destChainConfig"
	dynamicConfigGetter      = "dynamicConfig"
	staticConfigGetter       = "staticConfig"
	destChainSelectorsGetter = "destChainSelectors"
)

type CCIPMessageSent struct {
	Message ocr.TVM2AnyRampMessage `tlb:"."`
}

type DestChainSelectorAdded struct {
	DestChainSelector uint64 `tlb:"## 64"`
}

type DestChainConfigUpdated struct {
	DestChainSelector uint64          `tlb:"## 64"`
	Config            DestChainConfig `tlb:"."`
}

// ConfigSet event emitted when the OnRamp config is set.
type ConfigSet struct {
	ChainSelector uint64        `tlb:"## 64"`
	DynamicConfig DynamicConfig `tlb:"."`
}

// GenericExtraArgsV2 represents generic extra arguments for transactions.
type GenericExtraArgsV2 struct {
	_                        tlb.Magic        `tlb:"#181dcf10" json:"-"` //nolint:revive // Ignore opcode tag // hex encoded bytes4(keccak256("CCIP EVMExtraArgsV2")), can be verified with hexutil.MustDecode("0x181dcf10")
	GasLimit                 *tlbe.BigUint256 `tlb:"maybe ."`
	AllowOutOfOrderExecution bool             `tlb:"bool"`
}

// Account256 is a fixed 256-bit (32 byte) account address wrapper for SVM accounts.
// This matches the onchain SnakedCell<uint256> expectation for account addresses.
type Account256 struct {
	Value []byte `tlb:"bits 256"`
}

// SVMExtraArgsV1 represents extra arguments for SVM transactions.
type SVMExtraArgsV1 struct {
	_                        tlb.Magic                     `tlb:"#1f3b3aba" json:"-"` //nolint:revive // Ignore opcode tag // hex encoded bytes4(keccak256("CCIP SVMExtraArgsV1")), can be verified with hexutil.MustDecode("0x1f3b3aba")
	ComputeUnits             uint32                        `tlb:"## 32"`
	AccountIsWritableBitmap  uint64                        `tlb:"## 64"`
	AllowOutOfOrderExecution bool                          `tlb:"bool"`
	TokenReceiver            []byte                        `tlb:"bits 256"`
	Accounts                 common.SnakedCell[Account256] `tlb:"^"`
}

// SuiExtraArgsV1 represents extra arguments for Sui transactions.
type SuiExtraArgsV1 struct {
	_                        tlb.Magic                     `tlb:"#21ea4ca9" json:"-"` //nolint:revive // Ignore opcode tag // hex encoded bytes4(keccak256("CCIP SuiExtraArgsV1")), can be verified with hexutil.MustDecode("0x21ea4ca9")
	GasLimit                 tlbe.BigUint256               `tlb:"."`
	AllowOutOfOrderExecution bool                          `tlb:"bool"`
	TokenReceiver            []byte                        `tlb:"bits 256"`
	ReceiverObjectIDs        common.SnakedCell[Account256] `tlb:"^"`
}

// Storage represents the storage structure for the CCIP onramp contract.
type Storage struct {
	ID                     uint32               `tlb:"## 32"`
	Ownable                ownable2step.Storage `tlb:"."`
	StaticConfig           StaticConfig         `tlb:"^"`
	Config                 DynamicConfig        `tlb:"^"`
	DestChainConfigs       *cell.Dictionary     `tlb:"dict 64"`
	PendingFeeReservations tlb.Coins            `tlb:"."`
}

// Methods

type UpdateDestChainConfig struct {
	DestinationChainSelector uint64           `tlb:"## 64"`
	Router                   *address.Address `tlb:"addr"`
	AllowListEnabled         bool             `tlb:"bool"`
}

type UpdateDestChainConfigsMessage struct {
	_       tlb.Magic                                `tlb:"#1a246b6c" json:"-"` //nolint:revive // Ignore opcode tag
	Updates common.SnakedCell[UpdateDestChainConfig] `tlb:"^"`
}

type UpdateAllowlist struct {
	DestinationChainSelector uint64                                `tlb:"## 64"`
	Add                      common.SnakedCell[common.AddressWrap] `tlb:"^"`
	Remove                   common.SnakedCell[common.AddressWrap] `tlb:"^"`
}

type UpdateAllowlists struct {
	_       tlb.Magic                          `tlb:"#9dc06185" json:"-"` //nolint:revive // Ignore opcode tag
	Updates common.SnakedCell[UpdateAllowlist] `tlb:"^"`
}

type WithdrawFeeTokens struct {
	_         tlb.Magic                             `tlb:"#7052dc75" json:"-"` //nolint:revive // Ignore opcode tag
	FeeTokens common.SnakedCell[common.AddressWrap] `tlb:"^"`
}

// Message structures that map to the existing types in onramp.go
type Send struct {
	_        tlb.Magic  `tlb:"#dcf993c2" json:"-"` //nolint:revive // Ignore opcode tag
	Msg      *cell.Cell `tlb:"^"`                  // Cell containing the CCIPSend message
	Metadata Metadata   `tlb:"."`
}

type Metadata struct {
	Sender *address.Address `tlb:"addr"`
	Value  *tlb.Coins       `tlb:"."`
}

type ExecutorFinishedSuccessfully struct {
	_          tlb.Magic     `tlb:"#CFA6B336" json:"-"` //nolint:revive // Ignore opcode tag
	ExecutorID *tlbe.Uint224 `tlb:"."`
	Fee        feequoter.Fee `tlb:"."` // Fee amount
	Msg        *cell.Cell    `tlb:"^"` // Original CCIPSend message
	Metadata   Metadata      `tlb:"."` // Metadata
	// Pool-supplied token transfer details the OnRamp folds into the emitted
	// CCIPMessageSent event. Nil when the message carries no token transfer.
	TokenTransfer *ExecutorTokenTransfer `tlb:"maybe ^"`
}

// ExecutorTokenTransfer mirrors the contract's OnRamp_ExecutorTokenTransfer: the portion
// of a token transfer that the CCIPSendExecutor learns from the token pool.
type ExecutorTokenTransfer struct {
	// SourcePoolAddress is an optional address on the contract side: addr_none when the
	// message carries no token transfer.
	SourcePoolAddress *address.Address `tlb:"addr"`
	Amount            tlbe.BigUint256  `tlb:"."`
	LockOrBurnOut     LockOrBurnOutV1  `tlb:"^"`
	DestExecData      *cell.Cell       `tlb:"^"`
}

// LockOrBurnOutV1 mirrors the contract's TokenPool_LockOrBurnOutV1: what the token pool
// returns from a lock or burn.
type LockOrBurnOutV1 struct {
	// DestTokenAddress is UNTRUSTED: any pool owner can return any value.
	DestTokenAddress common.CrossChainAddress `tlb:"^"`
	DestPoolData     *cell.Cell               `tlb:"^"`
}

// ExecutorFinishedWithError mirrors the contract's OnRamp_ExecutorFinishedWithError: the
// executor's final report for a failed send.
type ExecutorFinishedWithError struct {
	_                 tlb.Magic        `tlb:"#C4068E21" json:"-"` //nolint:revive // Ignore opcode tag
	QueryID           uint64           `tlb:"## 64"`
	ExecutorID        *tlbe.Uint224    `tlb:"."`
	DestChainSelector uint64           `tlb:"## 64"`
	Sender            *address.Address `tlb:"addr"`
	ErrorCode         int32            `tlb:"## 32"` // TVM exit code (signed)
	// Fee charged before the failure, refunded to the sender. Nil when nothing was charged.
	Refund *tlb.Coins `tlb:"maybe ^"`
	// Router_WithdrawRequest the OnRamp bounced; the OnRamp has the pool refund its outbound
	// rate limit. Nil on every other failure.
	FailedWithdraw *cell.Cell `tlb:"maybe ^"`
}

type SetDynamicConfigMessage struct {
	_      tlb.Magic     `tlb:"#a178c62e" json:"-"` //nolint:revive // Ignore opcode tag
	Config DynamicConfig `tlb:"."`
}

// SetTokenAdminRegistryMessage sets the token admin registry once on an OnRamp
// migrated from 1.6.x, where it is left as the zero address.
type SetTokenAdminRegistryMessage struct {
	_                  tlb.Magic        `tlb:"#1c3f167d" json:"-"` //nolint:revive // Ignore opcode tag
	TokenAdminRegistry *address.Address `tlb:"addr"`
}

// UpdateSendExecutorMessage is the legacy (contracts 1.6.x) OnRamp message that
// replaces the CCIPSendExecutor's deployable code.
//
// Deprecated: This message was removed from the contracts in favour of inlining
// subcontract code (see #873). It is kept here only so that TLBMap/Registry can
// still decode and encode it for older on-chain contracts. Remove once proper
// contract versioning replaces this stop-gap.
type UpdateSendExecutorMessage struct {
	_    tlb.Magic  `tlb:"#82901c45" json:"-"` //nolint:revive // Ignore opcode tag
	Code *cell.Cell `tlb:"^"`                  // New executor code
}

var TLBs = tvm.MustNewTLBMap([]any{
	UpdateAllowlists{},
	Send{},
	ExecutorFinishedSuccessfully{},
	ExecutorFinishedWithError{},
	SetDynamicConfigMessage{},
	SetTokenAdminRegistryMessage{},
	UpdateDestChainConfigsMessage{},
	UpdateSendExecutorMessage{},
	WithdrawFeeTokens{},
}).MustWithStorageType(Storage{})

// binding types that supports FetchResult interface with rpc client

// DestChainConfig represents the configuration for a destination chain in the CCIP system.
type DestChainConfig struct {
	Router           *address.Address `tlb:"addr"`
	SequenceNumber   uint64           `tlb:"## 64"`
	AllowListEnabled bool             `tlb:"bool"`
	AllowedSender    *cell.Dictionary `tlb:"dict 267"` // it's not documented anywhere, but the address in cell uses 267 bits
}

// Deprecated: Use GetDestChainConfig getter instead.
func (c *DestChainConfig) UnmarshalResult(result *ton.ExecutionResult) error {
	res, err := GetDestChainConfig.Decoder.Decode(result)
	if err != nil {
		return err
	}
	*c = res
	return nil
}

// Deprecated: Use GetDestChainConfig getter instead.
func (c *DestChainConfig) GetterMethodName() string {
	return destChainConfigGetter
}

// DynamicConfig holds the dynamic configuration for the CCIP system, including fee quoter, fee aggregator, and allow list admin.
type DynamicConfig struct {
	FeeQuoter      *address.Address `tlb:"addr"`
	FeeAggregator  *address.Address `tlb:"addr"`
	AllowListAdmin *address.Address `tlb:"addr"`
	Reserve        tlb.Coins        `tlb:"."`
}

// Deprecated: Use GetDynamicConfig getter instead.
func (c *DynamicConfig) UnmarshalResult(result *ton.ExecutionResult) error {
	res, err := GetDynamicConfig.Decoder.Decode(result)
	if err != nil {
		return err
	}
	*c = res
	return nil
}

// Deprecated: Use GetDynamicConfig getter instead.
func (c *DynamicConfig) GetterMethodName() string {
	return dynamicConfigGetter
}

type StaticConfig struct {
	ChainSelector      uint64           `tlb:"## 64"`
	TokenAdminRegistry *address.Address `tlb:"addr"`
}

// Deprecated: Use GetStaticConfig getter instead.
func (c *StaticConfig) UnmarshalResult(result *ton.ExecutionResult) error {
	res, err := GetStaticConfig.Decoder.Decode(result)
	if err != nil {
		return err
	}
	*c = res
	return nil
}

// Deprecated: Use GetStaticConfig getter instead.
func (c *StaticConfig) GetterMethodName() string {
	return staticConfigGetter
}

//go:generate go run golang.org/x/tools/cmd/stringer@v0.50.0 -type=ExitCode
type ExitCode tvm.ExitCode

var ExitCodeCodec tvm.ExitCodeCodecInt[ExitCode] = ExitCode(tvm.ExitCode(-1))

func (ExitCode) NewFrom(ec tvm.ExitCode) (ExitCode, error) {
	const (
		ecMin = int32(UnknownDestChainSelector)
		ecMax = int32(InvalidSourceTokenData)
	)
	return tvm.NewExitCodeInRange(ExitCode(ec), ecMin, ecMax)
}

const (
	UnknownDestChainSelector ExitCode = iota + 13400 // Facility ID * 100
	Unauthorized
	SenderNotAllowed
	InvalidConfig
	UnknownToken
	InsufficientValue
	InvalidDestTokenAddress
	SourceTokenDataTooLarge
	PendingFeeReservationsUnderflow
	FeePaymentsWithJettonsNotSupported
	TokenAdminRegistryNotSet
	TokenAdminRegistryAlreadySet
	UnhandledLegacyBounce
	InvalidSourceTokenData
)
