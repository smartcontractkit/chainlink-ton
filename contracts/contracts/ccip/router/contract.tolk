// SPDX-License-Identifier: BUSL-1.1
import "@stdlib/lisp-lists"

import "../../../gen/Deployable.code"
import "../../../gen/DepositAccount.code"

import "../../lib/utils"
import "../../lib/funding/withdrawable"
import "../../lib/funding/jetton_withdrawable"
import "../../lib/access/ownable_2step"
import "../../lib/access/access_control"
import "../../lib/versioning/upgradeable"
import "../../lib/jetton/messages"
import "../../lib/jetton/jetton_client"
import "../../lib/deployable/types"
import "../../lib/deployable/namespace"
import "../lib/client/sender/messages"
import "../lib/client/receiver/messages"
import "../lib/client/receiver/types"

import "../accounts/deposit/types"
import "../accounts/deposit/messages"
import "../onramp/messages"
import "../onramp/types"
import "../offramp/messages"
import "../offramp/types"
import "../rmn_remote/lib"
import "../pools/lib/token_pool/messages"
import "../pools/lib/token_pool/types"
import "../common/addresses"

import "types"
import "messages"
import "storage"
import "errors"
import "events"
import "utils"

tolk 1.5.0

const CONTRACT_VERSION = "1.7.0-rc.1".literalSlice();
const RESERVE = grams("1");
contract Router {
    author: "SmartContract Chainlink Limited SEZC"
    version: "1.7.0-rc.1"
    description: "link.chain.ton.ccip.Router"

    storage: Storage
    incomingMessages: Router_InMsg | Ownable2Step_Messages
    forceAbiExport: (AccessControl_InMessage | Router_GetValidatedFeeContext | Router_FeeTokens, Router_Topic, RMNRemote_Topic)
    thrownErrors: Router_Error
}

fun requireSupportedVersion(version: slice) {
    assert (
        version.bitsEqual("1.6.0".literalSlice())
    ) throw (Upgradeable_Error.VersionMismatch);
}

fun onInternalMessage(in: InMessage) {
    val msg = lazy Router_InMsg.fromSlice(in.body);
    match (msg) {
        // Sender must be owner
        Router_ApplyRampUpdates => {
            var st = lazy Storage.load();
            st.ownable.requireOwner(in.senderAddress);
            onApplyRampUpdates(mutate st, msg);
            st.store();
        }
        // Permissionless
        Router_CCIPSend => {
            val minValue = Router_Costs.CCIPSend(!msg.tokenAmounts.empty());
            assert (in.valueCoins >= minValue) throw (Router_Error.InsufficientFee);
            onCCIPSend(msg, in.senderAddress, in.valueCoins);
        }
        // Permissionless
        Router_GetValidatedFee_V1 => {
            val minValue = Router_Costs.GetValidatedFee();
            assert (in.valueCoins >= minValue) throw (Router_Error.InsufficientFee);
            onGetValidatedFee(Router_GetValidatedFee {
                queryId: 0,
                ccipSend: msg.ccipSend,
                context: msg.context.toCell(),
            }, in.senderAddress, true);
        }
        // Permissionless
        Router_GetValidatedFee => {
            val minValue = Router_Costs.GetValidatedFee();
            assert (in.valueCoins >= minValue) throw (Router_Error.InsufficientFee);
            onGetValidatedFee(msg, in.senderAddress, false);
        }
        // Sender must be Onramp
        OnRamp_MessageValidated => {
            val st = lazy Storage.load();
            val ccipSend = lazy msg.msg.load();
            assertSenderIsOnRamp(st, ccipSend.destChainSelector, in.senderAddress);
            onMessageValidatedFromOnRamp(msg);
        }
        // Sender must be OnRamp
        OnRamp_MessageValidationFailed => {
            val st = lazy Storage.load();
            val ccipSend = lazy msg.msg.load();
            assertSenderIsOnRamp(st, ccipSend.destChainSelector, in.senderAddress);
            onMessageValidationFailedFromOnRamp(msg);
        }
        // Sender must be OffRamp
        Router_RouteMessage => {
            val st = lazy Storage.load();
            val message = lazy msg.message.load();
            val expectedOffRamp = st.offRamps.mustGet(message.sourceChainSelector, Router_Error.SourceChainNotEnabled);
            assert (in.senderAddress == expectedOffRamp) throw (Router_Error.SenderIsNotOffRamp);
            assertNotCursed(st, message.sourceChainSelector);
            onRouteMessage(msg, msg.message, expectedOffRamp);
        }
        // Sender must be OnRamp
        Router_WithdrawToTokenPool => {
            val st = lazy Storage.load();
            assertSenderIsOnRamp(st, msg.destChainSelector, in.senderAddress);
            if (isCursed(st, msg.destChainSelector)) {
                val withdrawRequest = lazy msg.withdrawRequest.load();
                return settleWithdrawFailure(
                    msg.executor,
                    msg.queryId,
                    withdrawRequest.tokenPool,
                    withdrawRequest.forwardPayload,
                    Router_Error.SubjectCursed as int32,
                );
            }
            onWithdrawToTokenPool(msg);
        }
        // OnRamp refund-only request: forward the full inbound value to the pool.
        Router_LockOrBurnWithdrawFailedForwardTP => {
            val st = lazy Storage.load();
            assertSenderIsOnRamp(st, msg.destChainSelector, in.senderAddress);

            val refund = createMessage({
                bounce: BounceMode.NoBounce,
                value: 0,
                dest: msg.tokenPool,
                body: TokenPool_LockOrBurnWithdrawFailed {
                    queryId: 0,
                    forwardPayload: msg.forwardPayload,
                    errorCode: 0,
                },
            });
            refund.send(SEND_MODE_CARRY_ALL_REMAINING_MESSAGE_VALUE | SEND_MODE_IGNORE_ERRORS);
        }
        // Permissionless (authorization is handle at the ReceiverExecutor)
        Router_CCIPReceiveConfirm => {
            // Check that the amount sent by the receiver is enough to cover confirmation trace costs. 
            // Approx 0.02 TON.
            assert(in.valueCoins >= Router_Costs.receiveConfirmOrBounce()) throw (Router_Error.InsufficientFee);
            onCCIPReceiveConfirm(msg, in.senderAddress);
        }
        // Sender must be OffRamp
        Router_CCIPReceiveConfirmRejectedByExecutor => {
            val st = lazy Storage.load();
            val expectedOffRamp = st.offRamps.mustGet(msg.sourceChainSelector, Router_Error.SourceChainNotEnabled);
            assert (in.senderAddress == expectedOffRamp) throw (Router_Error.SenderIsNotOffRamp);
            onCCIPReceiveConfirmRejected(msg);
        }
        // Sender must hold the RMN curse role.
        Router_RMNRemoteCurse => {
            val st = lazy Storage.load();
            val rmn = st.rmnRemote.load();
            requireRMNCurseAdmin(rmn, in.senderAddress);
            rmn.requireUpdateCursedSubjectsFee(in.valueCoins);
            onRMNRemoteCurse(st, rmn, msg);
        }
        // Sender must hold the RMN uncurse role.
        Router_RMNRemoteUncurse => {
            val st = lazy Storage.load();
            val rmn = st.rmnRemote.load();
            requireRMNUncurseAdmin(rmn, in.senderAddress);
            rmn.requireUpdateCursedSubjectsFee(in.valueCoins);
            onRMNRemoteUncurse(st, rmn, msg);
        }
        // Permissionless: only re-sends the Router's own state, funded by the caller.
        Router_RMNRemoteSyncOffRamps => {
            val st = lazy Storage.load();
            val rmn = st.rmnRemote.load();
            rmn.requireUpdateCursedSubjectsFee(in.valueCoins);
            rmn.forwardCursedSubjects();
        }
        Router_RMNRemoteVerifyNotCursed => {
            val result = verifyNotCursed(msg.subject);
            val reply = createMessage({
                bounce: BounceMode.NoBounce,
                value: 0,
                dest: in.senderAddress,
                body: Router_RMNRemoteVerifyNotCursedResponse { queryId: msg.queryId, result },
            });
            reply.send(SEND_MODE_CARRY_ALL_REMAINING_MESSAGE_VALUE | SEND_MODE_BOUNCE_ON_ACTION_FAIL);
        }
        // Sender must RMN remote admin (checked in Ownable2Step struct)
        Router_RMNOwnableMessage => {
            var st = lazy Storage.load();
            var rmn = st.rmnRemote.load();
            val handled = rmn.policy.onOwnableMessage(in.senderAddress, msg.content);
            if (handled) {
                st.rmnRemote = rmn.toCell();
                st.store();
                return;
            }
            throw 0xFFFF;
        }
        // Sender must hold the appropriate RMN role (checked in AccessControl struct)
        Router_RMNAccessControlMessage => {
            onRMNAccessControlMessage(in.senderAddress, msg.content.beginParse());
        }
        // Sender must be owner
        Withdrawable_Withdraw => {
            val st = lazy Storage.load();
            st.ownable.requireOwner(in.senderAddress);
            Withdrawable{
                reserve: RESERVE
            }.withdraw(msg);
        }
        // Sender must be owner. Recovers jettons sent to the Router's wallets; the Router holds
        // no jettons in custody, so no amount is capped.
        JettonWithdrawable_Withdraw => {
            val st = lazy Storage.load();
            st.ownable.requireOwner(in.senderAddress);
            JettonWithdrawable.onWithdraw(in.valueCoins, in.senderAddress, msg, null, null);
        }
        // Sender must be owner
        Upgradeable_Upgrade => {
            val st = lazy Storage.load();
            st.ownable.requireOwner(in.senderAddress);
            onUpgrade(msg);
        }
        // Sender must be OnRamp
        Router_MessageSent => {
            val st = lazy Storage.load();
            assertSenderIsOnRamp(st, msg.destChainSelector, in.senderAddress);

            onSendACK(msg)
        }
        // Sender must be OnRamp
        Router_MessageRejected => {
            val st = lazy Storage.load();
            assertSenderIsOnRamp(st, msg.destChainSelector, in.senderAddress);

            onSendNACK(msg)
        }
        Router_LockOrBurn => {
            val st = lazy Storage.load();
            val request = lazy msg.request.load();
            val details = lazy request.transfer.details.load();
            assertSenderIsOnRamp(st, details.remoteChainSelector, in.senderAddress);
            if (isCursed(st, details.remoteChainSelector)) {
                return sendLockOrBurnFailure(
                    msg.executorAddress,
                    msg.queryId,
                    msg.tokenPool,
                    Router_Error.SubjectCursed as int32,
                );
            }
            onLockOrBurn(msg);
        }
        // Sender must be the OffRamp registered for the request's source chain.
        Router_RelayReleaseOrMint => {
            val st = lazy Storage.load();
            val expectedOffRamp = st.offRamps.mustGet(msg.sourceChainSelector, Router_Error.SourceChainNotEnabled);
            assert (in.senderAddress == expectedOffRamp) throw (Router_Error.SenderIsNotOffRamp);

            val request = lazy msg.request.load();
            val details = lazy request.transfer.details.load();
            assert (details.remoteChainSelector == msg.sourceChainSelector) throw (Router_Error.SourceChainSelectorMismatch);
            if (isCursed(st, msg.sourceChainSelector)) {
                return sendReleaseOrMintRelayFailure(
                    expectedOffRamp,
                    msg.sourceChainSelector,
                    msg.replyTo,
                    msg.queryId,
                    msg.tokenPool,
                    Router_Error.SubjectCursed as int32,
                );
            }
            onRelayReleaseOrMint(msg);
        }
        // Permissionless
        Router_GetSenderAccount => {
            // Check that the amount sent by the user is enough to cover deployment trace costs.
            assert (in.valueCoins >= Router_Costs.GetSenderAccount(msg.context)) throw (Router_Error.InsufficientFee);
            onGetSenderAccount(msg, in.senderAddress);
        }
        // Permissionless, read-only
        Router_GetReceiverAccountAddress => {
            onGetReceiverAccountAddress(msg, in.senderAddress);
        }
        // Sender must be a deposit account owned by this Router (verified against the derived address)
        DepositAccount_Initialized => {
            onDepositAccountInitialized(msg, in.senderAddress);
        }
        // Sender must be the receiver's deposit account (verified against the derived address)
        DepositAccount_WalletUnavailable => {
            onDepositAccountWalletUnavailable(msg, in.senderAddress);
        }
        // Sender must be the sender's sender account (verified against the derived address)
        DepositAccount_WithdrawFailed => {
            onDepositAccountWithdrawFailed(msg, in.senderAddress);
        }
        // Sender must be the OffRamp registered for the transfer's source chain.
        Router_TokenTransferDelivered => {
            val st = lazy Storage.load();
            val transfer = lazy msg.transfer.load();
            val expectedOffRamp = st.offRamps.mustGet(transfer.remoteChainSelector, Router_Error.SourceChainNotEnabled);
            assert (in.senderAddress == expectedOffRamp) throw (Router_Error.SenderIsNotOffRamp);
            onTokenTransferDelivered(msg);
        }
        // Passive excess returns are retained; no operation advances or authority is granted.
        ReturnExcessesBack => {}
        // Sender must be a Jetton Wallet owned by the Router.
        // Accidental transfers to the Router are returned to the transfer
        // initiator in a best-effort manner (throwing here would burn the tokens).
        TransferNotificationForRecipient => {
            returnAccidentalTransfer(in.senderAddress, msg);
        }
        else => {
            // attempt to handle Ownable messages
            var st = lazy Storage.load();
            val handled = st.ownable.onInternalMessage(in.senderAddress, in.body);
            if (handled) {
                st.store();
                return;
            }

            // ignore empty messages, "wrong opcode" for others
            assert (in.body.isEmpty()) throw (0xFFFF);
        }
    }
}

