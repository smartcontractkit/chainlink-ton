// SPDX-License-Identifier: BUSL-1.1
import "@stdlib/gas-payments"
import "../../lib/utils"
import "../../lib/funding/withdrawable";
import "../../lib/funding/jetton_withdrawable"
import "../../lib/access/access_control";
import "../../lib/versioning/upgradeable"
import "../../lib/jetton/messages"
import "../../lib/deployable/types"

import "../lib/client/receiver/types"
import "../lib/client/receiver/messages"
import "../lib/client/sender/messages"

import "../accounts/deposit/types"
import "../accounts/deposit/messages"
import "../offramp/messages"
import "../onramp/messages"
import "../pools/lib/token_pool/messages"
import "../pools/lib/token_pool/types"
import "../accounts/deposit/messages"

import "types"

type Router_InMsg =
    | Router_CCIPSend
    | Router_ApplyRampUpdates
    | Router_GetValidatedFee_V1
    | Router_GetValidatedFee
    | OnRamp_MessageValidated
    | OnRamp_MessageValidationFailed
    | Router_RouteMessage
    | Router_WithdrawToTokenPool
    | Router_LockOrBurnWithdrawFailedForwardTP
    | Router_CCIPReceiveConfirm
    | Router_CCIPReceiveConfirmRejectedByExecutor
    | Upgradeable_Upgrade
    | Withdrawable_Withdraw
    | JettonWithdrawable_Withdraw
    | Router_RMNRemoteCurse
    | Router_RMNRemoteUncurse
    | Router_RMNAccessControlMessage
    | Router_RMNRemoteVerifyNotCursed
    | Router_RMNRemoteSyncOffRamps
    | Router_MessageSent
    | Router_MessageRejected
    | Router_LockOrBurn
    | Router_RelayReleaseOrMint
    | Router_RMNOwnableMessage
    | Router_TokenTransferDelivered
    | Router_GetSenderAccount
    | Router_GetReceiverAccountAddress
    | DepositAccount_Initialized
    | DepositAccount_WalletUnavailable
    | DepositAccount_WithdrawFailed
    | TransferNotificationForRecipient
    | ReturnExcessesBack;

type Router_RichBouncedMessage =
    | OnRamp_Send
    | OnRamp_GetValidatedFee
    | TokenPool_LockOrBurn
    | TokenPool_ReleaseOrMint
    | Deployable_Initialize
    | DepositAccount_Init
    | DepositAccount_Withdraw
    | Receiver_CCIPReceiveV2
    | OffRamp_CCIPReceiveConfirm
    | OffRamp_CCIPReceiveBounced
    | AskToTransfer;

// update multiple chain selectors in batch to the same onramp/offramp address
struct (0x7db6745d) Router_ApplyRampUpdates {
    queryId: uint64;
    onRampUpdates: OnRamps? = null;
    offRampAdds: OffRamps? = null;
    offRampRemoves: OffRamps? = null;
}

/// From the OffRamp: the ReceiveExecutor rejected the confirmation `receiver` sent. Relayed to
/// `receiver` as Router_CCIPReceiveConfirmRejected. `sourceChainSelector` authenticates the OffRamp.
struct (0xfe1f013c) Router_CCIPReceiveConfirmRejectedByExecutor {
    queryId: uint64;
    sourceChainSelector: uint64;
    receiver: address;
}

/// Sent by the Router when the ReceiveExecutor rejected a Router_CCIPReceiveConfirm: the sender is
/// not the message's receiver, or the message is not awaiting a confirmation. Carries the
/// confirmation's remaining value back to its sender; the exit code is in the executor's
/// transaction. Defined here, not in the receiver library: a correct receiver confirms its own
/// messages and never gets it.
struct (0xe3c98863) Router_CCIPReceiveConfirmRejected {
    queryId: uint64;
}

struct (0xfc69c50b) Router_RouteMessage {
    queryId: uint64;
    message: Cell<Any2TVMMessage>;
    execId: ReceiveExecutionID;
    receiver: address;
    gasLimit: coins;
}

struct (0x19f0098f) Router_WithdrawToTokenPool {
    queryId: uint64;
    destChainSelector: uint64;
    /// The CCIPSendExecutor requesting the withdraw, authenticated by the OnRamp.
    executor: address;
    withdrawRequest: Cell<Router_WithdrawRequest>;
}

struct Router_WithdrawRequest {
    /// The Router derives the sender account to withdraw from.
    senderAccount: Cell<Router_DepositAccountID>;
    amount: coins;
    tokenPool: address;
    /// TON the pool's custody notification carries (`TokenPool_LockOrBurnWithdraw.forwardTonAmount`).
    forwardTonAmount: coins;
    forwardPayload: Cell<TokenPool_LockOrBurnForwardPayload>;
}

