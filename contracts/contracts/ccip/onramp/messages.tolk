// SPDX-License-Identifier: BUSL-1.1
import "../../lib/utils"
import "../../lib/versioning/upgradeable"
import "../../lib/deployable/types"
import "../lib/cross_chain_address/types"
import "../lib/client/sender/messages"
import "../lib/client/common/types"

import "../router/messages"
import "../ccipsend_executor/messages"
import "../fee_quoter/messages"
import "../ccipsend_executor/types"
import "../fee_quoter/types"

import "types"

type OnRamp_InMessage =
    | OnRamp_Send
    | OnRamp_GetValidatedFee
    | FeeQuoter_MessageValidated
    | FeeQuoter_MessageValidationFailed
    | OnRamp_ExecutorRequestsLockOrBurn
    | OnRamp_ExecutorRequestsWithdraw
    | OnRamp_ExecutorReserveFee
    | OnRamp_ExecutorFinishedSuccessfully
    | OnRamp_ExecutorFinishedWithError
    | OnRamp_SetDynamicConfig
    | OnRamp_SetTokenAdminRegistry
    | OnRamp_UpdateDestChainConfigs
    | OnRamp_UpdateAllowlists
    | OnRamp_WithdrawFeeTokens
    | Upgradeable_Upgrade
    ;


type OnRamp_NotificationInMessage =
    | OnRamp_Send
    ;

struct (0xdcf993c2) OnRamp_Send {
    // queryId is embedded in the first element of CCIPSend
    msg: Cell<Router_CCIPSend>;
    metadata: Metadata;
}

struct (0x9c2ccc7e) OnRamp_GetValidatedFee {
    queryId: uint64;
    ccipSend: Cell<Router_CCIPSend>;
    context: cell? = null;
}

struct (0x9be1fb61) OnRamp_ExecutorRequestsLockOrBurn {
    queryId: uint64,
    tokenAmount: Cell<TokenAmount>, // Cell<> otherwise they don't fit
    tokenPool: address,
    destChainSelector: uint64,
    executorId: CCIPSendExecutorId,
    receiver: Cell<CrossChainAddress>, // Cell<> otherwise they don't fit
    originalSender: address,
}

struct (0x05e47a89) OnRamp_ExecutorRequestsWithdraw {
    queryId: uint64,
    executorId: CCIPSendExecutorId,
    destChainSelector: uint64,
    // Destination chain family echoed from the FeeQuoter's validation reply.
    chainFamilySelector: uint32,
    destBytesOverhead: uint32,
    withdrawRequest: Cell<Router_WithdrawRequest>,
}

// Sent by the executor immediately after fee validation. The attached value
// includes `fee` plus enough TON for this request and its confirmation.
struct (0xb6bbebdb) OnRamp_ExecutorReserveFee {
    executorId: CCIPSendExecutorId,
    fee: coins,
}

// The OnRamp sends this only after it has reserved the requested fee.
struct (0x540a6d81) OnRamp_ExecutorFeeReserved {
    executorId: CCIPSendExecutorId,
}

struct OnRamp_GetValidatedFeeContext {
    onrampContext: address; // router address
    userContext: cell?,
}

struct (0xa178c62e) OnRamp_SetDynamicConfig {
    config: OnRamp_DynamicConfig
}

/// One-time setter for contracts migrated from 1.6.x, which had no token admin registry.
struct (0x1c3f167d) OnRamp_SetTokenAdminRegistry {
    tokenAdminRegistry: address
}

struct (0xCFA6B336) OnRamp_ExecutorFinishedSuccessfully {
    executorId: CCIPSendExecutorId,
    fee: Fee
    msg: Cell<Router_CCIPSend>
    metadata: Metadata
    // Pool-supplied token transfer details, forwarded so the OnRamp can include them in
    // the emitted CCIPMessageSent event. Null when the message carries no token transfer.
    // Snapshotted pre-custody, so these are the values the OnRamp validated.
    tokenTransfer: Cell<OnRamp_ExecutorTokenTransfer>?
}

struct (0xC4068E21) OnRamp_ExecutorFinishedWithError {
    queryId: uint64
    executorId: CCIPSendExecutorId
    destChainSelector: uint64
    sender: address
    errorCode: int32
    refund: Cell<coins>?
    // The withdraw request the OnRamp bounced. That withdraw never ran, so the OnRamp asks the
    // Router to refund the pool's outbound rate limit. Null on every other failure.
    failedWithdraw: Cell<Router_WithdrawRequest>?
}

struct (0x1a246b6c) OnRamp_UpdateDestChainConfigs {
    updates: SnakedCell<OnRampUpdateDestChainConfig>;
}

struct (0x9dc06185) OnRamp_UpdateAllowlists {
    updates: SnakedCell<UpdateAllowlist>;
}

// The OnRamp's sends whose bounces it handles: the fee query, the executor deployment, and the
// requests it relays to the Router for the executor.
type OnRamp_RichBouncedMessage =
    | FeeQuoter_GetValidatedFee
    | Deployable_InitializeAndSend
    | Router_LockOrBurn
    | Router_WithdrawToTokenPool;