fun onRMNAccessControlMessage(sender: address, body: slice) {
    var st = lazy Storage.load();
    var rmn = st.rmnRemote.load();
    rmn.policy.onAccessControlMessage(sender, body);
    st.rmnRemote = rmn.toCell();
    st.store();
}

fun onBouncedMessage(in: InMessageBounced) {
    assert (in.bouncedBody.preloadUint(32) == 0xfffffffe) throw (Router_Error.UnhandledLegacyBounce);
    val rich = lazy RichBounceBody.fromSlice(in.bouncedBody);
    val richMsg = lazy Router_RichBouncedMessage.fromCell(rich.originalBody);
    match (richMsg) {
        // Only jetton withdrawals send a bounceable AskToTransfer.
        AskToTransfer => {
            JettonWithdrawable.onWithdrawBounced(in.senderAddress, richMsg);
        }
        OnRamp_Send => {
            onOnRampSendBounced(richMsg, rich.exitCode);
        }
        OnRamp_GetValidatedFee => {
            onOnRampGetValidatedFeeBounced(richMsg, rich.exitCode);
        }
        TokenPool_LockOrBurn => {
            sendLockOrBurnFailure(
                richMsg.replyTo,
                richMsg.queryId,
                in.senderAddress,
                rich.exitCode,
            );
        }
        TokenPool_ReleaseOrMint => {
            // Recover the lane from the request and route the failure
            // back through its OffRamp.
            val request = lazy richMsg.request.load();
            val details = lazy request.transfer.details.load();
            val st = lazy Storage.load();
            val offRamp = st.offRamps.mustGet(details.remoteChainSelector, Router_Error.SourceChainNotEnabled);
            sendReleaseOrMintRelayFailure(
                offRamp,
                details.remoteChainSelector,
                richMsg.replyTo,
                richMsg.queryId,
                in.senderAddress,
                rich.exitCode,
            );
        }
        // Deploys are sent non-bounceable, so only one sent by an earlier version can bounce here.
        // A failed fresh deployment is reported by the `DepositAccount_Init` bounce that follows.
        Deployable_Initialize => {}
        // The deposit account was not deployed or rejected the init.
        DepositAccount_Init => {
            if (richMsg.context != null) {
                val context = lazy Router_DepositAccountInitContext.fromCell(richMsg.context);
                match (context) {
                    Router_RelayReleaseOrMint => {
                        sendDepositAccountInitFailure(context, rich.exitCode);
                    }
                    Router_SenderAccountContext => {
                        sendSenderAccountFailed(context.user, richMsg.queryId, rich.exitCode, context.userContext);
                    }
                }
            }
        }
        // The sender account rejected the withdraw (e.g. it doesn't know its wallet yet).
        DepositAccount_Withdraw => {
            failWithdrawToTokenPool(richMsg, rich.exitCode);
        }
        Receiver_CCIPReceiveV2 => {
            onCCIPReceiveBounced(richMsg.execId, in.senderAddress);
        }
        // The confirm value goes back to the receiver that paid it.
        OffRamp_CCIPReceiveConfirm => {
            emit(MESSAGE_TO_OFF_RAMP_BOUNCED_TOPIC, MessageToOffRampBounced {
                offRamp: in.senderAddress,
                execId: richMsg.execId,
            });
            reserveGramsOnBalance(0, RESERVE_MODE_INCREASE_BY_ORIGINAL_BALANCE | RESERVE_MODE_BOUNCE_ON_ACTION_FAIL);
            val refund = createMessage({
                bounce: BounceMode.NoBounce,
                value: 0,
                dest: richMsg.receiver,
                body: ReturnExcessesBack { queryId: richMsg.queryId },
            });
            refund.send(SEND_MODE_CARRY_ALL_BALANCE | SEND_MODE_BOUNCE_ON_ACTION_FAIL);
        }
        // The value stays in the Router: it can't tell which executor paid it.
        OffRamp_CCIPReceiveBounced => {
            emit(MESSAGE_TO_OFF_RAMP_BOUNCED_TOPIC, MessageToOffRampBounced {
                offRamp: in.senderAddress,
                execId: richMsg.execId,
            });
        }
    }
}

