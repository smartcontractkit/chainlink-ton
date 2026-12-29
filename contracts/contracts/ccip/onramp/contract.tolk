// SPDX-License-Identifier: BUSL-1.1
import "@stdlib/exotic-cells"
import "../../lib/access/ownable_2step";
import "../../lib/utils";
import "../../lib/versioning/upgradeable"
import "../../lib/deployable/types"
import "../../lib/deployable/namespace"
import "../lib/client/sender/messages"

import "../common/types";
import "../common/cross_chain_address_validation"
import "../common/addresses"

import "../pools/lib/token_pool/types"
import "../ccipsend_executor/types"
import "../ccipsend_executor/messages"
import "../router/messages"
import "../fee_quoter/messages"
import "../fee_quoter/types"

import "events"
import "types"
import "events"
import "storage"
import "errors"
import "messages"

tolk 1.5.0

const CONTRACT_VERSION = "1.7.0-rc.1".literalSlice();

contract OnRamp {
    author: "SmartContract Chainlink Limited SEZC"
    version: "1.7.0-rc.1"
    description: "link.chain.ton.ccip.OnRamp"

    storage: OnRamp_Storage
    incomingMessages: OnRamp_InMessage | Ownable2Step_Messages
    forceAbiExport: (TVM2AnyRampMessageV1Metadata, TVM2AnyRampMessageIDData, OnRamp_GetValidatedFeeContext, OnRamp_Topic)
    thrownErrors: OnRamp_Error | Upgradeable_Error | Ownable2Step_Error
}

fun requireSupportedVersion(version: slice) {
    assert (version.bitsEqual("1.6.0".literalSlice())) throw (Upgradeable_Error.VersionMismatch);
}

fun onInternalMessage(in: InMessage) {
    val msg = lazy OnRamp_InMessage.fromSlice(in.body);
    match (msg) {
        // Permissionless
        OnRamp_GetValidatedFee => {
            onGetValidatedFee(msg, in.senderAddress)
        }
        // Sender must be the FeeQuoter
        FeeQuoter_MessageValidated => {
            val st = lazy OnRamp_Storage.load();
            val feeQuoterAddress = st.config.load().feeQuoter;
            assert (in.senderAddress == feeQuoterAddress) throw (OnRamp_Error.Unauthorized);
            onMessageValidated(msg)
        }
        // Sender must be the FeeQuoter
        FeeQuoter_MessageValidationFailed => {
            val st = lazy OnRamp_Storage.load();
            val feeQuoterAddress = st.config.load().feeQuoter;
            assert (in.senderAddress == feeQuoterAddress) throw (OnRamp_Error.Unauthorized);
            onMessageValidationFailed(msg)
        }
        // Sender must be the Router
        OnRamp_Send => {
            val st = lazy OnRamp_Storage.load();
            val ccipSend = lazy msg.msg.load();
            // validate allowlist
            val destChainConfigResult = st.destChainConfigs.get(ccipSend.destChainSelector);
            if (!destChainConfigResult.isFound) {
                // This is a config error. The Router should not be sending messages to unknown chains.
                return rejectMessage(OnRamp_Error.UnknownDestChainSelector, in.senderAddress, ccipSend.queryId, ccipSend.destChainSelector, msg.metadata.sender);
            }
            val destChainConfig = destChainConfigResult.loadValue();
            // ccipSend must be forwarded from the router
            assert (destChainConfig.router == in.senderAddress) throw (OnRamp_Error.Unauthorized);
            onSend(st, destChainConfig, msg)
        }
        // Sender must be Send Executor
        OnRamp_ExecutorRequestsLockOrBurn => {
            val st = lazy OnRamp_Storage.load();
            assert (executorAutoDeployAddress(msg.executorId).calculateAddress() == in.senderAddress) throw (OnRamp_Error.Unauthorized);
            onExecutorRequestsLockOrBurn(st, msg, in.senderAddress);
        }
        // Sender must be Send Executor
        OnRamp_ExecutorRequestsWithdraw =>  {
            val st = lazy OnRamp_Storage.load();
            assert (executorAutoDeployAddress(msg.executorId).calculateAddress() == in.senderAddress) throw (OnRamp_Error.Unauthorized);
            onExecutorRequestsWithdraw(st, msg, in.senderAddress);
        }
        // Sender must be Send Executor
        OnRamp_ExecutorReserveFee => {
            var st = lazy OnRamp_Storage.load();
            assert (executorAutoDeployAddress(msg.executorId).calculateAddress() == in.senderAddress) throw (OnRamp_Error.Unauthorized);
            onExecutorReserveFee(mutate st, msg, in.senderAddress);
            st.store();
        }
        // Sender must be Send Executor
        OnRamp_ExecutorFinishedSuccessfully => {
            var st = lazy OnRamp_Storage.load();
            assert (executorAutoDeployAddress(msg.executorId).calculateAddress() == in.senderAddress) throw (OnRamp_Error.Unauthorized);
            onExecutorFinishedSuccessfully(mutate st, msg);
            st.store();
        }
        // Sender must be Send Executor
        OnRamp_ExecutorFinishedWithError => {
            var st = lazy OnRamp_Storage.load();
            assert (executorAutoDeployAddress(msg.executorId).calculateAddress() == in.senderAddress) throw (OnRamp_Error.Unauthorized);
            onExecutorFinishedWithError(mutate st, msg);
            st.store();
        }
        // Sender must be the owner
        OnRamp_SetDynamicConfig => {
            var st = lazy OnRamp_Storage.load();
            st.ownable.requireOwner(in.senderAddress);
            onSetDynamicConfig(mutate st, msg);
            st.store();
        }
        // Sender must be the owner
        OnRamp_SetTokenAdminRegistry => {
            var st = lazy OnRamp_Storage.load();
            st.ownable.requireOwner(in.senderAddress);
            onSetTokenAdminRegistry(mutate st, msg);
            st.store();
        }
        // Sender must be the owner
        OnRamp_UpdateDestChainConfigs => {
            var st = lazy OnRamp_Storage.load();
            st.ownable.requireOwner(in.senderAddress);
            onApplyDestChainConfigUpdates(mutate st, msg.updates);
            st.store();
        }
        // Sender must be the owner
        OnRamp_UpdateAllowlists => {
            var st = lazy OnRamp_Storage.load();
            if (in.senderAddress != st.config.load().allowlistAdmin) {
                st.ownable.requireOwner(in.senderAddress);
            }
            onApplyAllowlistUpdates(mutate st, msg.updates);
            st.store();
        }
        // Permissionless
        OnRamp_WithdrawFeeTokens => {
            assert (in.valueCoins > OnRamp_Costs.WithdrawFeeTokens()) throw (OnRamp_Error.InsufficientValue);
            onWithdrawFeeTokens(msg);
        },
        // Sender must be owner
        Upgradeable_Upgrade => {
            val st = lazy OnRamp_Storage.load();
            st.ownable.requireOwner(in.senderAddress);
            onUpgrade(msg);
        }
        else => {
            // attempt to handle Ownable messages
            var st = lazy OnRamp_Storage.load();
            val handled = st.ownable.onInternalMessage(in.senderAddress, in.body);
            if (handled) {
                st.store();
                return;
            }

            // ignore empty messages, "wrong opcode" for others
            assert (in.body.isEmpty()) throw (0xFFFF)
        }
    }
}

