// SPDX-License-Identifier: BUSL-1.1
import "@stdlib/gas-payments"

import "../../lib/utils"
import "../../lib/jetton/messages"
import "../../lib/jetton/forward_payload_wrap"
import "../lib/client/common/types"

import "../offramp/types"
import "../offramp/messages"
import "../token_admin_registry/messages"
import "../pools/lib/token_pool/messages"
import "../pools/lib/token_pool/types"
import "../accounts/deposit/messages"
import "../common/types"

import "storage"
import "messages"
import "types"
import "errors"

tolk 1.5.0

const CONTRACT_VERSION = "1.7.0".literalSlice();

contract ReceiveExecutor {
    author: "SmartContract Chainlink Limited SEZC"
    version: "1.7.0"
    description: "link.chain.ton.ccip.ReceiveExecutor"

    storage: ReceiveExecutor_Storage
    incomingMessages: ReceiveExecutor_InMessage
    thrownErrors: ReceiveExecutor_Error | Utils_Error
    forceAbiExport: ReceiveExecutor_FailureErrors
}

fun onInternalMessage(in: InMessage) {
    val msg = lazy ReceiveExecutor_InMessage.fromSlice(in.body);
    match (msg) {
        // Sender must be the owner (OffRamp)
        ReceiveExecutor_InitExecute => {
            var st = ReceiveExecutor_Storage.load();
            assert (in.senderAddress == st.owner) throw (ReceiveExecutor_Error.Unauthorized);
            onInitExecute(mutate st, msg, in.valueCoins);
            st.store();
        }
        // Sender must be the owner (OffRamp)
        ReceiveExecutor_CCIPReceiveConfirm => {
            var st = ReceiveExecutor_Storage.load();
            assert (in.senderAddress == st.owner) throw (ReceiveExecutor_Error.Unauthorized);
            assert (st.state.messageExecution == ReceiveExecutor_MessageExecutionState.Execute) throw (ReceiveExecutor_Error.UpdatingStateOfNonExecutedMessage);
            onCCIPReceiveConfirm(mutate st, msg);
            st.store();
        }
        // Sender must be the TokenAdminRegistry
        TokenAdminRegistry_TokenInfo => {
            var st = ReceiveExecutor_Storage.load();
            val ttInfo = st.state.tokenTransfer.loadOpt();
            assert (ttInfo != null && ttInfo.state is ReceiveExecutor_TokenTransferState_TokenAdminRegistryQuery) throw (ReceiveExecutor_Error.TokenAdminRegistryUnexpectedResponse);
            assert (in.senderAddress == ttInfo.tokenAdminRegistry) throw (ReceiveExecutor_Error.Unauthorized);
            assert (msg.token == ttInfo.transfer.load().token) throw (ReceiveExecutor_Error.TokenAdminRegistryUnexpectedResponse);
            onTokenAdminRegistryResponse(mutate st, msg, ttInfo);
            st.store();
        }
        // Sender must be the TokenAdminRegistry
        TokenAdminRegistry_GetTokenInfoFailed => {
            var st = ReceiveExecutor_Storage.load();
            val ttInfo = st.state.tokenTransfer.loadOpt();
            assert (ttInfo != null && ttInfo.state is ReceiveExecutor_TokenTransferState_TokenAdminRegistryQuery) throw (ReceiveExecutor_Error.TokenAdminRegistryUnexpectedResponse);
            assert (in.senderAddress == ttInfo.tokenAdminRegistry) throw (ReceiveExecutor_Error.Unauthorized);
            assert (msg.token == ttInfo.transfer.load().token) throw (ReceiveExecutor_Error.TokenAdminRegistryUnexpectedResponse);
            onTokenNotEnabled(mutate st, ttInfo);
            st.store();
        }
        // Permissionless: only notifications forwarded by the receiver's deposit account for a
        // transfer started by the expected initiator are matched, anything else is ignored.
        DepositAccount_ForwardNotification => {
            onDepositAccountNotification(in.senderAddress, msg);
        }
        // Sender must be the TokenPool
        TokenPool_ReleaseOrMintFailure => {
            var st = ReceiveExecutor_Storage.load();
            val ttInfo = st.state.tokenTransfer.loadOpt();
            assert (ttInfo != null && ttInfo.state is ReceiveExecutor_TokenTransferState_ReleaseOrMint) throw (ReceiveExecutor_Error.TokenPoolUnexpectedResponse);
            // Only the pool selected for this message may report a failure.
            assert (in.senderAddress == ttInfo.state.tokenPool) throw (ReceiveExecutor_Error.Unauthorized);
            // TokenPool returns a small remainder of the destGasAmount set
            setGasLimitToMaximum();
            onReleaseOrMintFailure(mutate st, ttInfo, ttInfo.state, msg.errorCode);
            st.store();
        }
        // Only the pool that delivered this transfer may return its remaining value.
        TokenPool_ReleaseOrMintFinalized => {
            val st = lazy ReceiveExecutor_Storage.load();
            val ttInfo = st.state.tokenTransfer.loadOpt();
            assert (ttInfo != null && ttInfo.state is ReceiveExecutor_TokenTransferState_Success)
                throw (ReceiveExecutor_Error.TokenPoolUnexpectedResponse);
            assert (in.senderAddress == ttInfo.state.tokenPool) throw (ReceiveExecutor_Error.Unauthorized);
            val forwardToOffRamp = createMessage({
                bounce: BounceMode.NoBounce,
                value: 0,
                dest: st.owner,
                body: createEmptyCell(),
            });
            forwardToOffRamp.send(SEND_MODE_CARRY_ALL_REMAINING_MESSAGE_VALUE | SEND_MODE_BOUNCE_ON_ACTION_FAIL);
        }
        // Passive excess return from a release/mint jetton wallet. Retain it in the executor;
        // the finalization message carries the remaining balance to the OffRamp.
        ReturnExcessesBack => {}
        // The Router's unused RouteMessage handling budget, returned via the OffRamp. Retain it
        // in the executor; the finalization message carries the remaining balance to the OffRamp.
        OffRamp_ReturnExcessToExecutor => {}
        // Sender must be the owner (OffRamp)
        ReceiveExecutor_ReleaseOrMintFailed => {
            var st = ReceiveExecutor_Storage.load();
            assert (in.senderAddress == st.owner) throw (ReceiveExecutor_Error.Unauthorized);
            val ttInfo = st.state.tokenTransfer.loadOpt();
            assert (ttInfo != null && ttInfo.state is ReceiveExecutor_TokenTransferState_ReleaseOrMint) throw (ReceiveExecutor_Error.TokenPoolUnexpectedResponse);
            onReleaseOrMintFailure(mutate st, ttInfo, ttInfo.state, msg.errorCode);
            st.store();
        }
        // Sender must be the owner (OffRamp)
        ReceiveExecutor_CCIPReceiveFailed => {
            var st = ReceiveExecutor_Storage.load();
            assert (in.senderAddress == st.owner) throw (ReceiveExecutor_Error.Unauthorized);
            assert (st.state.messageExecution == ReceiveExecutor_MessageExecutionState.Execute) throw (ReceiveExecutor_Error.UpdatingStateOfNonExecutedMessage);
            onCCIPReceiveBounced(mutate st, msg);
            st.store();
        }
        else => {
            // ignore empty messages, "wrong opcode" for others
            assert (in.body.isEmpty()) throw (0xFFFF)
        }
    }
}