// Routes a validated message to its intended receiver contract.
//
// sequenceDiagram
//     participant Receiver
//     participant Router
//     participant OffRamp
//     participant ReceiveExecutor

//     ReceiveExecutor ->> OffRamp:  OffRamp_DispatchValidated
//     OffRamp         ->> Router:   Router_RouteMessage (process)
//     Router          ->> Receiver: Receiver_CCIPReceiveV2
fun onRouteMessage(msg: Router_RouteMessage, message: Cell<Any2TVMMessage>, offramp: address) {
    val ccipReceive: Receiver_CCIPReceiveV2 = {
        queryId: msg.queryId,
        execId: msg.execId,
        responseValue: Router_Costs.receiveConfirmOrBounce() + grams("0.01"), // headroom for later changes
        message,
        receiverAccounts: receiverAccountsOf(msg.receiver, message),
    };

    val messageForReceiver = createMessage({
        bounce: BounceMode.RichBounce,
        value: msg.gasLimit,
        dest: msg.receiver,
        body: ccipReceive,
    });
    messageForReceiver.send(SEND_MODE_PAY_FEES_SEPARATELY | SEND_MODE_BOUNCE_ON_ACTION_FAIL);

    // The handling budget left after the receiver's message returns to the executor that paid
    // it, through the OffRamp that owns it. The reserve keeps the Router's own balance out of
    // the send: mode 128 carries everything above the reserved original balance, so the
    // Router's balance stays constant. (Mode 64 would send the remaining MESSAGE value, which
    // exceeds the balance left above the reserve once the Router's compute and the receiver
    // message's forward fee are paid from the balance.)
    reserveGramsOnBalance(0, RESERVE_MODE_INCREASE_BY_ORIGINAL_BALANCE | RESERVE_MODE_BOUNCE_ON_ACTION_FAIL);
    val excess = createMessage({
        bounce: BounceMode.NoBounce,
        value: 0,
        dest: offramp,
        body: OffRamp_ReturnExcessToExecutor {
            queryId: msg.queryId,
            execId: msg.execId,
        },
    });
    excess.send(SEND_MODE_CARRY_ALL_BALANCE | SEND_MODE_BOUNCE_ON_ACTION_FAIL);
}

/// Asks the sender's sender account to transfer the jettons to the pool. A rejected or bounced
/// transfer fails the CCIPSend through `failWithdrawToTokenPool`, which settles the executor
/// directly and asks the pool to refund the outbound rate limit.
fun onWithdrawToTokenPool(msg: Router_WithdrawToTokenPool) {
    val withdrawRequest = lazy msg.withdrawRequest.load();
    val account = withdrawRequest.senderAccount.load();
    val fwdp = lazy withdrawRequest.forwardPayload.load();
    val request = lazy fwdp.requestMsg.load();
    if (request.replyTo != msg.executor) {
        settleWithdrawFailure(
            msg.executor,
            msg.queryId,
            withdrawRequest.tokenPool,
            withdrawRequest.forwardPayload,
            Router_Error.WithdrawExecutorMismatch as int32,
        );
        return;
    }

    // The notification carries what the pool asked for; the wallet rejects an underfunded transfer
    // before custody moves. Use the canonical jetton ask so the deposit account can forward it
    // without a parallel message type. The source sender paid the source-side budget, so the
    // wallet's unused value returns to it rather than accumulating in the OnRamp.
    val extra = request.extra != null ? request.extra.load() : null;
    val ask = AskToTransfer {
        queryId: msg.queryId,
        jettonAmount: withdrawRequest.amount,
        transferRecipient: withdrawRequest.tokenPool,
        sendExcessesTo: extra != null && extra.sendExcessesTo != null
            ? extra.sendExcessesTo
            : request.request.load().transfer.details.load().originalSender,
        customPayload: null,
        forwardTonAmount: withdrawRequest.forwardTonAmount,
        forwardPayload: withdrawRequest.forwardPayload.toForwardPayload(),
    };

    val withdraw = createMessage({
        bounce: BounceMode.RichBounce,
        value: 0,
        dest: senderAccountAddress(account.user, account.token),
        body: DepositAccount_Withdraw { queryId: msg.queryId, ask },
    });
    withdraw.send(SEND_MODE_CARRY_ALL_REMAINING_MESSAGE_VALUE | SEND_MODE_BOUNCE_ON_ACTION_FAIL);
}

/// Deploys (or re-confirms) the sender's sender account for `msg.token`. `Deployable_Initialize`
/// installs the account and `DepositAccount_Init` activates it, learning the account's jetton
/// wallet on the first init; the account answers with `DepositAccount_Initialized`, which the
/// Router turns into `Router_UseSenderAccount`.
fun onGetSenderAccount(msg: Router_GetSenderAccount, sender: address) {
    var beneficiaries: map<address, ()> = [];
    // Both the Router and the sender can withdraw from the deposit account.
    beneficiaries.set(contract.getAddress(), ());
    beneficiaries.set(sender, ());
    val account = senderAccount(sender, msg.token);

    // 1. Install the account's code/data at the shell address. An already-deployed account rejects
    // this and keeps its value, which the init reply below carries back to the user.
    val deploy = createMessage({
        bounce: BounceMode.NoBounce,
        value: DEPLOYABLE_INIT_VALUE,
        dest: account,
        body: Deployable_Initialize {
            stateInit: ContractState {
                code: depositAccountCompiledCode(),
                data: DepositAccount_Data {
                    owner: contract.getAddress(),
                    user: sender,
                    token: msg.token,
                    beneficiaries,
                }.toCell(),
            },
        },
    });
    deploy.send(SEND_MODE_PAY_FEES_SEPARATELY | SEND_MODE_BOUNCE_ON_ACTION_FAIL);

    // The remaining value should be at least DepositAccount_MIN_GRAM_TO_INIT
    reserveGramsOnBalance(0, RESERVE_MODE_INCREASE_BY_ORIGINAL_BALANCE | RESERVE_MODE_BOUNCE_ON_ACTION_FAIL);

    // 2. Init the freshly installed account (processed right after the deploy). The account
    // replies `DepositAccount_Initialized` to the Router (its owner), which answers the user.
    val init = createMessage({
        bounce: BounceMode.RichBounce,
        value: 0,
        dest: account.calculateAddress(),
        body: DepositAccount_Init {
            queryId: msg.queryId,
            context: Router_SenderAccountContext { user: sender, token: msg.token, userContext: msg.context }.toCell(),
        },
    });
    // SAFETY: reserveGramsOnBalance is called before sending the init message, ensuring the account has enough balance to cover the reserved grams.
    init.send(SEND_MODE_CARRY_ALL_BALANCE | SEND_MODE_BOUNCE_ON_ACTION_FAIL);
}

/// Hands the sender account to the user once it confirmed initialization.
fun onSenderAccountReady(context: Router_SenderAccountContext, msg: DepositAccount_Initialized, sender: address) {
    val user = context.user;
    assert (sender == senderAccountAddress(user, context.token)) throw (Router_Error.SenderIsNotSenderAccount);

    val reply = createMessage({
        bounce: BounceMode.NoBounce,
        value: 0,
        dest: user,
        body: Router_UseSenderAccount {
            queryId: msg.queryId,
            account: sender,
            token: context.token,
            context: context.userContext,
        },
    });
    reply.send(SEND_MODE_CARRY_ALL_REMAINING_MESSAGE_VALUE | SEND_MODE_BOUNCE_ON_ACTION_FAIL);
}

/// Handles a `DepositAccount_WithdrawFailed` from one of this Router's sender accounts: the
/// withdraw's AskToTransfer bounced, so the jettons never left the account and the CCIPSend fails.
///
/// @dev The account self-reports the `(user, token)` pair it was deployed for; the pair is only
///      believed because re-deriving the sender account address from it must yield the sender.
///      Receiver accounts never report here: only their receiver can withdraw from them.
fun onDepositAccountWithdrawFailed(msg: DepositAccount_WithdrawFailed, sender: address) {
    assert (sender == senderAccountAddress(msg.user, msg.token)) throw (Router_Error.SenderIsNotSenderAccount);
    val request = lazy msg.request.load();
    failWithdrawToTokenPool(request, Router_Error.SenderAccountWithdrawFailed as int32);
}