// Forwards a validated fee request from the OnRamp to the FeeQuoter contract
// for final fee validation.
//
// sequenceDiagram
//     participant Router
//     participant OnRamp
//     participant FeeQuoter

//     Router    ->> OnRamp:    OnRamp_GetValidatedFee
//     OnRamp    ->> FeeQuoter: FeeQuoter_GetValidatedFee
//     FeeQuoter ->> OnRamp:    FeeQuoter_MessageValidated | FeeQuoter_MessageValidationFailed
fun onGetValidatedFee(msg: OnRamp_GetValidatedFee, sender: address) {
    val st = lazy OnRamp_Storage.load();
    val config = st.config.load();

    val feeQuoter = config.feeQuoter;

    val getFeeMsg = createMessage({
        bounce: BounceMode.RichBounce,
        value: 0,
        dest: feeQuoter,
        body: FeeQuoter_GetValidatedFee {
            msg: msg.ccipSend,
            context: OnRamp_GetValidatedFeeContext {
                onrampContext: sender,
                userContext: msg.context
            }.toCell(),
        }
    });

    getFeeMsg.send(SEND_MODE_CARRY_ALL_REMAINING_MESSAGE_VALUE | SEND_MODE_BOUNCE_ON_ACTION_FAIL);
}

// Handles the reply from FeeQuoter.FeeQuoter_GetValidatedFee and replies back to the original caller.
//
// sequenceDiagram
//     participant Router
//     participant OnRamp
//     participant FeeQuoter

//     Router    ->> OnRamp:    OnRamp_GetValidatedFee
//     OnRamp    ->> FeeQuoter: FeeQuoter_GetValidatedFee
//     FeeQuoter ->> OnRamp:    FeeQuoter_MessageValidated
//     OnRamp    ->> Router:    OnRamp_MessageValidated
fun onMessageValidated(msg: FeeQuoter_MessageValidated) {
    val context = OnRamp_GetValidatedFeeContext.fromCell(msg.context!);
    val userContext = context.userContext;
    val userAddress = context.onrampContext;

    val confirmation = createMessage({
        bounce: BounceMode.NoBounce,
        value: 0,
        dest: userAddress,
        body: OnRamp_MessageValidated {
            fee: msg.fee.feeTokenAmount,
            msg: msg.msg,
            context: userContext,
        }
    });

    confirmation.send(SEND_MODE_CARRY_ALL_REMAINING_MESSAGE_VALUE | SEND_MODE_BOUNCE_ON_ACTION_FAIL);
}

// Handles the reply from FeeQuoter.FeeQuoter_GetValidatedFee when FeeQuoter replies with an error
// and replies back to the original caller.
//
// sequenceDiagram
//     participant Router
//     participant OnRamp
//     participant FeeQuoter