// A bounced request fails the execution so it can be retried: the retry restarts from the step
// that bounced. The final reports to the OffRamp are sent NoBounce, so every bounce is rich.
// A request is in flight only while the state names its step, and a retry is refused meanwhile,
// so each arm throws if the state does not match, like the inbound failure arms.
fun onBouncedMessage(in: InMessageBounced) {
    assert (in.bouncedBody.preloadUint(32) == 0xfffffffe) throw (ReceiveExecutor_Error.UnhandledLegacyBounce);
    val rich = lazy RichBounceBody.fromSlice(in.bouncedBody);
    val bounced = lazy ReceiveExecutor_BouncedMessage.fromCell(rich.originalBody);
    var st = ReceiveExecutor_Storage.load();
    match (bounced) {
        TokenAdminRegistry_GetTokenInfo => {
            onGetTokenInfoBounced(mutate st, rich.exitCode);
        }
        OffRamp_ReleaseOrMint => {
            onReleaseOrMintRequestBounced(mutate st, rich.exitCode);
        }
        OffRamp_DispatchValidated => {
            onDispatchValidatedBounced(mutate st, rich.exitCode);
        }
    }
    st.store();
}

/// The token admin registry did not answer. The retry restarts from the registry query.
fun onGetTokenInfoBounced(mutate st: ReceiveExecutor_Storage, errorCode: int32) {
    var ttInfo = st.state.tokenTransfer.loadOpt();
    assert (ttInfo != null && ttInfo.state is ReceiveExecutor_TokenTransferState_TokenAdminRegistryQuery) throw (ReceiveExecutor_Error.TokenAdminRegistryUnexpectedResponse);
    ttInfo.state = ReceiveExecutor_TokenTransferState_TokenAdminRegistryQueryFailed {};
    st.state.tokenTransfer = ttInfo.toCell();
    val message = lazy st.message.load();
    endExecutionWithFailure(st, message.header, errorCode);
}