/// Settles a pre-custody withdraw failure with a fixed pool refund and an executor failure.
fun settleWithdrawFailure(
    executor: address,
    queryId: uint64,
    tokenPool: address,
    forwardPayload: Cell<TokenPool_LockOrBurnForwardPayload>,
    errorCode: int32,
) {
    reserveGramsOnBalance(0, RESERVE_MODE_INCREASE_BY_ORIGINAL_BALANCE | RESERVE_MODE_BOUNCE_ON_ACTION_FAIL);

    val refund = createMessage({
        bounce: BounceMode.NoBounce,
        value: Router_Costs.tokenPoolRefund(),
        dest: tokenPool,
        body: TokenPool_LockOrBurnWithdrawFailed {
            queryId: 0,
            forwardPayload,
            errorCode: 0,
        },
    });
    refund.send(SEND_MODE_IGNORE_ERRORS);

    val failed = createMessage({
        bounce: BounceMode.NoBounce,
        value: 0,
        dest: executor,
        body: Router_LockOrBurnWithdrawFailed { queryId, tokenPool, errorCode },
    });
    failed.send(SEND_MODE_CARRY_ALL_BALANCE | SEND_MODE_BOUNCE_ON_ACTION_FAIL);
}

/// Fails the CCIPSend whose withdraw from the sender's sender account did not go through. `ask`
/// was built by `onWithdrawToTokenPool`, which checked that its forward payload names the executor.
/// The executor is notified directly (it is the only one that can release the fee reservation),
/// and the pool is asked separately to refund the bucket. The pool is third-party code, so it must
/// not be on the critical path for executor settlement.
fun failWithdrawToTokenPool(request: DepositAccount_Withdraw, errorCode: int32) {
    val fwpCell = loadForwardPayloadAsCell(request.ask.forwardPayload)!;
    val fwdp = lazy TokenPool_LockOrBurnForwardPayload.fromCell(fwpCell);
    val lockOrBurn = lazy fwdp.requestMsg.load();
    settleWithdrawFailure(
        lockOrBurn.replyTo,
        lockOrBurn.queryId,
        request.ask.transferRecipient,
        fwpCell as Cell<TokenPool_LockOrBurnForwardPayload>,
        errorCode,
    );
}

/// Returns accidentally transferred jettons to the transfer initiator. The Router's own jetton
/// wallet only accepts AskToTransfer from its owner (the Router), so the return is executed by
/// asking the wallet that sent the notification. If the initiator is unknown (null), the funds
/// stay in the Router's wallet rather than being burned by a throw.
fun returnAccidentalTransfer(walletSender: address, msg: TransferNotificationForRecipient) {
    if (msg.transferInitiator == null) {
        return;
    }

    val returnMsg = createMessage({
        bounce: BounceMode.NoBounce,
        value: 0,
        dest: walletSender,
        body: AskToTransfer {
            queryId: msg.queryId,
            jettonAmount: msg.jettonAmount,
            transferRecipient: msg.transferInitiator,
            sendExcessesTo: msg.transferInitiator,
            customPayload: null,
            forwardTonAmount: 0,
            forwardPayload: beginCell().storeMaybeRef(null).endCell().beginParse(),
        },
    });
    returnMsg.send(SEND_MODE_CARRY_ALL_REMAINING_MESSAGE_VALUE | SEND_MODE_BOUNCE_ON_ACTION_FAIL);
}

/// Answers the caller with its receiver account address for `msg.token`. Nothing is deployed.
fun onGetReceiverAccountAddress(msg: Router_GetReceiverAccountAddress, sender: address) {
    val reply = createMessage({
        bounce: BounceMode.NoBounce,
        value: 0,
        dest: sender,
        body: Router_ReceiverAccountAddress {
            queryId: msg.queryId,
            account: receiverAccount(sender, msg.token).calculateAddress(),
            token: msg.token,
            context: msg.context,
        },
    });
    reply.send(SEND_MODE_CARRY_ALL_REMAINING_MESSAGE_VALUE | SEND_MODE_BOUNCE_ON_ACTION_FAIL);
}

/// Returns the deposit account escrowing `token` sent by `user` for on-ramp transfers.
get fun senderAccountAddress(user: address, token: address): address {
    return senderAccount(user, token).calculateAddress();
}

fun senderAccount(user: address, token: address): AutoDeployAddress {
    return Router.senderAccount(contract.getAddress(), user, token, deployableCompiledCode());
}

/// Applies OnRamp and OffRamp updates. Restricted to contract owner.
fun onApplyRampUpdates(mutate st: Storage, msg: Router_ApplyRampUpdates) {
    updateOnRamps(mutate st, msg.onRampUpdates);
    updateOffRamps(mutate st, msg.offRampAdds, msg.offRampRemoves);
}

fun updateOnRamps(mutate st: Storage, onRampUpdates: OnRamps?) {
    if (onRampUpdates != null) {
        var selectors = onRampUpdates.destChainSelectors.iter();
        while (!selectors.empty()) {
            val selector = selectors.next();
            if (onRampUpdates.onRamp != null) {
                st.onRamps.set(selector, onRampUpdates.onRamp);
            } else {
                st.onRamps.delete(selector);
            }
        }

        emit(ON_RAMP_SET_TOPIC, OnRampSet {
            destChainSelectors: onRampUpdates.destChainSelectors,
            onRamp: onRampUpdates.onRamp,
        });
    }
}

fun updateOffRamps(mutate st: Storage, offRampAdds: OffRamps?, offRampRemoves: OffRamps?) {
    if (offRampRemoves != null) {
        val offRampRemove = offRampRemoves.offRamp;
        var iter = offRampRemoves.sourceChainSelectors.iter();
        while (!iter.empty()) {
            val selector = iter.next();
            val existing = st.offRamps.mustGet(selector, Router_Error.OffRampNotSetForSelector);
            assert (existing == offRampRemove) throw (Router_Error.OffRampAddressMismatch);
            st.offRamps.delete(selector);
        }

        emit(OFF_RAMP_REMOVED_TOPIC, OffRampRemoved {
            sourceChainSelectors: offRampRemoves.sourceChainSelectors,
            offRampRemoved: offRampRemove,
        });
    }

    if (offRampAdds != null) {
        val offRampAdd = offRampAdds.offRamp;
        var iter = offRampAdds.sourceChainSelectors.iter();
        while (!iter.empty()) {
            val selector = iter.next();
            st.offRamps.set(selector, offRampAdd);
        }

        emit(OFF_RAMP_ADDED_TOPIC, OffRampAdded {
            sourceChainSelectors: offRampAdds.sourceChainSelectors,
            offRampAdded: offRampAdd,
        });
    }

    // update RMN forwarding cache
    var rmn = st.rmnRemote.load();
    var forwardUpdates = createEmptyMap<address, ()>();
    var entry = st.offRamps.findFirst(); 
    while (entry.isFound) {
        val ramp = entry.loadValue();
        forwardUpdates.addIfNotExists(ramp, ());
        entry = st.offRamps.iterateNext(entry);
    }
    rmn.forwardUpdates = forwardUpdates;
    st.rmnRemote = rmn.toCell();
}

// Sends a CCIP receive confirmation to the OffRamp contract corresponding to
// the source chain. Triggered by the receiver after successful message
// handling. This operation is permissionless at the router level and the offramp will validate
// that this comes from a valid receiver
//
// sequenceDiagram
//     participant Receiver
//     participant Router
//     participant OffRamp
//     participant ReceiveExecutor

//     ReceiveExecutor ->> OffRamp:         OffRamp_DispatchValidated
//     OffRamp         ->> Router:          Router_RouteMessage
//     Router          ->> Receiver:        Receiver_CCIPReceiveV2
//     Receiver        ->> Router:          Router_CCIPReceiveConfirm (process)
//     Router          ->> OffRamp:         OffRamp_CCIPReceiveConfirm
//     OffRamp         ->> ReceiveExecutor: ReceiveExecutor_Confirm
fun onCCIPReceiveConfirm(msg: Router_CCIPReceiveConfirm, sender: address) {
    val st = lazy Storage.load();
    val sourceChainSelector = msg.execId.getSourceChainSelector();

    val offRamp: address = st.offRamps.mustGet(sourceChainSelector, Router_Error.SourceChainNotEnabled);

    val confirmMsg = createMessage({
        bounce: BounceMode.RichBounce,
        value: 0, 
        dest: offRamp,
        body: OffRamp_CCIPReceiveConfirm {
            queryId: msg.queryId,
            execId: msg.execId,
            receiver: sender,
        },
    });
    confirmMsg.send(SEND_MODE_CARRY_ALL_REMAINING_MESSAGE_VALUE | SEND_MODE_BOUNCE_ON_ACTION_FAIL);
}