//     Router    ->> OnRamp:    OnRamp_GetValidatedFee
//     OnRamp    ->> FeeQuoter: FeeQuoter_GetValidatedFee
//     FeeQuoter ->> OnRamp:    FeeQuoter_MessageValidationFailed
//     OnRamp    ->> Router:    OnRamp_MessageValidationFailed
fun onMessageValidationFailed(msg: FeeQuoter_MessageValidationFailed) {
    sendMessageValidationFailed(msg.context!, msg.errorCode, msg.msg);
}

/// The FeeQuoter bounced the fee query. Replies to the requester as if the FeeQuoter had failed
/// the validation, with its exit code. The context is this OnRamp's own, so it is always present.
fun onGetValidatedFeeBounced(msg: FeeQuoter_GetValidatedFee, errorCode: int32) {
    sendMessageValidationFailed(msg.context!, errorCode, msg.msg);
}

fun sendMessageValidationFailed(onrampContext: cell, errorCode: int32, ccipSend: Cell<Router_CCIPSend>) {
    val context = OnRamp_GetValidatedFeeContext.fromCell(onrampContext);

    val rejection = createMessage({
        bounce: BounceMode.NoBounce,
        value: 0,
        dest: context.onrampContext,
        body: OnRamp_MessageValidationFailed {
            errorCode,
            msg: ccipSend,
            context: context.userContext,
        }
    });

    rejection.send(SEND_MODE_CARRY_ALL_REMAINING_MESSAGE_VALUE | SEND_MODE_BOUNCE_ON_ACTION_FAIL);
}

fun generateRandomSendExecutorId(): CCIPSendExecutorId {
    random.initialize();
    return (random.uint256() >> 32) as CCIPSendExecutorId;
}

import "../../../gen/Deployable.code"
import "../../../gen/CCIPSendExecutor.code"

fun deployableCode(): cell {
    return deployableCompiledCode();
}

fun executorCode(): cell {
    return ccipSendExecutorCompiledCode();
}

fun executorAutoDeployAddress(executorId: CCIPSendExecutorId): AutoDeployAddress {
    return AutoDeployAddress {
        stateInit: ContractState {
            code: deployableCode(),
            data: NamespacedDeployableData({
                namespace: DeployableNamespace_CCIPSendExecutor,
                owner: contract.getAddress(),
                id: executorId,
            }),
        }
    }
}

/*
Handles CCIP send messages forwarded by the Router. Validates that the
destination chain configuration is enabled, enforces the optional allowlist,
and deploys a CCIPSendExecutor to perform the send, carrying remaining value.
*/
fun onSend(st: OnRamp_Storage, destChainConfig: OnRamp_DestChainConfig, payload: OnRamp_Send) {
    val msg = lazy payload.msg.load();
    if (destChainConfig.allowlistEnabled) {
        val entry = destChainConfig.allowedSenders.get(payload.metadata.sender);
        if (!entry.isFound || !entry.loadValue()) {
            return rejectMessage(OnRamp_Error.SenderNotAllowed, destChainConfig.router, msg.queryId, msg.destChainSelector, payload.metadata.sender, 0);
        }
    }
    if (msg.feeToken != null && msg.feeToken != NATIVE_GRAM) {
        return rejectMessage(OnRamp_Error.FeePaymentsWithJettonsNotSupported, destChainConfig.router, msg.queryId, msg.destChainSelector, payload.metadata.sender, 0);
    }
    val config = st.config.load();
    val staticConfig = st.staticConfig.load();
    var tokenRegistry: address? = null;
    if (!msg.tokenAmounts.empty()) {
        if (isZeroAddress(staticConfig.tokenAdminRegistry)) {
            return rejectMessage(OnRamp_Error.TokenAdminRegistryNotSet, destChainConfig.router, msg.queryId, msg.destChainSelector, payload.metadata.sender, 0);
        }
        tokenRegistry = staticConfig.tokenAdminRegistry;
    }
    val executorId = generateRandomSendExecutorId();
    val executeMsg = createMessage({
        bounce: BounceMode.RichBounce,
        value: 0,
        dest: executorAutoDeployAddress(executorId),
        body: Deployable_InitializeAndSend {
            stateInit: {
                code: executorCode(),
                data:  CCIPSendExecutor_InitialData {
                    onramp: contract.getAddress(),
                    id: executorId,
                }.toCell(),
            },
            selfMessage: {
                value: SendExecutor_Costs.Execute(),
                body: CCIPSendExecutor_Execute {
                    onrampSend: payload,
                    config: CCIPSendExecutor_Config {
                        router: destChainConfig.router,
                        feeQuoter: config.feeQuoter,
                        tokenRegistry,
                    }.toCell(),
                }.toCell(),
            },
        }
    });

    executeMsg.send(SEND_MODE_CARRY_ALL_REMAINING_MESSAGE_VALUE | SEND_MODE_BOUNCE_ON_ACTION_FAIL);

    st.store();
}