/// Permissionless: deploys (or re-confirms) the caller's sender account for `token`.
/// The account is a deposit account owned by the Router in the SenderAccount namespace, keyed by
/// the (sender, token) pair. The Router answers with Router_UseSenderAccount once the account
/// learned its jetton wallet and confirmed initialization (DepositAccount_Initialized), or with
/// Router_SenderAccountFailed otherwise (e.g. the token can't report the wallet, or another request
/// for the same new account is still waiting for it).
struct (0x6cafd96f) Router_GetSenderAccount {
    queryId: uint64;
    /// Jetton master the account will escrow. One account per (sender, token).
    token: address;
    /// Opaque caller data, echoed back in Router_UseSenderAccount / Router_SenderAccountFailed.
    /// At most MAX_DATA_CELLS cells; its size adds to the minimum value (Router_Costs.GetSenderAccount).
    context: cell? = null;
}

/// Sent to a user once their sender account confirmed initialization: `account` is the
/// address the user must send `token` jettons to (via its jetton wallet).
struct (0x900d5435) Router_UseSenderAccount {
    queryId: uint64;
    account: address;
    token: address;
    /// `Router_GetSenderAccount.context`, echoed back.
    context: cell?;
}

/// Sent to a user whose Router_GetSenderAccount failed. `error` is the failure's exit code.
struct (0xda7b0350) Router_SenderAccountFailed {
    queryId: uint64;
    errorCode: int32;
    /// `Router_GetSenderAccount.context`, echoed back.
    context: cell?;
}

/// Permissionless, read-only: asks for the caller's receiver account for `token`, the deposit
/// account (in the ReceiverAccount namespace, keyed by the (receiver, token) pair) where tokens
/// sent to the caller from other chains are delivered. Nothing is deployed; the Router answers
/// with Router_ReceiverAccountAddress, carrying back the remaining value.
struct (0x0d5421b4) Router_GetReceiverAccountAddress {
    queryId: uint64;
    /// Jetton master the account escrows. One account per (receiver, token).
    token: address;
    /// Opaque caller data, echoed back in Router_ReceiverAccountAddress.
    context: cell? = null;
}

/// Reply to Router_GetReceiverAccountAddress: `account` is the caller's receiver account for
/// `token` (same as the `receiverAccountAddress` getter). It may not be deployed yet.
struct (0xf540f227) Router_ReceiverAccountAddress {
    queryId: uint64;
    account: address;
    token: address;
    /// `Router_GetReceiverAccountAddress.context`, echoed back.
    context: cell?;
}

// curse/uncurse/verify uncursed (also as getter)
struct (0xf3388046) Router_RMNRemoteCurse {
    queryId: uint64
    subjects: SnakedCell<uint128>
}

struct (0x3f153a31) Router_RMNRemoteUncurse {
    queryId: uint64
    subjects: SnakedCell<uint128>
}

// Internal contracts can have their own cache, but external contracts will need to fetch the curse status via this method.
struct (0x0b95aa4e) Router_RMNRemoteVerifyNotCursed {
    queryId: uint64
    subject: uint128
}

struct (0x22ba83b3) Router_RMNRemoteVerifyNotCursedResponse {
    queryId: uint64
    result: bool
}

/// Re-sends the current cursed subjects to every registered OffRamp, e.g. after
/// adding a new OffRamp.
struct (0x0fdd7b0f) Router_RMNRemoteSyncOffRamps {
    queryId: uint64
}

struct (0x6513f8e1) Router_MessageSent {
    queryId: uint64;
    messageId: uint256;
    destChainSelector: uint64;
    sender: address;
}

struct (0x8ae25114) Router_MessageRejected {
    queryId: uint64;
    destChainSelector: uint64;
    sender: address;
    errorCode: int32;
}

struct (0xaf7a9ac6) Router_RMNOwnableMessage {
    content: RemainingBitsAndRefs; // Ownable2Step_Messages
}

/// Wraps the standard `AccessControl` messages so RBAC changes on the RMN
/// curse policy do not collide with the Router's own top-level messages.
struct (0xf9123a10) Router_RMNAccessControlMessage {
    content: Cell<AccessControl_InMessage>;
}

@deprecated("use Router_GetValidatedFee instead")
// nolint:opcode : crc32('Router_GetValidatedFee')
struct (0x4dd6aa82) Router_GetValidatedFee_V1 {
    ccipSend: Cell<Router_CCIPSend>;
    context: RemainingBitsAndRefs;
}

// nolint:opcode : crc32('Router_GetValidatedFee_V2')
struct (0x657ef7ec) Router_GetValidatedFee {
    queryId: uint64;
    ccipSend: Cell<Router_CCIPSend>;
    context: cell? = null;
}