// Relays the ReceiveExecutor's rejection of a confirmation to the receiver that sent it, with the
// confirmation's remaining value. NoBounce: the rejection is final, and the receiver trusts it
// because it comes from the Router.
fun onCCIPReceiveConfirmRejected(msg: Router_CCIPReceiveConfirmRejectedByExecutor) {
    val rejected = createMessage({
        bounce: BounceMode.NoBounce,
        value: 0,
        dest: msg.receiver,
        body: Router_CCIPReceiveConfirmRejected {
            queryId: msg.queryId,
        },
    });
    rejected.send(SEND_MODE_CARRY_ALL_REMAINING_MESSAGE_VALUE | SEND_MODE_BOUNCE_ON_ACTION_FAIL);
}

// Sends a CCIP receive confirmation to the OffRamp contract corresponding to
// the source chain. Triggered by the receiver after successful message
// handling. This operation is permissionless at the router level and the offramp will validate
// that this comes from a valid receiver
//
// sequenceDiagram
//     participant Receiver
//     participant Router
//     participant OffRamp
//     participant ReceiveExecutor

//     ReceiveExecutor ->> OffRamp:         OffRamp_DispatchValidated
//     OffRamp         ->> Router:          Router_RouteMessage
//     Router          ->> Receiver:        Receiver_CCIPReceiveV2
//     Receiver        ->> Router:          Receiver_CCIPReceiveV2 (bounce, process)
//     Router          ->> OffRamp:         OffRamp_CCIPReceiveBounced
//     OffRamp         ->> ReceiveExecutor: ReceiveExecutor_Bounced
fun onCCIPReceiveBounced(execId: ReceiveExecutionID, sender: address) {
    val st = Storage.load();
    val sourceChainSelector = execId.getSourceChainSelector();
    val offRamp = st.offRamps.mustGet(sourceChainSelector, Router_Error.SourceChainNotEnabled);

    // queryId is omitted: the ReceiveExecutor already stores it in its own storage.
    val receiveBounced = createMessage({
        bounce: BounceMode.RichBounce,
        value: 0,
        dest: offRamp,
        body: OffRamp_CCIPReceiveBounced {
            execId,
            receiver: sender,
        }
    });
    receiveBounced.send(SEND_MODE_CARRY_ALL_REMAINING_MESSAGE_VALUE | SEND_MODE_BOUNCE_ON_ACTION_FAIL);
}

// Entrypoint to get a validated fee from the FeeQuoter.
//
// sequenceDiagram
//     participant SenderAcc
//     participant Router
//     participant OnRamp
//     participant FeeQuoter

//     SenderAcc ->> Router:    Router_GetValidatedFee
//     Router    ->> OnRamp:    OnRamp_GetValidatedFee
//     OnRamp    ->> FeeQuoter: FeeQuoter_GetValidatedFee
//     FeeQuoter ->> OnRamp:    FeeQuoter_MessageValidated
//     OnRamp    ->> Router:    OnRamp_MessageValidated
//     Router    ->> SenderAcc: Router_MessageValidated
fun onGetValidatedFee(msg: Router_GetValidatedFee, sender: address, isV1: bool) {
    val st = lazy Storage.load();
    var ccipSendCell = msg.ccipSend;
    var ccipSend = lazy msg.ccipSend.load();
    val onRampResult = st.onRamps.get(ccipSend.destChainSelector);
    try {
        assert (onRampResult.isFound) throw (Router_Error.DestChainNotEnabled);

        if (ccipSend.feeToken == null) {
            ccipSend.feeToken = NATIVE_GRAM;
            // to save on gas, we only update ccipSendCell if necessary
            ccipSendCell = ccipSend.toCell();
        } else {
            assert (ccipSend.feeToken == NATIVE_GRAM) throw (Router_Error.FeePaymentsWithJettonsNotSupported);
        }
    } catch (e) {
        return sendMessageValidationFailed(sender, msg.queryId,  e as int32, msg.ccipSend, msg.context, isV1);
    }

    val feeQuoterMsg = createMessage({
        bounce: BounceMode.RichBounce,
        value: 0,
        dest: onRampResult.loadValue(),
        body: OnRamp_GetValidatedFee {
            queryId: msg.queryId,
            ccipSend: ccipSendCell,
            context: Router_GetValidatedFeeContext {
                queryId: msg.queryId,
                routerContext: sender,
                oldContextVersion: isV1,
                userContext: msg.context,
            }.toCell(),
        }
    });

    feeQuoterMsg.send(SEND_MODE_CARRY_ALL_REMAINING_MESSAGE_VALUE | SEND_MODE_BOUNCE_ON_ACTION_FAIL);
}

// Handles a MessageValidated callback from the OnRamp contract.
// Only the onRamp can call this function.
//
// sequenceDiagram
//     participant SenderAcc
//     participant Router
//     participant OnRamp
//     participant FeeQuoter

//     SenderAcc ->> Router:    Router_GetValidatedFee
//     Router    ->> OnRamp:    OnRamp_GetValidatedFee
//     OnRamp    ->> FeeQuoter: FeeQuoter_GetValidatedFee
//     FeeQuoter ->> OnRamp:    FeeQuoter_MessageValidated
//     OnRamp    ->> Router:    OnRamp_MessageValidated (process msg)
//     Router    ->> SenderAcc: Router_MessageValidated
fun onMessageValidatedFromOnRamp(msg: OnRamp_MessageValidated) {
    val context = lazy Router_GetValidatedFeeContext.fromCell(msg.context!);
    val userAddress = context.routerContext;
    var body: Router_MessageValidated_V1 | Router_MessageValidated;
    if (context.oldContextVersion) {
        var contextV1: RemainingBitsAndRefs = createEmptySlice();
        if (context.userContext != null) {
            contextV1 = context.userContext.beginParse() as RemainingBitsAndRefs;
        }
        body = Router_MessageValidated_V1 {
            fee: msg.fee,
            msg: msg.msg,
            context: contextV1,
        };
    } else {
        body = Router_MessageValidated {
            queryId: context.queryId,
            fee: msg.fee,
            msg: msg.msg,
            context: context.userContext,
        };
    }
    val replyMsg = createMessage({
        bounce: BounceMode.NoBounce,
        value: 0,
        dest: userAddress,
        body,
    });
    replyMsg.send(SEND_MODE_CARRY_ALL_REMAINING_MESSAGE_VALUE | SEND_MODE_BOUNCE_ON_ACTION_FAIL);
}

// Handles a MessageValidationFailed callback from the OnRamp contract.
// Only the onRamp can call this function.
//
// sequenceDiagram
//     participant SenderAcc
//     participant Router
//     participant OnRamp
//     participant FeeQuoter

//     SenderAcc ->> Router:    Router_GetValidatedFee
//     Router    ->> OnRamp:    OnRamp_GetValidatedFee
//     OnRamp    ->> FeeQuoter: FeeQuoter_GetValidatedFee
//     FeeQuoter ->> OnRamp:    FeeQuoter_MessageValidationFailed
//     OnRamp    ->> Router:    OnRamp_MessageValidationFailed (process msg)
//     Router    ->> SenderAcc: Router_MessageValidationFailed
fun onMessageValidationFailedFromOnRamp(msg: OnRamp_MessageValidationFailed) {
    val context = Router_GetValidatedFeeContext.fromCell(msg.context!);
    val userAddress = context.routerContext;
    sendMessageValidationFailed(userAddress, context.queryId, msg.errorCode, msg.msg, context.userContext, context.oldContextVersion);
}

fun sendMessageValidationFailed(userAddress: address, queryId: uint64, errorCode: int32, msg: Cell<Router_CCIPSend>, userContext: cell?, oldContextVersion: bool) {
    var body: Router_MessageValidationFailed | Router_MessageValidationFailed_V1;
    if (oldContextVersion) {
        var contextV1: RemainingBitsAndRefs = createEmptySlice();
        if (userContext != null) {
            contextV1 = userContext.beginParse() as RemainingBitsAndRefs;
        }
        // V1 keeps its uint256 field for old clients. A negative code can't be serialized; the
        // only one a bounce can carry is out of gas (-14), which the value checks prevent.
        body = Router_MessageValidationFailed_V1 {
            errorCode: errorCode as uint256,
            msg,
            context: contextV1,
        };
    } else {
        body = Router_MessageValidationFailed {
            queryId,
            errorCode,
            msg,
            context: userContext,
        }
    }
    val replyMsg = createMessage({
        bounce: BounceMode.NoBounce,
        value: 0,
        dest: userAddress,
        body
    });
    replyMsg.send(SEND_MODE_CARRY_ALL_REMAINING_MESSAGE_VALUE | SEND_MODE_BOUNCE_ON_ACTION_FAIL);
}