fun onExecutorRequestsLockOrBurn(st: OnRamp_Storage, msg: OnRamp_ExecutorRequestsLockOrBurn, sender: address) {
    val destChainConfig = st.destChainConfigs.mustGet(msg.destChainSelector, OnRamp_Error.UnknownDestChainSelector as int);
    val tokenAmount = msg.tokenAmount.load();
    val routerLockOrBurn = createMessage({
        bounce: BounceMode.RichBounce,
        value: 0,
        dest: destChainConfig.router,
        body: Router_LockOrBurn {
            queryId: msg.queryId,
            tokenPool: msg.tokenPool,
            request: TokenPool_LockOrBurnInV1{
                transfer: TokenPool_Transfer {
                    details: TokenPool_TransferDetails {
                        receiver: msg.receiver,
                        remoteChainSelector: msg.destChainSelector,
                        originalSender: msg.originalSender,
                        amount: tokenAmount.amount,
                        localToken: tokenAmount.token,
                    }.toCell(),
                },
            }.toCell(),
            executorAddress: sender,
            finalizationValue: OnRamp_Costs.TokenPoolFinalization(),
        }
    });
    routerLockOrBurn.send(SEND_MODE_CARRY_ALL_REMAINING_MESSAGE_VALUE | SEND_MODE_BOUNCE_ON_ACTION_FAIL);
}

fun onExecutorRequestsWithdraw(st: OnRamp_Storage, msg: OnRamp_ExecutorRequestsWithdraw, sender: address) {
    val destChainConfig = st.destChainConfigs.mustGet(msg.destChainSelector, OnRamp_Error.UnknownDestChainSelector as int);

    // chainFamilySelector comes from the FeeQuoter via the executor; the remote token
    // address is pool-supplied and untrusted, so validate it before custody moves
    // (mirrors EVM FeeQuoter.processPoolReturnData).
    try {
        processPoolReturnData(msg);
    } catch (e) {
        settleWithdrawFailure(sender, destChainConfig.router, msg.queryId, msg.destChainSelector, msg.withdrawRequest, e);
        return;
    }

    val routerWithdraw = createMessage({
        bounce: BounceMode.RichBounce,
        value: 0,
        dest: destChainConfig.router,
        body: Router_WithdrawToTokenPool {
            queryId: msg.queryId,
            destChainSelector: msg.destChainSelector,
            executor: sender,
            withdrawRequest: msg.withdrawRequest,
        }
    });
    routerWithdraw.send(SEND_MODE_CARRY_ALL_REMAINING_MESSAGE_VALUE | SEND_MODE_BOUNCE_ON_ACTION_FAIL);
}

/// Reports a bounced Router_LockOrBurn to the executor that requested it, so the executor exits
/// with an error and releases the fee reservation.
///
/// @dev Other bounces are ignored: legacy (256-bit) bounces of
///      Deployable_InitializeAndSend and OnRamp_ExecutorFeeReserved carry no context to act on.
fun onBouncedMessage(in: InMessageBounced) {
    if (in.bouncedBody.preloadUint(32) == 0xffffffff) {
        return onLegacyBounce(in.bouncedBody);
    }
    val rich = lazy RichBounceBody.fromSlice(in.bouncedBody);
    val bounced = lazy OnRamp_RichBouncedMessage.fromCell(rich.originalBody);
    match (bounced) {
        FeeQuoter_GetValidatedFee => {
            onGetValidatedFeeBounced(bounced, rich.exitCode);
        }
        Deployable_InitializeAndSend => {
            onExecutorDeployBounced(bounced, rich.exitCode);
        }
        Router_LockOrBurn => {
            sendLockOrBurnFailed(bounced.executorAddress, bounced.tokenPool, bounced.queryId, rich.exitCode);
        }
        Router_WithdrawToTokenPool => {
            settleWithdrawFailure(bounced.executor, in.senderAddress, bounced.queryId, bounced.destChainSelector, bounced.withdrawRequest, rich.exitCode);
        }
        else => {
            return;
        }
    }
}

/// The only legacy (256-bit) bounce OnRamp expects is the fee-aggregator withdrawal's, whose body
/// is empty: its value is back in the balance, so there is nothing else to do. Every other send
/// is RichBounce or NoBounce.
fun onLegacyBounce(bouncedBody: slice) {
    val originalBody = bouncedBody.skipBouncedPrefix();
    assert (originalBody.isEmpty()) throw (OnRamp_Error.UnhandledLegacyBounce);
}

/// The executor deployment bounced, so nothing was reserved and no executor exists. Rejects the
/// send through the lane's Router, forwarding the returned value to the user with the NACK.
fun onExecutorDeployBounced(msg: Deployable_InitializeAndSend, errorCode: int32) {
    val execute = lazy CCIPSendExecutor_Execute.fromCell(msg.selfMessage.body);
    val ccipSend = lazy execute.onrampSend.msg.load();
    val config = lazy execute.config.load();
    rejectMessage(errorCode, config.router, ccipSend.queryId, ccipSend.destChainSelector, execute.onrampSend.metadata.sender);
}