struct (0x6f2d00df) Router_LockOrBurn {
    queryId: uint64,
    tokenPool: address,
    request: Cell<TokenPool_LockOrBurnInV1>,
    executorAddress: address,
    /// CCIP post-custody failure budget forwarded to the pool.
    finalizationValue: coins,
}

/// Relays an inbound token operation from the registered OffRamp to the pool.
/// The Router binds the authenticated OffRamp selector to the selector encoded
/// in the pool request and applies its own RMN policy before dispatch.
struct (0xb19862a3) Router_RelayReleaseOrMint {
    queryId: uint64;
    sourceChainSelector: uint64;
    tokenPool: address;
    request: Cell<TokenPool_ReleaseOrMintInV1>;
    requestedFinalityConfig: uint32;
    replyTo: address;
    sendExcessesTo: address;
}

/// Sent by the OffRamp once a ReceiveExecutor confirmed the released/minted tokens reached the
/// receiver's deposit account. Relayed to the pool as `TokenPool_ReleaseOrMintDelivered`.
struct (0xddfdefa8) Router_TokenTransferDelivered {
    queryId: uint64;
    tokenPool: address;
    replyTo: address;
    transfer: Cell<TokenPool_DeliveredTransfer>;
}

/// Context echoed through a user's sender account `DepositAccount_Init`, so the Router can tell
/// that leg apart from the inbound relay leg when the account replies.
struct (0x4713c0b5) Router_SenderAccountContext {
    user: address;
    token: address;
    userContext: cell?;
}

/// The two contexts the Router carries in a `DepositAccount_Init.context` and gets back in
/// the account's `DepositAccount_Initialized`: the inbound release/mint relay to resume, or the
/// user-initiated sender account deployment to confirm.
type Router_DepositAccountInitContext =
    | Router_RelayReleaseOrMint
    | Router_SenderAccountContext;

struct Router_GetValidatedFeeContext {
    queryId: uint64
    routerContext: address // sender
    oldContextVersion: bool
    userContext: cell?
}

// --- Outgoing messages ---

@deprecated("use Router_MessageValidated instead")
// nolint:opcode : crc32('Router_MessageValidated')
struct (0x9e2155ec) Router_MessageValidated_V1 {
    fee: coins
    msg: Cell<Router_CCIPSend>
    context: RemainingBitsAndRefs,
}

@deprecated("use Router_MessageValidationFailed instead")
// nolint:opcode : crc32('Router_MessageValidationFailed')
struct (0xec23c562) Router_MessageValidationFailed_V1 {
    errorCode: uint256,
    msg: Cell<Router_CCIPSend>,
    context: RemainingBitsAndRefs,
}

// --- Outgoing messages ---

// nolint:opcode : crc32('Router_MessageValidated_V2')
struct (0x97ca8bd8) Router_MessageValidated {
    queryId: uint64
    fee: coins
    msg: Cell<Router_CCIPSend>
    context: cell?
}

// nolint:opcode : crc32('Router_MessageValidationFailed_V2')
struct (0xe32e5616) Router_MessageValidationFailed {
    queryId: uint64,
    errorCode: int32,
    msg: Cell<Router_CCIPSend>,
    context: cell?
}

/// Sent by the Router or OnRamp when the lock/burn phase fails: curse policy,
/// a pre-admission pool bounce, or a bounced `Router_LockOrBurn` request.
struct (0x6b9cf345) Router_LockOrBurnFailed {
    queryId: uint64;
    tokenPool: address;
    errorCode: int32;
}

/// Sent by the Router or OnRamp to fail a pre-custody withdraw:
/// deposit-account withdraw, executor mismatch, OnRamp rejection, or a bounced
/// `Router_WithdrawToTokenPool`.
struct (0x7b2c2b80) Router_LockOrBurnWithdrawFailed {
    queryId: uint64;
    tokenPool: address;
    errorCode: int32;
}

/// Sent by the OnRamp to the Router to relay a refund-only rate-limit notification to the
/// token pool. Executor settlement is handled by the OnRamp directly; the Router only needs to
/// authenticate the lane and forward the payload to the pool.
struct (0x1b2d6c58) Router_LockOrBurnWithdrawFailedForwardTP {
    queryId: uint64;
    destChainSelector: uint64;
    tokenPool: address;
    forwardPayload: Cell<TokenPool_LockOrBurnForwardPayload>;
}

/// Canonical Router failure for an inbound release/mint that the Router could
/// not complete (lane cursed, or the pool bounced the relay).
///
/// It is sent to the OffRamp that owns the source lane, which is the only
/// authority allowed to fail a ReceiveExecutor. The OffRamp authenticates the
/// Router by `sourceChainSelector` and forwards the failure to `replyTo`.
struct (0xb980cb4e) Router_TokenPoolReleaseOrMintFailed {
    queryId: uint64;
    sourceChainSelector: uint64;
    replyTo: address;
    tokenPool: address;
    errorCode: int32;
}