/// The OffRamp rejected the release-or-mint request, so nothing reached the Router or the pool.
/// Fails the transfer as a pool failure would; the retry restarts from the registry query.
fun onReleaseOrMintRequestBounced(mutate st: ReceiveExecutor_Storage, errorCode: int32) {
    val ttInfo = st.state.tokenTransfer.loadOpt();
    assert (ttInfo != null && ttInfo.state is ReceiveExecutor_TokenTransferState_ReleaseOrMint) throw (ReceiveExecutor_Error.TokenPoolUnexpectedResponse);
    onReleaseOrMintFailure(mutate st, ttInfo, ttInfo.state, errorCode);
}

/// The OffRamp rejected the dispatch, so the receiver was never called. Fails the execution as a
/// receiver failure would; the retry dispatches again.
fun onDispatchValidatedBounced(mutate st: ReceiveExecutor_Storage, errorCode: int32) {
    assert (st.state.messageExecution == ReceiveExecutor_MessageExecutionState.Execute) throw (ReceiveExecutor_Error.UpdatingStateOfNonExecutedMessage);
    st.state.messageExecution = ReceiveExecutor_MessageExecutionState.ExecuteFailed;
    val message = lazy st.message.load();
    endExecutionWithFailure(st, message.header, errorCode);
}