fun sendLockOrBurnFailed(executor: address, tokenPool: address, queryId: uint64, errorCode: int32) {
    val failed = createMessage({
        bounce: BounceMode.NoBounce,
        value: 0,
        dest: executor,
        body: Router_LockOrBurnFailed { queryId, tokenPool, errorCode },
    });
    failed.send(SEND_MODE_CARRY_ALL_REMAINING_MESSAGE_VALUE | SEND_MODE_BOUNCE_ON_ACTION_FAIL);
}

/// Settles a pre-custody withdraw failure. The executor is notified directly; the pool refund is
/// a separate best-effort request through the Router, which is the only contract the pool accepts
/// the refund-only notification from. The inbound message value funds both sends.
fun settleWithdrawFailure(
    executor: address,
    router: address,
    queryId: uint64,
    destChainSelector: uint64,
    withdrawRequestCell: Cell<Router_WithdrawRequest>,
    errorCode: int32,
) {
    val withdrawRequest = lazy withdrawRequestCell.load();

    reserveGramsOnBalance(0, RESERVE_MODE_INCREASE_BY_ORIGINAL_BALANCE | RESERVE_MODE_BOUNCE_ON_ACTION_FAIL);
    requestTokenPoolRefund(router, queryId, destChainSelector, withdrawRequestCell);

    val executorFailure = createMessage({
        bounce: BounceMode.NoBounce,
        value: 0,
        dest: executor,
        body: Router_LockOrBurnWithdrawFailed {
            queryId,
            tokenPool: withdrawRequest.tokenPool,
            errorCode,
        },
    });
    executorFailure.send(SEND_MODE_CARRY_ALL_BALANCE | SEND_MODE_BOUNCE_ON_ACTION_FAIL);
}

/// Asks the Router to relay a refund-only notification to the pool of a withdraw that never ran,
/// so the pool reinstates the outbound rate limit it consumed at admission. Best effort: a failed
/// send must not block the executor's settlement. The caller's settlement keeps the OnRamp's
/// original balance, so the inbound value pays for it.
fun requestTokenPoolRefund(
    router: address,
    queryId: uint64,
    destChainSelector: uint64,
    withdrawRequestCell: Cell<Router_WithdrawRequest>,
) {
    val withdrawRequest = lazy withdrawRequestCell.load();
    val refund = createMessage({
        bounce: BounceMode.NoBounce,
        value: Router_Costs.tokenPoolRefund(),
        dest: router,
        body: Router_LockOrBurnWithdrawFailedForwardTP {
            queryId,
            destChainSelector,
            tokenPool: withdrawRequest.tokenPool,
            forwardPayload: withdrawRequest.forwardPayload,
        },
    });
    refund.send(SEND_MODE_IGNORE_ERRORS);
}

fun processPoolReturnData(msg: OnRamp_ExecutorRequestsWithdraw) {
    val withdrawRequest = lazy msg.withdrawRequest.load();
    val prepared = lazy withdrawRequest.forwardPayload.load().prepared.load();
    val out = prepared.out;
    // Canonical check rejects library cells, which plain parsing would resolve to their contents.
    val (destPoolDataLen, snakeErr) = out.destPoolData.canonicalByteSnakeSafe();
    assert (snakeErr == 0) throw (OnRamp_Error.InvalidSourceTokenData);
    assert (destPoolDataLen <= msg.destBytesOverhead) throw (OnRamp_Error.SourceTokenDataTooLarge);
    // `beginParseSpecial` does not resolve library cells; plain parsing would resolve a published
    // library reference to its contents, letting an exotic cell masquerade as a valid address.
    val (_, isExotic) = (out.destTokenAddress as cell).beginParseSpecial();
    assert (!isExotic) throw (OnRamp_Error.InvalidDestTokenAddress);
    try {
        validateDestFamilyAddress(msg.chainFamilySelector, out.destTokenAddress.load(), false);
    } catch {
        throw OnRamp_Error.InvalidDestTokenAddress;
    }
}

/*
Stores the validated fee before the executor begins any token work. Reserving
against the original balance leaves the fee on the OnRamp while carrying the
request's extra TON back to the executor for the remaining execution steps.
*/
fun onExecutorReserveFee(mutate st: OnRamp_Storage, msg: OnRamp_ExecutorReserveFee, sendExecutor: address) {
    st.pendingFeeReservations = st.pendingFeeReservations + msg.fee;

    reserveGramsOnBalance(msg.fee, RESERVE_MODE_INCREASE_BY_ORIGINAL_BALANCE | RESERVE_MODE_BOUNCE_ON_ACTION_FAIL);
    val confirmation = createMessage({
        bounce: BounceMode.NoBounce,
        value: 0,
        dest: sendExecutor,
        body: OnRamp_ExecutorFeeReserved {
            executorId: msg.executorId,
        },
    });
    // SAFETY: reserveGramsOnBalance ensures that the necessary funds are reserved before sending the confirmation message.
    confirmation.send(SEND_MODE_CARRY_ALL_BALANCE | SEND_MODE_BOUNCE_ON_ACTION_FAIL);
}