// --- Outgoing messages ---

// crc32('OnRamp_MessageValidated')
struct (0x2afb11bd) OnRamp_MessageValidated {
    fee: coins
    msg: Cell<Router_CCIPSend>
    context: cell?
}

// crc32('OnRamp_MessageValidationFailed')
struct (0xac1dd12e) OnRamp_MessageValidationFailed {
    errorCode: int32,
    msg: Cell<Router_CCIPSend>,
    context: cell?
}


struct (0x7052dc75) OnRamp_WithdrawFeeTokens {
    feeTokens: SnakedCell<address>;
}

// Costs associated with OnRamp operations
struct OnRamp_Costs {}

// Constants are 3x the measured compute and 2x the measured forward fees (tests/gas-report/ccip) for a MAX_DATA_CELLS message.

// Minimum value for calling OnRamp_GetValidatedFee
@inline
fun OnRamp_Costs.GetValidatedFee(): int {
    return
        + grams("0.0395") // computeFee + GetValidatedFee fwdFee
        + FeeQuoter_Costs.GetValidatedFee()
        + max(
            OnRamp_Costs.FeeQuoter_MessageValidated(),
            OnRamp_Costs.FeeQuoter_MessageValidationFailed()
        )
        ;
}

/// Value the executor attaches to a lock/burn request: the CCIP relays to and from the pool
/// (OnRamp, Router, deposit account withdraw), the pool's admission as reported by the token
/// admin registry, and the post-custody finalization the pool forwards back.
@inline
fun OnRamp_Costs.ExecutorRequestsLockOrBurn(poolAdmission: coins): coins {
    return
        + grams("0.002") // OnRamp ExecutorRequestsLockOrBurn relay
        + grams("0.0025") // Router_LockOrBurn relay
        + grams("0.004") // SendExecutor TokenPool_LockOrBurnWithdraw
        + grams("0.003") // OnRamp ExecutorRequestsWithdraw relay
        + grams("0.0025") // Router_WithdrawToTokenPool relay
        + grams("0.0025") // DepositAccount_Withdraw
        + grams("0.001") // jetton excess returned to the OnRamp
        + poolAdmission
        + OnRamp_Costs.TokenPoolFinalization()
        ;
}

// Minimum value for calling FeeQuoter_MessageValidated on OnRamp
@inline
fun OnRamp_Costs.FeeQuoter_MessageValidated(): int {
    return grams("0.0395"); // computeFee + MessageValidated fwdFee
}

// Minimum value for calling FeeQuoter_MessageValidationFailed on OnRamp
@inline
fun OnRamp_Costs.FeeQuoter_MessageValidationFailed(): int {
    return grams("0.0395"); // computeFee + MessageValidationFailed fwdFee
}

// Minimum value for calling OnRamp_Send
@inline
fun OnRamp_Costs.Send(hasTokens: bool): int {
    return
        + grams("0.0495") // computeFee + InitializeAndSend fwdFee (executor code and message)
        + SendExecutor_Costs.Deploy()
        + SendExecutor_Costs.Execute()
        + SendExecutor_Costs.Reserve(hasTokens)
        ;
}

// Minimum value for calling OnRamp_ExecutorFinishedSuccessfully
@inline
fun OnRamp_Costs.ExecutorFinishedSuccessfully(): int {
    return
        + grams("0.0425") // computeFee + CCIPMessageSent event + MessageSent fwdFee
        + Router_Costs.MessageSent()
        ;
}

// Minimum value for the executor's fee reservation request. The fee itself is
// attached separately and is kept on the OnRamp by reserveGramsOnBalance.
//
// What is left of this value after the OnRamp's own fees is all the executor gets to
// authenticate the non-bounceable ExecutorFeeReserved reply (state load and sender
// checks) before it raises its gas limit and starts paying from its own balance. The
// gas report measures that path against this reply (tests/gas-report/ccip).
@inline
fun OnRamp_Costs.ExecutorReserveFee(): int {
    return grams("0.0015"); // OnRamp computeFee + ExecutorFeeReserved fwdFee + the executor's auth path
}

// Minimum value for calling OnRamp_ExecutorFinishedWithError. Sized like the success path, which
// measures higher (tests/gas-report/ccip, the rejected flows).
@inline
fun OnRamp_Costs.ExecutorFinishedWithError(): int {
    return
        + grams("0.0425") // computeFee + MessageRejected fwdFee
        + Router_Costs.MessageRejected()
        ;
}

/// TON the pool forwards to the executor as the caller-provided finalization/continuation.
fun OnRamp_Costs.TokenPoolFinalization(): coins {
    return grams("0.02");
}

// Minimum value for calling OnRamp_WithdrawFeeTokens
@inline
fun OnRamp_Costs.WithdrawFeeTokens(): int {
    return
        + grams("0.02") // computeFee
        + grams("0.019") // feeTokens fwdFee
        + grams("0.05") // feeCollector computeFee
        ;
}