// onInitExecute is called by the OffRamp to initiate the execution of a message in the ReceiveExecutor.
//
// @param value: The value sent with the message, which should be enough to cover the gas costs for the execution and any token transfers.
fun onInitExecute(mutate st: ReceiveExecutor_Storage, msg: ReceiveExecutor_InitExecute, value: coins) {
    val message = lazy st.message.load();

    st.state.queryId = msg.queryId;
    st.state.effectiveGasLimit = msg.effectiveGasLimit;
    st.state.excesses = msg.excesses;

    // Gas guards: the value must cover the execution, plus the token transfer's destGasAmount when
    // there is one. Both failures end the execution the same way.
    try {
        assert (value >= st.state.effectiveGasLimit + ReceiveExecutor_Costs.initExec(false)) throw (0);
        if (msg.tokenTransfer != null) { // Message has token transfer
            val transfer = lazy msg.tokenTransfer.load().transfer.load();
            assert (value >= st.state.effectiveGasLimit + transfer.destGasAmount + ReceiveExecutor_Costs.initExec(true)) throw (0);
        }
    } catch {
        return endExecutionWithFailure(st, message.header, 0);
    }

    if (msg.tokenTransfer != null) { // Message has token transfer
        val tokenTransfer = lazy msg.tokenTransfer.load();
        var ttInfo = st.state.tokenTransfer.loadOpt();
        ttInfo = ttInfo.init(tokenTransfer.transfer, tokenTransfer.tokenAdminRegistry, tokenTransfer.receiverAccount, tokenTransfer.offchainTokenData);

        if (ttInfo.state !is ReceiveExecutor_TokenTransferState_Success) {
            return match (ttInfo.state) {
                ReceiveExecutor_TokenTransferState_Untouched => queryTokenAdminRegistry(mutate st, ttInfo),
                ReceiveExecutor_TokenTransferState_TokenAdminRegistryQueryFailed => queryTokenAdminRegistry(mutate st, ttInfo),
                // Re-query so a pool re-pointed in the TokenAdminRegistry since the failed attempt is used.
                ReceiveExecutor_TokenTransferState_ReleaseOrMintFailed => queryTokenAdminRegistry(mutate st, ttInfo),
                ReceiveExecutor_TokenTransferState_TokenAdminRegistryQuery => throw ReceiveExecutor_Error.ExecutionAlreadyInProgress,
                ReceiveExecutor_TokenTransferState_ReleaseOrMint => throw ReceiveExecutor_Error.ExecutionAlreadyInProgress,
            }
        }
    }
    match (st.state.messageExecution) {
        ReceiveExecutor_MessageExecutionState.Untouched => execute(mutate st),
        ReceiveExecutor_MessageExecutionState.Execute => throw ReceiveExecutor_Error.ExecutionAlreadyInProgress,
        ReceiveExecutor_MessageExecutionState.ExecuteFailed => execute(mutate st),
        ReceiveExecutor_MessageExecutionState.Success =>  throw ReceiveExecutor_Error.MessageAlreadyExecuted,
    }
}

fun queryTokenAdminRegistry(mutate st: ReceiveExecutor_Storage, ttInfo: ReceiveExecutor_TokenTransferInfo) {
    ttInfo.state = ReceiveExecutor_TokenTransferState_TokenAdminRegistryQuery {};
    st.state.tokenTransfer = ttInfo.toCell();
    val tokenInfoQuery = createMessage(
        {
            bounce: BounceMode.RichBounce,
            value: TokenAdminRegistry_GetTokenInfo.cost(),
            dest: ttInfo.tokenAdminRegistry,
            body: TokenAdminRegistry_GetTokenInfo {
                queryId: 0,
                token: ttInfo.transfer.load().token,
            }
        }
    );
    tokenInfoQuery.send(SEND_MODE_PAY_FEES_SEPARATELY | SEND_MODE_BOUNCE_ON_ACTION_FAIL);
}

fun onTokenAdminRegistryResponse(mutate st: ReceiveExecutor_Storage, msg: TokenAdminRegistry_TokenInfo, ttInfo: ReceiveExecutor_TokenTransferInfo) {
    if (msg.poolInfo == null) {
        return onTokenNotEnabled(mutate st, ttInfo);
    }

    val poolInfo = msg.poolInfo.load();
    // The source's destGasAmount must fund the pool's release admission.
    if (ttInfo.transfer.load().destGasAmount < poolInfo.admission.load().releaseOrMint) {
        return onTARQueryFailed(mutate st, ttInfo, ReceiveExecutor_FailureErrors.TokenAdmissionNotMet as int32);
    }

    val transferInitiator = poolInfo.transferInitiator == null
        ? null
        : poolInfo.transferInitiator.toCell();
    releaseOrMint(mutate st, ttInfo, poolInfo.tokenPool, transferInitiator);
}