/*
Handles successful completion of a CCIPSendExecutor. Assigns a new sequence
number and notifies the Router of the successful send.
*/
fun onExecutorFinishedSuccessfully(mutate st: OnRamp_Storage, msg: OnRamp_ExecutorFinishedSuccessfully) {
    val ccipsend: Router_CCIPSend = msg.msg.load();
    val metadata = msg.metadata;

    // validate user transferred enough value
    // else refund and notify

    var destChainConfig = st.destChainConfigs.mustGet(ccipsend.destChainSelector, OnRamp_Error.UnknownDestChainSelector);

    // assign sequence number, we can't do this sooner since the message might fail validation/getFee
    destChainConfig.sequenceNumber = destChainConfig.sequenceNumber + 1;
    st.destChainConfigs.set(ccipsend.destChainSelector, destChainConfig);
    assert (st.pendingFeeReservations >= msg.fee.feeTokenAmount) throw (OnRamp_Error.PendingFeeReservationsUnderflow);  
    st.pendingFeeReservations = st.pendingFeeReservations - msg.fee.feeTokenAmount;  

    var rampMessage = TVM2AnyRampMessage {
        header: RampMessageHeader {
            messageId: 0, // populated after hashing
            sourceChainSelector: st.staticConfig.load().chainSelector,
            destChainSelector: ccipsend.destChainSelector,
            sequenceNumber: destChainConfig.sequenceNumber,
            // Only bump nonce for messages that specify allowOutOfOrderExecution == false. Otherwise, we may block ordered
            // message nonces, which is not what we want.
            nonce: 0,
        },
        sender: metadata.sender,
        body: TVM2AnyRampMessageBody {
            receiver: ccipsend.receiver.toCell(),
            data: ccipsend.data,
            extraArgs: ccipsend.extraArgs,
            // Empty when the send carries no token transfer; a one-item
            // SnakedCell<TVM2AnyTokenTransfer> when it does (the current flow supports a
            // single token transfer).
            tokenTransfer: buildTVM2AnyTokenTransfer(msg.tokenTransfer),
            feeToken: ccipsend.feeToken!, // guaranteed to be non-null by this point
            feeTokenAmount: msg.fee.feeTokenAmount,
        }.toCell(),
        feeValueJuels: msg.fee.feeValueJuels,
    };

    // Metadata hash preimage to ensure global uniqueness, ensuring 2 identical messages sent to 2 different lanes
    // will have a distinct hash.
    val metadataHash = TVM2AnyRampMessageV1Metadata {
        sourceChainSelector: st.staticConfig.load().chainSelector,
        destChainSelector: ccipsend.destChainSelector,
        onRamp: contract.getAddress(),
    }.toCell().hash();

    rampMessage.header.messageId = rampMessage.generateMessageId(metadataHash);

    // The emit's forward fee is charged from the contract's balance, not from the
    // inbound message value. Since the balance now holds the reserved fee, an
    // unguarded emit would slowly drain it. Reserve the original balance so the
    // emit and the confirmation below are paid from the inbound value only.
    reserveGramsOnBalance(0, RESERVE_MODE_INCREASE_BY_ORIGINAL_BALANCE | RESERVE_MODE_BOUNCE_ON_ACTION_FAIL);

    emit(CCIP_MESSAGE_SENT_TOPIC, CCIPMessageSent { message: rampMessage });

    val confirmation = createMessage({
        bounce: BounceMode.NoBounce,
        value: 0,
        dest: destChainConfig.router,
        body: Router_MessageSent {
            queryId: ccipsend.queryId,
            messageId: rampMessage.header.messageId,
            destChainSelector: ccipsend.destChainSelector,
            sender: metadata.sender,
        },
    });
    // SAFETY: reserveGramsOnBalance above keeps the original balance (including the
    // reserved fee) intact; only the inbound value in excess of it is forwarded.
    confirmation.send(SEND_MODE_CARRY_ALL_BALANCE | SEND_MODE_BOUNCE_ON_ACTION_FAIL);
}

/*
Handles execution failures reported by a CCIPSendExecutor. Forwards a
Router_MessageRejected notification to the Router on the destination chain
with error details for tracking and recovery.

The failed send's fee reservation is released and refunded to the Router.
*/
fun onExecutorFinishedWithError(mutate st: OnRamp_Storage, msg: OnRamp_ExecutorFinishedWithError) {
    val router = st.destChainConfigs.mustGet(msg.destChainSelector, OnRamp_Error.UnknownDestChainSelector).router;
    val refund = msg.refund.loadOpt().unwrapOr(0); // No fee charged if refund is not present

    // Release this send's reservation: the fee is about to leave the contract.
    // Saturating: a report for a fee that was never reserved must not underflow
    // the counter (which would inflate the spendable balance).
    st.pendingFeeReservations = max(st.pendingFeeReservations - refund, 0);

    if (msg.failedWithdraw != null) {
        requestTokenPoolRefund(router, msg.queryId, msg.destChainSelector, msg.failedWithdraw);
    }
    rejectMessage(msg.errorCode, router, msg.queryId, msg.destChainSelector, msg.sender, refund);
}