/*
CCIP entrypoint to send a message
 */
fun onCCIPSend(msg: Router_CCIPSend, sender: address, value: coins) {
    val st = lazy Storage.load();

    // verify destination chain not cursed
    val rmn = st.rmnRemote.load();
    val isCursed = rmn.policy.cursedSubjects.isCursed(msg.destChainSelector as uint128);
    assert (!isCursed) throw (Router_Error.SubjectCursed);

    if (msg.feeToken == null) {
        msg.feeToken = NATIVE_GRAM
    } else if (msg.feeToken != NATIVE_GRAM) {
        return sendMessageRejected(sender, msg.queryId, Router_Error.FeePaymentsWithJettonsNotSupported as int32);
    }

    val onRampResult = st.onRamps.get(msg.destChainSelector);
    if (!onRampResult.isFound) {
        return sendMessageRejected(sender, msg.queryId, Router_Error.DestChainNotEnabled as int32);
    }
    val sendMsg = createMessage({
        bounce: BounceMode.RichBounce,
        value: 0,
        dest: onRampResult.loadValue(),
        body: OnRamp_Send { msg: msg.toCell(), metadata: Metadata{ sender, value }},
    });
    sendMsg.send(SEND_MODE_CARRY_ALL_REMAINING_MESSAGE_VALUE | SEND_MODE_BOUNCE_ON_ACTION_FAIL);
}

/// OnRamp rejected the send by throwing, so nothing was reserved. NACKs the user with OnRamp's
/// exit code, forwarding the returned value.
fun onOnRampSendBounced(msg: OnRamp_Send, errorCode: int32) {
    val ccipSend = lazy msg.msg.load();
    sendMessageRejected(msg.metadata.sender, ccipSend.queryId, errorCode);
}

// Handles an OnRamp_GetValidatedFee bounced by the OnRamp: replies to the original caller
// with Router_MessageValidationFailed and returns the remaining value.
fun onOnRampGetValidatedFeeBounced(msg: OnRamp_GetValidatedFee, errorCode: int32) {
    val context = lazy Router_GetValidatedFeeContext.fromCell(msg.context!);
    sendMessageValidationFailed(context.routerContext, msg.queryId, errorCode, msg.ccipSend, context.userContext, context.oldContextVersion);
}

/*
Handles RMNRemote curse operations by adding specified cursed subjects
and propagating updates to cached OffRamp contracts.
*/
fun onRMNRemoteCurse(st: Storage, rmn: RMNRemote, msg: Router_RMNRemoteCurse) {
    rmn.policy.curseAll(msg.subjects);
    st.rmnRemote = rmn.toCell();
    st.store();

    rmn.forwardCursedSubjects();
}

fun requireRMNCurseAdmin(rmn: RMNRemote, sender: address) {
    rmn.policy.requireCurseRole(sender);
}

fun requireRMNUncurseAdmin(rmn: RMNRemote, sender: address) {
    rmn.policy.requireUncurseRole(sender);
}

/*
Handles RMNRemote uncurse operations by removing specified cursed subjects
and propagating updates to cached OffRamp contracts.
*/
fun onRMNRemoteUncurse(st: Storage, rmn: RMNRemote, msg: Router_RMNRemoteUncurse) {
    rmn.policy.uncurseAll(msg.subjects);
    st.rmnRemote = rmn.toCell();
    st.store();

    rmn.forwardCursedSubjects();
}

fun RMNRemote.updateCursedSubjectsFee(self): coins {
    var offRampCount = 0;
    var entry = self.forwardUpdates.findFirst();
    while (entry.isFound) {
        offRampCount += 1;
        entry = self.forwardUpdates.iterateNext(entry);
    }
    return Router_Costs.updateCursedSubjects(offRampCount);
}

fun RMNRemote.requireUpdateCursedSubjectsFee(self, value: coins) {
    assert(value >= self.updateCursedSubjectsFee()) throw (Router_Error.InsufficientFee);
}

// Errors are not ignored: if any update cannot be sent, the whole transaction
// (including the curse change) is rolled back and must be retried with more value.
fun RMNRemote.forwardCursedSubjects(self) {
    var entry = self.forwardUpdates.findFirst();
    while (entry.isFound) {
        val sendMsg = createMessage({
            bounce: BounceMode.RichBounce,
            value: Router_Costs.forwardCursedSubjects(),
            dest: entry.getKey(),
            body: OffRamp_UpdateCursedSubjects { cursedSubjects: self.policy.cursedSubjects },
        });
        sendMsg.send(SEND_MODE_BOUNCE_ON_ACTION_FAIL);
        entry = self.forwardUpdates.iterateNext(entry);
    }
}

// Sends an ack to the CCIP sender once it finishes successfully.
// Only the OnRamp can call this function.
//
// sequenceDiagram
//     participant SenderAcc
//     participant Router
//     participant OnRamp
//     participant CCIPSendExecutor

//     CCIPSendExecutor ->> OnRamp:    OnRamp_ExecutorFinishedSuccessfully
//     OnRamp           ->> Router:    Router_MessageSent
//     Router           ->> SenderAcc: Router_CCIPSendACK
fun onSendACK(msg: Router_MessageSent) {
    val ackMsg = createMessage({
        bounce: BounceMode.NoBounce,
        value: 0,
        dest: msg.sender,
        body: Router_CCIPSendACK {
            queryId: msg.queryId,
            messageId: msg.messageId,
        }
    });

    ackMsg.send(SEND_MODE_CARRY_ALL_REMAINING_MESSAGE_VALUE | SEND_MODE_BOUNCE_ON_ACTION_FAIL);
}

// Sends an nack to the CCIP sender once it finishes with an error.
// Only the OnRamp can call this function.
//
// sequenceDiagram
//     participant SenderAcc
//     participant Router
//     participant OnRamp
//     participant CCIPSendExecutor

//     CCIPSendExecutor ->> OnRamp:    OnRamp_ExecutorFinishedWithError
//     OnRamp           ->> Router:    Router_MessageRejected
//     Router           ->> SenderAcc: Router_CCIPSendNACK
fun onSendNACK(msg: Router_MessageRejected) {
    sendMessageRejected(msg.sender, msg.queryId, msg.errorCode);
}

fun sendMessageRejected(sender: address, queryId: uint64, errorCode: int32) {
    val nackMsg = createMessage({
        bounce: BounceMode.NoBounce,
        value: 0,
        dest: sender,
        body: Router_CCIPSendNACK {
            queryId,
            errorCode,
        }
    });

    nackMsg.send(SEND_MODE_CARRY_ALL_REMAINING_MESSAGE_VALUE | SEND_MODE_BOUNCE_ON_ACTION_FAIL);
}

/*
The thing is at this point we still didn't go through all the preflight checks - (1) gas check for TP processing - unique per TP/Jetton, (2) rate limiter check, (3) advanced hooks check

We don't want to move funds then return if any of those fail, but ideally we do all the checks and withdraw funds sequentially.
*/
/*
withdraw path should go through the executor - so the TP needs to withdraw -> executor, which can verify the token amounts and will withdraw -> on-ramp, which can verify the executor. Finally the on-ramp withdraws from the Router - the TP accepts only transfers from the Router JettonWallet.
*/
fun onLockOrBurn(msg: Router_LockOrBurn) {
    var onRampNamespaces: map<uint32, ()> = [];
    onRampNamespaces.set(DeployableNamespace_SenderAccount, ());
    val details = lazy msg.request.load().transfer.details.load();
    val extra = TokenPool_LockOrBurnExtra {
        // The source sender paid the source-side budget; return unused TON to it.
        sendExcessesTo: details.originalSender,
        // Leave returnTo null: failed custody defaults back to the source deposit account.
        returnTo: null,
    };
    val tokenPoolLockOrBurn = createMessage({
        bounce: BounceMode.RichBounce,
        value: 0,
        dest: msg.tokenPool,
        body: TokenPool_LockOrBurn {
            queryId: msg.queryId,
            request: msg.request,
            requestedFinalityConfig: TOKEN_POOL_WAIT_FOR_FINALITY_FLAG,
            tokenArgs: null, // TODO[REFACTOR]: [NONEVM-5336] tokenArgs are not supported?
            replyTo: msg.executorAddress,
            finalizationValue: msg.finalizationValue,
            // Keep the pool's deposit-auth namespace cache in sync
            onRampNamespaces,
            extra: extra.toCell(),
        }
    });
    tokenPoolLockOrBurn.send(SEND_MODE_CARRY_ALL_REMAINING_MESSAGE_VALUE | SEND_MODE_BOUNCE_ON_ACTION_FAIL);
}