fun onTARQueryFailed(mutate st: ReceiveExecutor_Storage, ttInfo: ReceiveExecutor_TokenTransferInfo, errorCode: int32) {
    val rampMsg = lazy st.message.load();
    ttInfo.state = ReceiveExecutor_TokenTransferState_TokenAdminRegistryQueryFailed {};
    st.state.tokenTransfer = ttInfo.toCell();
    endExecutionWithFailure(st, rampMsg.header, errorCode);
}

fun onTokenNotEnabled(mutate st: ReceiveExecutor_Storage, ttInfo: ReceiveExecutor_TokenTransferInfo) {
    onTARQueryFailed(mutate st, ttInfo, ReceiveExecutor_FailureErrors.TokenNotEnabledInTokenRegistry as int32);
}

fun releaseOrMint(mutate st: ReceiveExecutor_Storage, ttInfo: ReceiveExecutor_TokenTransferInfo, tokenPool: address, transferInitiator: Cell<address>?) {
    ttInfo.state = ReceiveExecutor_TokenTransferState_ReleaseOrMint { tokenPool, transferInitiator };
    st.state.tokenTransfer = ttInfo.toCell();
    val transfer = lazy ttInfo.transfer.load();
    val rampMsg = lazy st.message.load();
    val releaseOrMint = createMessage(
        {
            bounce: BounceMode.RichBounce,
            value: transfer.destGasAmount + OffRamp_ReleaseOrMint.cost(),
            dest: st.owner,
            body: OffRamp_ReleaseOrMint {
                queryId: st.state.queryId,
                execId: st.execId,
                destGasAmount: transfer.destGasAmount,
                tokenPool,
                requestedFinalityConfig: TOKEN_POOL_WAIT_FOR_FINALITY_FLAG,
                request: TokenPool_ReleaseOrMintInV1 {
                    transfer: TokenPool_Transfer {
                        details: TokenPool_TransferDetails {
                            receiver: rampMsg.receiver,
                            remoteChainSelector: rampMsg.header.sourceChainSelector,
                            originalSender: rampMsg.sender,
                            amount: transfer.amount,
                            localToken: transfer.token,
                        }.toCell(),
                    },
                    sourcePoolAddress: transfer.sourcePoolAddress,
                    sourcePoolData: transfer.extraData,
                    offchainTokenData: ttInfo.offchainTokenData,
                }.toCell(),
                // The jetton's unused TON goes back to the caller of the execution attempt.
                excessesTo: st.state.excesses!.load().to,
            }
        }
    );
    releaseOrMint.send(SEND_MODE_PAY_FEES_SEPARATELY | SEND_MODE_BOUNCE_ON_ACTION_FAIL)
}

fun execute(mutate st: ReceiveExecutor_Storage) {
    st.lastExecutionTimestamp = blockchain.now();
    st.state.messageExecution = ReceiveExecutor_MessageExecutionState.Execute;
    val dispatchValidated = createMessage(
        {
            bounce: BounceMode.RichBounce,
            value: OffRamp_Costs.dispatchValidated() + st.state.effectiveGasLimit,
            dest: st.owner,
            body: OffRamp_DispatchValidated {
                queryId: st.state.queryId,
                message: st.message,
                execId: st.execId,
                effectiveGasLimit: st.state.effectiveGasLimit,
                tokenAmounts: receiverTokenAmounts(st),
            }
        }
    );
    dispatchValidated.send(SEND_MODE_PAY_FEES_SEPARATELY | SEND_MODE_BOUNCE_ON_ACTION_FAIL);
}

fun receiverTokenAmounts(st: ReceiveExecutor_Storage): SnakedCell<TokenAmount>? {
    if (st.state.tokenTransfer == null) {
        return null;
    }
    val ttInfo = st.state.tokenTransfer.load();
    if (ttInfo.state !is ReceiveExecutor_TokenTransferState_Success) {
        return null;
    }
    val transfer = ttInfo.transfer.load();
    return TokenAmount {
        amount: ttInfo.state.destinationAmount,
        token: transfer.token,
    }.toCell() as SnakedCell<TokenAmount>;
}