/// Rejects the send through the lane's Router. The OnRamp keeps its original balance minus
/// `refund`, a charged fee already held here; the NACK carries the rest, so the inbound value
/// pays for any message sent earlier in the same transaction.
fun rejectMessage(errorCode: int32, router: address, queryId: uint64, destChainSelector: uint64, sender: address, refund: coins = 0) {
    reserveGramsOnBalance(refund, RESERVE_MODE_INCREASE_BY_ORIGINAL_BALANCE | RESERVE_MODE_NEGATE_AMOUNT | RESERVE_MODE_BOUNCE_ON_ACTION_FAIL);
    val errorMsg = createMessage({
        bounce: BounceMode.NoBounce,
        value: 0,
        dest: router,
        body: Router_MessageRejected {
            queryId,
            destChainSelector,
            sender,
            errorCode,
        },
    });
    // SAFETY: reserveGramsOnBalance above keeps the original balance (including the
    // reserved fee) intact; only the inbound value in excess of it is forwarded.
    errorMsg.send(SEND_MODE_CARRY_ALL_BALANCE | SEND_MODE_BOUNCE_ON_ACTION_FAIL);
}

/*
Sets the dynamic configuration for the OnRamp contract and emits an update
event. Updates are stored directly from the provided message payload.
Only the owner is authorized to call this function.
*/
fun onSetDynamicConfig(mutate st: OnRamp_Storage, msg: OnRamp_SetDynamicConfig) {
    st.config = msg.config.toCell();

    emit(
        CONFIG_SET_TOPIC,
        ConfigSet {
            chainSelector: st.staticConfig.load().chainSelector,
            dynamicConfig: msg.config,
        }
    )
}

fun onSetTokenAdminRegistry(mutate st: OnRamp_Storage, msg: OnRamp_SetTokenAdminRegistry) {
    var staticConfig = st.staticConfig.load();
    assert(isZeroAddress(staticConfig.tokenAdminRegistry), OnRamp_Error.TokenAdminRegistryAlreadySet);
    assert(!isZeroAddress(msg.tokenAdminRegistry), OnRamp_Error.InvalidConfig);
    staticConfig.tokenAdminRegistry = msg.tokenAdminRegistry;
    st.staticConfig = staticConfig.toCell();
}


/*
Applies destination chain configuration updates by creating new configurations or updating
existing ones. Only the owner is authorized to call this function.
*/
fun onApplyDestChainConfigUpdates(mutate st: OnRamp_Storage, updates: SnakedCell<OnRampUpdateDestChainConfig>) {
    var iter = updates.iter();

    while (!iter.empty()) {
        val update = iter.next();
        // create or update entries
        var config: OnRamp_DestChainConfig;
        val entry = st.destChainConfigs.get(update.destChainSelector);
        if (entry.isFound) {
            config = entry.loadValue();
            config.router = update.router;
            config.allowlistEnabled = update.allowlistEnabled;
            st.destChainConfigs.replaceIfExists(update.destChainSelector, config);
        } else {
            config = OnRamp_DestChainConfig {
                router: update.router,
                sequenceNumber: 0,
                allowlistEnabled: update.allowlistEnabled,
                allowedSenders: [],
            };
            st.destChainConfigs.set(update.destChainSelector, config);
            emit(DEST_CHAIN_SELECTOR_ADDED_TOPIC, DestChainSelectorAdded {
                destChainSelector: update.destChainSelector
            });
        }
        emit(DEST_CHAIN_CONFIG_UPDATED_TOPIC, DestChainConfigUpdated {
            destChainSelector: update.destChainSelector,
            destChainConfig: config,
        });
    }
}

/*
Applies allowlist updates for destination chain configurations in the
OnRamp contract. Adds or removes sender addresses from each chain’s
allowedSenders map. Only the owner is authorized to call this function.
*/
fun onApplyAllowlistUpdates(mutate st: OnRamp_Storage, updates: SnakedCell<UpdateAllowlist>) {
    var iter = updates.iter();

    while (!iter.empty()) {
        val update = iter.next();

        var config = st.destChainConfigs.mustGet(update.destChainSelector, OnRamp_Error.UnknownDestChainSelector);

        var iterAdd = update.add.iter();
        while (!iterAdd.empty()) {
            val sender = iterAdd.next();
            config.allowedSenders.set(sender, true);
        }

        var iterRemove = update.remove.iter();
        while (!iterRemove.empty()) {
            val sender = iterRemove.next();
            config.allowedSenders.delete(sender);
        }

        st.destChainConfigs.set(update.destChainSelector, config);
    }
}

/*
Handles contract upgrade requests using the Upgradeable pattern. Invokes the
upgrade process with the current migrate function and version metadata.
*/
fun onUpgrade(msg: Upgradeable_Upgrade) {
    Upgradeable{ migrate, version}.upgrade(msg);
}