/// Deploys (idempotently) the receiver's deposit account before relaying the release/mint, so
/// the account exists when the tokens and their notification arrive. The relay is carried as
/// the init's forward payload and resumed on the account's `DepositAccount_Initialized`.
///
/// The deployment is two messages processed in order: `Deployable_Initialize` installs the
/// account, then `DepositAccount_Init` pings it. On an already-deployed account the first one
/// bounces and is ignored while the init still succeeds; on a failed deployment the init bounces
/// and fails the relay.
///
/// The account learns its jetton wallet on its first init, so it can tell which notifications are
/// deliveries of this token. While that first init waits for the
/// wallet, a concurrent relay to the same new account bounces its init (`InitPending`) and fails;
/// the message is then retried through manual execution.
///
/// sequenceDiagram
///     OffRamp        ->> Router:         Router_RelayReleaseOrMint
///     Router         ->> DepositAccount: Deployable_Initialize
///     Router         ->> DepositAccount: DepositAccount_Init
///     DepositAccount ->> Token:          RequestWalletAddress (first init only)
///     Token          ->> DepositAccount: ResponseWalletAddress
///     DepositAccount ->> Router:         DepositAccount_Initialized
///     Router         ->> TokenPool:      TokenPool_ReleaseOrMint
fun onRelayReleaseOrMint(msg: Router_RelayReleaseOrMint) {
    val request = lazy msg.request.load();
    val details = lazy request.transfer.details.load();
    val account = receiverAccount(details.receiver, details.localToken);

    var beneficiaries: map<address, ()> = [];
    beneficiaries.set(details.receiver, ());
    // An existing account rejects the deploy and keeps its value, which the init reply that
    // follows carries back to this relay.
    val deploy = createMessage({
        bounce: BounceMode.NoBounce,
        value: DEPLOYABLE_INIT_VALUE,
        dest: account,
        body: Deployable_Initialize {
            stateInit: ContractState {
                code: depositAccountCompiledCode(),
                data: DepositAccount_Data {
                    owner: contract.getAddress(),
                    user: details.receiver,
                    token: details.localToken,
                    beneficiaries,
                }.toCell(),
            },
        },
    });
    deploy.send(SEND_MODE_PAY_FEES_SEPARATELY | SEND_MODE_BOUNCE_ON_ACTION_FAIL);

    // The rest of the inbound value funds the init and the relay that follows it.
    reserveGramsOnBalance(0, RESERVE_MODE_INCREASE_BY_ORIGINAL_BALANCE | RESERVE_MODE_BOUNCE_ON_ACTION_FAIL);
    val init = createMessage({
        bounce: BounceMode.RichBounce,
        value: 0,
        dest: account.calculateAddress(),
        body: DepositAccount_Init {
            queryId: msg.queryId,
            context: msg.toCell(),
        },
    });
    // SAFETY: reserveGramsOnBalance keeps the Router's original balance, only the inbound value is sent.
    init.send(SEND_MODE_CARRY_ALL_BALANCE | SEND_MODE_BOUNCE_ON_ACTION_FAIL);
}

/// Routes a `DepositAccount_Initialized` to the leg that initiated the deployment, told apart by the
/// context the Router echoed through `DepositAccount_Init.context`. Each leg verifies the
/// sender against its own derived account address.
fun onDepositAccountInitialized(msg: DepositAccount_Initialized, sender: address) {
    val context = lazy Router_DepositAccountInitContext.fromCell(msg.context!);
    match (context) {
        Router_RelayReleaseOrMint => {
            onReceiverAccountReady(context, sender);
        }
        Router_SenderAccountContext => {
            onSenderAccountReady(context, msg, sender);
        }
    }
}

/// Resumes a release/mint relay once the receiver's deposit account confirmed it exists.
fun onReceiverAccountReady(relay: Router_RelayReleaseOrMint, sender: address) {
    val request = lazy relay.request.load();
    val details = lazy request.transfer.details.load();
    assert (sender == receiverAccount(details.receiver, details.localToken).calculateAddress()) throw (Router_Error.SenderIsNotDepositAccount);
    // The lane may have been cursed while the account was being initialized.
    val st = lazy Storage.load();
    if (isCursed(st, relay.sourceChainSelector)) {
        return sendDepositAccountInitFailure(relay, Router_Error.SubjectCursed as int32);
    }

    val tokenPoolReleaseOrMint = createMessage({
        bounce: BounceMode.RichBounce,
        value: 0,
        dest: relay.tokenPool,
        body: TokenPool_ReleaseOrMint {
            queryId: relay.queryId,
            request: relay.request,
            requestedFinalityConfig: relay.requestedFinalityConfig,
            replyTo: relay.replyTo,
            delivery: TokenPool_ReleaseOrMintDelivery {
                recipient: sender,
                forwardTonAmount: DepositAccount_DELIVERY_FORWARD_VALUE,
                // The account routes the transfer notification to the ReceiveExecutor.
                forwardPayload: DepositAccount_Notify { notify: relay.replyTo }.toCell(),
            }.toCell(),
            sendExcessesTo: relay.sendExcessesTo,
        },
    });
    tokenPoolReleaseOrMint.send(SEND_MODE_CARRY_ALL_REMAINING_MESSAGE_VALUE | SEND_MODE_BOUNCE_ON_ACTION_FAIL);
}

/// A deposit account could not learn its jetton wallet. A relay fails before the pool is called, so
/// no rate limit was consumed.
fun onDepositAccountWalletUnavailable(msg: DepositAccount_WalletUnavailable, sender: address) {
    val context = lazy Router_DepositAccountInitContext.fromCell(msg.context!);
    match (context) {
        Router_RelayReleaseOrMint => {
            val request = lazy context.request.load();
            val details = lazy request.transfer.details.load();
            assert (sender == receiverAccount(details.receiver, details.localToken).calculateAddress()) throw (Router_Error.SenderIsNotDepositAccount);

            sendDepositAccountInitFailure(context, Router_Error.DepositAccountWalletUnavailable as int32);
        }
        Router_SenderAccountContext => {
            assert (sender == senderAccountAddress(context.user, context.token)) throw (Router_Error.SenderIsNotSenderAccount);
            sendSenderAccountFailed(context.user, msg.queryId, Router_Error.DepositAccountWalletUnavailable as int32, context.userContext);
        }
    }
}

fun sendSenderAccountFailed(user: address, queryId: uint64, errorCode: int32, context: cell?) {
    val failed = createMessage({
        bounce: BounceMode.NoBounce,
        value: 0,
        dest: user,
        body: Router_SenderAccountFailed { queryId, errorCode, context },
    });
    failed.send(SEND_MODE_CARRY_ALL_REMAINING_MESSAGE_VALUE | SEND_MODE_BOUNCE_ON_ACTION_FAIL);
}

fun sendDepositAccountInitFailure(relay: Router_RelayReleaseOrMint, errorCode: int32) {
    val st = lazy Storage.load();
    val offRamp = st.offRamps.mustGet(relay.sourceChainSelector, Router_Error.SourceChainNotEnabled);
    sendReleaseOrMintRelayFailure(
        offRamp,
        relay.sourceChainSelector,
        relay.replyTo,
        relay.queryId,
        relay.tokenPool,
        errorCode,
    );
}

/// Relays the delivery confirmation to the pool, which emits `ReleasedOrMinted`.
fun onTokenTransferDelivered(msg: Router_TokenTransferDelivered) {
    val delivered = createMessage({
        bounce: BounceMode.NoBounce,
        value: 0,
        dest: msg.tokenPool,
        body: TokenPool_ReleaseOrMintDelivered {
            queryId: msg.queryId,
            replyTo: msg.replyTo,
            transfer: msg.transfer,
        },
    });
    delivered.send(SEND_MODE_CARRY_ALL_REMAINING_MESSAGE_VALUE | SEND_MODE_BOUNCE_ON_ACTION_FAIL);
}

/// The receiver accounts the message's tokens were delivered to, index-aligned with
/// `message.tokenAmounts` (empty when the message carries no tokens).
fun receiverAccountsOf(receiver: address, message: Cell<Any2TVMMessage>): array<address> {
    var accounts: array<address> = [];
    val any2tvm = lazy message.load();
    if (any2tvm.tokenAmounts != null) {
        var tokenAmounts = any2tvm.tokenAmounts.iter();
        while (!tokenAmounts.empty()) {
            val tokenAmount = tokenAmounts.next();
            accounts.push(receiverAccount(receiver, tokenAmount.token).calculateAddress());
        }
    }
    return accounts;
}