// Finalizes message execution by returning all balance to the OffRamp and freezing the contract
fun onCCIPReceiveConfirm(mutate st: ReceiveExecutor_Storage, msg: ReceiveExecutor_CCIPReceiveConfirm) {
    val ccipMessage = lazy st.message.load();

    assert (msg.receiver == ccipMessage.receiver) throw (ReceiveExecutor_Error.NotificationFromInvalidReceiver);

    endExecutionSuccessfully(mutate st, ccipMessage.header);
}

fun onCCIPReceiveBounced(mutate st: ReceiveExecutor_Storage, msg: ReceiveExecutor_CCIPReceiveFailed){
    val ccipMessage = lazy st.message.load();

    assert (msg.receiver == ccipMessage.receiver) throw (ReceiveExecutor_Error.NotificationFromInvalidReceiver);

    st.state.messageExecution = ReceiveExecutor_MessageExecutionState.ExecuteFailed;
    endExecutionWithFailure(st, ccipMessage.header, msg.errorCode ?? ReceiveExecutor_FailureErrors.ReceiverBounced as int32);
}

// Returns all balance to the OffRamp; a manual execution funds the retry again.
fun endExecutionWithFailure(st: ReceiveExecutor_Storage, messageHeader: RampMessageHeader, errorCode: int32) {

    reserveGramsOnBalance(RECEIVE_EXECUTOR_INIT_VALUE, RESERVE_MODE_AT_MOST | RESERVE_MODE_BOUNCE_ON_ACTION_FAIL);

    val notifyFailure = createMessage({
        bounce: BounceMode.NoBounce,
        value: 0,
        dest: st.owner,
        body: OffRamp_NotifyFailure {
            queryId: st.state.queryId,
            messageRef: messageHeader.toRef(),
            execId: st.execId,
            root: st.root,
            excesses: st.state.excesses!,
            errorCode,
        },
    });
    // SAFETY: The excesses message carries all remaining balance above the
    // reserved grams, which ensures that the contract doesn't freeze
    notifyFailure.send(SEND_MODE_CARRY_ALL_BALANCE | SEND_MODE_BOUNCE_ON_ACTION_FAIL);
}

// Matches the delivery forwarded by the receiver's deposit account: a single transfer started by
// the initiator the pool reported to the registry. A null initiator (mint) is only accepted by the
// jetton wallet from its minter. The account only routes notifications from its own
// jetton wallet here, and the received amount is what is reported as delivered.
//
// Checks run within the gas paid by the forwarded notification; the executor's balance is only
// used once the transfer is delivered, so stray notifications cannot drain it.
fun onDepositAccountNotification(sender: address, msg: DepositAccount_ForwardNotification) {
    var st = ReceiveExecutor_Storage.load();
    val ttInfo = st.state.tokenTransfer.loadOpt();
    if (ttInfo == null || ttInfo.state !is ReceiveExecutor_TokenTransferState_ReleaseOrMint) {
        throw ReceiveExecutor_Error.UnexpectedDepositNotification;
    }
    if (sender != ttInfo.receiverAccount) {
        throw ReceiveExecutor_Error.UnexpectedDepositNotification;
    }
    val notification = lazy msg.notification.load();
    val expected = ttInfo.state.transferInitiator;
    val matches = expected == null
        ? notification.transferInitiator == null
        : notification.transferInitiator != null && notification.transferInitiator == expected.load();
    if (!matches) {
        throw ReceiveExecutor_Error.UnexpectedDepositNotification;
    }

    if (expected != null && expected.load() != ttInfo.state.tokenPool) {
        val wrap = Jetton_ForwardPayloadWrap.from(notification.forwardPayload);
        assert (wrap != null) throw (ReceiveExecutor_Error.UnexpectedDepositNotification);
        assert (wrap.initiator == ttInfo.state.tokenPool) throw (ReceiveExecutor_Error.UnexpectedDepositNotification);
    }

    // Authentication passed: let the funded executor finish delivery and execution.
    setGasLimitToMaximum();
    onTokenTransferDelivered(mutate st, ttInfo, ttInfo.state.tokenPool, notification.jettonAmount);
    st.store();
}