fun onWithdrawFeeTokens(msg: OnRamp_WithdrawFeeTokens) {
    val feeTokens = msg.feeTokens.iter();
    // We do not support fee payments in tokens yet, so we only withdraw TON coins for now.
    // This will change in future versions.
    assert (feeTokens.empty()) throw (OnRamp_Error.UnknownToken);
    val st = lazy OnRamp_Storage.load();
    val config = st.config.load();

    // Keep the static reserve AND the fees reserved for in-flight executors:
    // those are committed and must not be paid out to the aggregator.
    reserveGramsOnBalance(config.reserve + st.pendingFeeReservations, RESERVE_MODE_AT_MOST | RESERVE_MODE_BOUNCE_ON_ACTION_FAIL);

    val withdrawMsg = createMessage({
        bounce: BounceMode.Only256BitsOfBody,
        value: 0,
        dest: config.feeAggregator,
        body: createEmptyCell(),
    });
    withdrawMsg.send(SEND_MODE_CARRY_ALL_BALANCE | SEND_MODE_BOUNCE_ON_ACTION_FAIL);
}

get fun isChainSupported(destChainSelector: uint64): bool {
    val st = lazy OnRamp_Storage.load();
    val entry = st.destChainConfigs.get(destChainSelector);
    return entry.isFound;
}

get fun expectedNextSequenceNumber(destChainSelector: uint64): uint64 {
    val st = lazy OnRamp_Storage.load();
    val config = st.destChainConfigs.mustGet(destChainSelector,OnRamp_Error.UnknownDestChainSelector);
    return config.sequenceNumber + 1;
}

get fun staticConfig(): OnRamp_StaticConfig {
    val st = lazy OnRamp_Storage.load();
    return st.staticConfig.load();
}

get fun dynamicConfig(): OnRamp_DynamicConfig {
    val st = lazy OnRamp_Storage.load();
    return st.config.load()
}

get fun destChainConfig(destChainSelector: uint64): OnRamp_DestChainConfig {
    val st = lazy OnRamp_Storage.load();
    return st.destChainConfigs.mustGet(destChainSelector,OnRamp_Error.UnknownDestChainSelector);
}

// We are taking destChainSelector as param to enable future per-destination feeQuoters
get fun feeQuoter(_destChainSelector: int): address {
    val st = lazy OnRamp_Storage.load();
    val config = st.config.load();
    return config.feeQuoter;
}

// vec<address>
get fun allowedSendersList(destChainSelector: uint64): lisp_list<address> {
    val st = lazy OnRamp_Storage.load();
    val config = st.destChainConfigs.mustGet(destChainSelector,OnRamp_Error.UnknownDestChainSelector);
    val allowedSenders = config.allowedSenders;

    return keysLispList(allowedSenders);
}

get fun destChainSelectors(): lisp_list<uint64> {
    val st = lazy OnRamp_Storage.load();
    val d = st.destChainConfigs;
    return keysLispList(d);
}

/// Gets the current owner of the contract.
get fun owner(): address {
    val st = lazy OnRamp_Storage.load();
    return st.ownable.get_owner();
}

/// Gets the pending owner of the contract, if any.
get fun pendingOwner(): address? {
    val st = lazy OnRamp_Storage.load();
    return st.ownable.get_pendingOwner();
}

get fun sendExecutorCode(): cell {
    return executorCode();
}

get fun sendExecutorCodeHash(): uint256 {
    return executorCode().hash();
}

get fun typeAndVersion(): (slice, slice) {
    return (OnRamp_FACILITY_NAME.literalSlice(), CONTRACT_VERSION);
}

get fun facilityId(): uint16  {
    return OnRamp_FACILITY_ID;
}

get fun errorCode(local: uint16): uint16 {
    return getErrorCode(OnRamp_FACILITY_NAME.crc32(), local);
}

get fun reserve(): coins {
    val st = lazy OnRamp_Storage.load();
    val config = st.config.load();
    return config.reserve;
}

// Total fees currently reserved for in-flight send executors. Committed to the
// balance: excluded from withdrawals until the executor reports success or error.
get fun pendingFeeReservations(): coins {
    val st = lazy OnRamp_Storage.load();
    return st.pendingFeeReservations;
}

@method_id(1000)
fun migrate(storage: cell, version: slice): cell {
    requireSupportedVersion(version);
    val old = OnRamp_Storage_V1_6_0.fromCell(storage);
    return OnRamp_Storage {
        id: old.id,
        ownable: old.ownable,
        staticConfig: OnRamp_StaticConfig {
            chainSelector: old.chainSelector,
            // 1.6.x had no registry; the owner sets it once via OnRamp_SetTokenAdminRegistry.
            tokenAdminRegistry: ZERO_ADDRESS,
        }.toCell(),
        config: old.config,
        destChainConfigs: old.destChainConfigs,
        pendingFeeReservations: 0,
    }.toCell();
}

// Persisted layout of the 1.6.0 OnRamp shipped in releases 1.6.0 through 1.6.3.
// Executor code is now compiled into OnRamp, so the code cells are dropped.
struct OnRamp_Storage_V1_6_0 {
    id: uint32;
    ownable: Ownable2Step;
    chainSelector: uint64;
    config: Cell<OnRamp_DynamicConfig>;
    destChainConfigs: map<uint64, OnRamp_DestChainConfig> = [];
    executor: ExecutorDeployment_V1_6_0;
}

struct ExecutorDeployment_V1_6_0 {
    deployableCode: cell;
    executorCode: cell;
}

@method_id(1001)
fun version(): slice { return CONTRACT_VERSION; }