fun receiverAccount(receiver: address, token: address): AutoDeployAddress {
    return Router.receiverAccount(contract.getAddress(), receiver, token, deployableCompiledCode());
}

/*
Handles contract upgrade requests using the Upgradeable pattern. Invokes the
upgrade process with the current migrate function and version metadata.
*/
fun onUpgrade(msg: Upgradeable_Upgrade) {
    Upgradeable{ migrate, version }.upgrade(msg);
}

/*
Verifies that the caller corresponds to the onramp associated with the given chain selector
*/
fun assertSenderIsOnRamp(st: Storage, destChainSelector: uint64, sender: address) {
    val onRampAddress = st.onRamps.mustGet(destChainSelector, Router_Error.DestChainNotEnabled);
    assert (sender == onRampAddress) throw (Router_Error.NotOnRamp);
}

/// Enforces the Router's authoritative RMN policy for a remote chain.
///
/// Token pools can additionally enforce an independently managed local curse
/// policy. A transfer is admitted only when both policy domains allow it.
fun assertNotCursed(st: Storage, remoteChainSelector: uint64) {
    assert (!isCursed(st, remoteChainSelector)) throw (Router_Error.SubjectCursed);
}

fun isCursed(st: Storage, remoteChainSelector: uint64): bool {
    return st.rmnRemote.load().policy.cursedSubjects.isCursed(remoteChainSelector as uint128);
}

fun sendLockOrBurnFailure(
    executor: address,
    queryId: uint64,
    tokenPool: address,
    errorCode: int32,
    mode: int = SEND_MODE_CARRY_ALL_REMAINING_MESSAGE_VALUE,
) {
    val failed = createMessage({
        bounce: BounceMode.NoBounce,
        value: 0,
        dest: executor,
        body: Router_LockOrBurnFailed { queryId, tokenPool, errorCode },
    });
    failed.send(mode | SEND_MODE_BOUNCE_ON_ACTION_FAIL);
}

/// Reports an inbound release/mint failure to the OffRamp that owns the lane.
/// The OffRamp is the executor's sole authority (mirrors EVM), so the Router
/// never talks to the executor directly. `replyTo` is the executor to fail.
fun sendReleaseOrMintRelayFailure(
    offRamp: address,
    sourceChainSelector: uint64,
    replyTo: address,
    queryId: uint64,
    tokenPool: address,
    errorCode: int32,
) {
    val failed = createMessage({
        bounce: BounceMode.NoBounce,
        value: 0,
        dest: offRamp,
        body: Router_TokenPoolReleaseOrMintFailed {
            queryId,
            sourceChainSelector,
            replyTo,
            tokenPool,
            errorCode,
        },
    });
    failed.send(SEND_MODE_CARRY_ALL_REMAINING_MESSAGE_VALUE | SEND_MODE_BOUNCE_ON_ACTION_FAIL);
}

@method_id(1000)
fun migrate(storage: cell, version: slice): cell {
    requireSupportedVersion(version);
    val old = Router_Storage_V1_6_0.fromCell(storage);
    val oldRMN = old.rmnRemote.load();
    // Ensure that the already configured wrapped native token matches the expected NATIVE_GRAM value to prevent inconsistencies during the migration.
    assert(old.wrappedNative == NATIVE_GRAM) throw (Upgradeable_Error.VersionMismatch);

    // The policy starts unseeded: the legacy RMN administrator keeps curse,
    // uncurse and role management as the implicit bearer of all three roles.
    var policy = CursePolicy.empty(oldRMN.admin);
    policy.cursedSubjects = oldRMN.cursedSubjects;
    return Storage {
        id: old.id,
        ownable: old.ownable,
        onRamps: old.onRamps,
        offRamps: old.offRamps,
        rmnRemote: RMNRemote {
            policy,
            forwardUpdates: oldRMN.forwardUpdates,
        }.toCell(),
    }.toCell();
}

// Persisted RMNRemote layout before curse and uncurse callers were separated.
// Keep this local to the migration boundary.
struct Router_RMNRemote_V1_6_0 {
    admin: Ownable2Step;
    cursedSubjects: CursedSubjects;
    forwardUpdates: map<address, ()> = [];
}

struct Router_Storage_V1_6_0 {
    id: uint32;
    ownable: Ownable2Step;
    wrappedNative: address;
    onRamps: map<uint64, address> = [];
    offRamps: map<uint64, address> = [];
    rmnRemote: Cell<Router_RMNRemote_V1_6_0>;
}

@method_id(1001)
fun version(): slice { return CONTRACT_VERSION; }

get fun verifyNotCursed(subject: uint128): bool {
    val st = lazy Storage.load();
    val rmn = st.rmnRemote.load();
    return !rmn.policy.cursedSubjects.isCursed(subject);
}

get fun cursedSubjects(): lisp_list<uint128> {
    val st = lazy Storage.load();
    val rmn = st.rmnRemote.load();
    return keysLispList(rmn.policy.cursedSubjects.data);
}

/// Minimum value to attach to curse, uncurse and sync messages.
get fun rmn_updateCursedSubjectsFee(): coins {
    return Storage.load().rmnRemote.load().updateCursedSubjectsFee();
}

/// Gets the current owner of the contract.
get fun owner(): address {
    val st = lazy Storage.load();
    return st.ownable.get_owner();
}

/// Gets the pending owner of the contract, if any.
get fun pendingOwner(): address? {
    val st = lazy Storage.load();
    return st.ownable.get_pendingOwner();
}

/// Gets the current RMN curse administrator. Distinct from `owner()`, which
/// governs the Router contract itself.
get fun rmn_owner(): address {
    val st: Storage = lazy Storage.load();
    return st.rmnRemote.load().policy.admin.get_owner();
}

/// Gets the pending owner of the contract, if any.
get fun rmn_pendingOwner(): address? {
    val st = lazy Storage.load();
    return st.rmnRemote.load().policy.admin.get_pendingOwner();
}

get fun rmn_hasRole(role: uint256, account: address): bool {
    return Storage.load().rmnRemote.load().policy.hookTrait__AccessControl().hasRole(role, account);
}

get fun rmn_getRoleAdmin(role: uint256): uint256 {
    return Storage.load().rmnRemote.load().policy.hookTrait__AccessControl().getRoleAdmin(role);
}

/// Effective curse authority. `rmn_hasRole` alone under-reports, because the
/// RMN owner is an implicit role bearer; tooling must read these instead.
get fun rmn_canCurse(account: address): bool {
    return Storage.load().rmnRemote.load().policy.canCurse(account);
}

get fun rmn_canUncurse(account: address): bool {
    return Storage.load().rmnRemote.load().policy.canUncurse(account);
}

get fun typeAndVersion(): (slice, slice) {
    return (Router_FACILITY_NAME.literalSlice(), CONTRACT_VERSION);
}

get fun facilityId(): uint16  {
    return Router_FACILITY_ID;
}

get fun errorCode(local: uint16): uint16 {
    return getErrorCode(Router_FACILITY_NAME.crc32(), local);
}

get fun onRamp(destChainSelector: uint64): address {
    val st = lazy Storage.load();
    return st.onRamps.mustGet(destChainSelector, Router_Error.DestChainNotEnabled);
}

get fun offRamp(sourceChainSelector: uint64): address {
    val st = lazy Storage.load();
    return st.offRamps.mustGet(sourceChainSelector, Router_Error.SourceChainNotEnabled);
}

struct Ramp {
    chainSelector: uint64
    ramp: address
}

get fun onRamps(): lisp_list<Ramp> {
    val st = lazy Storage.load();
    var onRamps: lisp_list<Ramp> = [];
    var r = st.onRamps.findFirst();
    while (r.isFound) {
        onRamps.prependHead(Ramp {
            chainSelector: r.getKey(),
            ramp: r.loadValue(),
        });
        r = st.onRamps.iterateNext(r);
    }
    return onRamps;
}

get fun offRamps(): lisp_list<Ramp> {
    val st = lazy Storage.load();
    var offRamps: lisp_list<Ramp> = [];
    var r = st.offRamps.findFirst();
    while (r.isFound) {
        offRamps.prependHead(Ramp {
            chainSelector: r.getKey(),
            ramp: r.loadValue(),
        });
        r = st.offRamps.iterateNext(r);
    }
    return offRamps;
}

get fun destChainSelectors(): lisp_list<uint64> {
    val st = lazy Storage.load();
    val d = st.onRamps;
    return keysLispList(d);
}

/// Returns the deposit account where off-ramped `token` for `receiver` is delivered.
get fun receiverAccountAddress(receiver: address, token: address): address {
    return receiverAccount(receiver, token).calculateAddress();
}

get fun reserve(): coins {
    return RESERVE;
}