fun onTokenTransferDelivered(mutate st: ReceiveExecutor_Storage, ttInfo: ReceiveExecutor_TokenTransferInfo, tokenPool: address, amount: coins) {
    ttInfo.state = ReceiveExecutor_TokenTransferState_Success { tokenPool, destinationAmount: amount };
    st.state.tokenTransfer = ttInfo.toCell();
    val ccipMessage = lazy st.message.load();
    val transfer = lazy ttInfo.transfer.load();
    val delivered = OffRamp_DeliveredTransfer {
        tokenPool,
        transfer: TokenPool_DeliveredTransfer {
            remoteChainSelector: ccipMessage.header.sourceChainSelector,
            localToken: transfer.token,
            receiver: ccipMessage.receiver,
            amount,
        }.toCell(),
    };

    if (ccipMessage.data.beginParse().isEmpty() && ccipMessage.gasLimit == 0) {
        return endExecutionSuccessfully(mutate st, ccipMessage.header, delivered.toCell());
    }

    // The receiver may never confirm, so the delivery is reported independently of execution.
    // The only mode-64 send: it carries the inbound remainder after gas and its forward fee.
    // `execute` below pays its fixed value from the balance.
    val deliveredMsg = createMessage({
        bounce: BounceMode.NoBounce,
        value: OffRamp_Costs.tokenTransferDelivered(),
        dest: st.owner,
        body: OffRamp_TokenTransferDelivered {
            queryId: st.state.queryId,
            execId: st.execId,
            delivered: delivered.toCell(),
        },
    });
    deliveredMsg.send(SEND_MODE_PAY_FEES_SEPARATELY | SEND_MODE_BOUNCE_ON_ACTION_FAIL);
    execute(mutate st)
}

fun endExecutionSuccessfully(mutate st: ReceiveExecutor_Storage, messageHeader: RampMessageHeader, delivered: Cell<OffRamp_DeliveredTransfer>? = null) {
    st.state.messageExecution = ReceiveExecutor_MessageExecutionState.Success;

    val notifySuccess = createMessage({
        bounce: BounceMode.NoBounce,
        value: 0,
        dest: st.owner,
        body: OffRamp_NotifySuccess {
            queryId: st.state.queryId,
            messageRef: messageHeader.toRef(),
            execId: st.execId,
            root: st.root,
            delivered,
            excesses: st.state.excesses!,
        },
    });
    notifySuccess.send(SEND_MODE_CARRY_ALL_BALANCE | SEND_MODE_BOUNCE_ON_ACTION_FAIL);
}

fun onReleaseOrMintFailure(mutate st: ReceiveExecutor_Storage, ttInfo: ReceiveExecutor_TokenTransferInfo, releaseOrMint: ReceiveExecutor_TokenTransferState_ReleaseOrMint, errorCode: int32) {
    ttInfo.state = ReceiveExecutor_TokenTransferState_ReleaseOrMintFailed {
        tokenPool: releaseOrMint.tokenPool,
        transferInitiator: releaseOrMint.transferInitiator,
    };
    st.state.tokenTransfer = ttInfo.toCell();
    val ccipMessage = lazy st.message.load();
    endExecutionWithFailure(st, ccipMessage.header, errorCode);
}

get fun typeAndVersion(): (slice, slice) {
    return (ReceiveExecutor_FACILITY_NAME.literalSlice(), CONTRACT_VERSION);
}

get fun facilityId(): uint16  {
    return ReceiveExecutor_FACILITY_ID;
}

get fun errorCode(local: uint16): uint16 {
    return getErrorCode(ReceiveExecutor_FACILITY_NAME.crc32(), local);
}