// Costs associated with Router operations
struct Router_Costs {}

// Constants are 3x the measured compute and 2x the measured forward fees (tests/gas-report/ccip) for a MAX_DATA_CELLS message.

// Minimum value for calling Router_CCIPSend, on top of the validated fee.
fun Router_Costs.CCIPSend(hasTokens: bool): int {
    return
        + grams("0.0405") // computeFee + OnRamp_Send fwdFee
        + OnRamp_Costs.Send(hasTokens)
        ;
}

// Minimum value for calling Router_MessageSent
fun Router_Costs.MessageSent(): int {
    return grams("0.0015"); // computeFee + CCIPSendACK fwdFee
}

// Minimum value for calling Router_MessageRejected
fun Router_Costs.MessageRejected(): int {
    return grams("0.0015"); // computeFee + CCIPSendNACK fwdFee
}

// Minimum value for calling Router_GetValidatedFee
fun Router_Costs.GetValidatedFee(): int {
    return
        + grams("0.04") // computeFee + GetValidatedFee fwdFee
        + OnRamp_Costs.GetValidatedFee()
        + max(
            Router_Costs.MessageValidated(),
            Router_Costs.MessageValidationFailed()
        )
        ;
}

fun Router_Costs.MessageValidated(): int {
    return grams("0.0395"); // computeFee + MessageValidated fwdFee (echoes the message)
}

fun Router_Costs.MessageValidationFailed(): int {
    return grams("0.0395"); // computeFee + MessageValidationFailed fwdFee (echoes the message)
}

// Minimum value for calling Router_RouteMessage: the Router pays the receiver's forward fee
// (2000-byte message) from this, and returns the rest to the executor via the OffRamp
// (OffRamp_ReturnExcessToExecutor and its forward to the executor).
fun Router_Costs.routeMessage(): int {
    val baseFee = grams("0.007");
    return baseFee + Router_Costs.receiveConfirmOrBounce();
}

// Minimum value for calling Router_CCIPReceiveConfirm or handling the bounce of Receiver_CCIPReceiveV2
fun Router_Costs.receiveConfirmOrBounce(): int {
    val baseFee = ROUTER_RECEIVE_CONFIRM_OR_BOUNCE_FEE;
    return baseFee + OffRamp_Costs.receiveConfirmOrDeny();
}

/// Value attached to the refund-only pool notification sent on a pre-custody withdraw failure.
/// Covers the pool's compute and the best-effort rate-limit refund event; the executor is settled
/// by the Router directly, so a non-cooperative pool cannot strand the send.
fun Router_Costs.tokenPoolRefund(): int {
    return grams("0.005");
}

// Minimum value for calling Router_GetSenderAccount: the Router's own compute and the two
// deployment messages, the account's storage reserve, its init (including the TEP-89 wallet
// query) and the DepositAccount_Initialized -> Router_UseSenderAccount round trip.
fun Router_Costs.GetSenderAccount(context: cell?): int {
    return
        + grams("0.0055") // computeFee + Deployable_Initialize and DepositAccount_Init fwdFees
        + DepositAccount_MIN_GRAM_TO_RESERVE
        + DepositAccount_MIN_GRAM_TO_INIT
        + DepositAccount_WALLET_QUERY_VALUE
        + (context == null ? 0 : Router_Costs.senderAccountContext(context))
        ;
}

// Cost of measuring the caller's context and carrying it in three messages: DepositAccount_Init,
// the account's reply (or the bounced init) and the Router's answer to the user.
// Throws a cell overflow if the context has more than MAX_DATA_CELLS cells.
fun Router_Costs.senderAccountContext(context: cell): int {
    val (cells, bits, _) = context.calculateSizeStrict(MAX_DATA_CELLS);
    return
        + 3 * calculateGasFeeWithoutFlatPrice(BASECHAIN, cells * CELL_LOAD_GAS)
        + 2 * 3 * calculateForwardFeeWithoutLumpPrice(BASECHAIN, bits, cells)
        ;
}

/// Gas calculateSizeStrict pays for each distinct cell.
const CELL_LOAD_GAS = 100;

// Minimum value for calling Router_RMNRemoteCurse, Router_RMNRemoteUncurse and
// Router_RMNRemoteSyncOffRamps, which forward the cursed subjects to every OffRamp.
fun Router_Costs.updateCursedSubjects(offRampCount: int): int {
    return grams("0.05") // computeFee
        + offRampCount * Router_Costs.forwardCursedSubjects();
}

fun Router_Costs.forwardCursedSubjects(): int {
    return grams("0.05");
}

const ROUTER_RECEIVE_CONFIRM_OR_BOUNCE_FEE = grams("0.0015");

