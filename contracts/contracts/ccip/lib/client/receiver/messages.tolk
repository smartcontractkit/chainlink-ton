// SPDX-License-Identifier: MIT
import "@stdlib/gas-payments"
import "errors"
import "types"

struct (0x5b4bc7a6) Receiver_CCIPReceiveV2 {
    // execId identifies the message
    execId: uint192;
    queryId: uint64;
    /// Set by the Router: value reserved for the response. It is minimum value to be attached to
    /// `Router_CCIPReceiveConfirm`.
    responseValue: coins;
    message: Cell<Any2TVMMessage>;
    /// Router-owned receiver accounts (deposit accounts) the tokens were delivered to,
    /// index-aligned with `message.tokenAmounts`. Empty when the message carries no tokens.
    receiverAccounts: array<address>;
}

/// Fields of the incoming message needed to validate its value and estimate the bounce fee.
struct Receiver_InMessagePartial { // Tolk compiler doesn't allow passing builtin InMessage as argument of a function
    senderAddress: address;
    valueCoins: coins;
    valueExtra: ExtraCurrenciesMap;
    body: slice;
}

struct Receiver_ValidateOptions {
    // Router address
    router: address;
    // Minimum value the receiver itself consumes: its compute gas and the forward and action fees
    // of the messages it sends besides the confirmation. The message must carry this on top of the
    // response cost, or `validateAndConfirm` rejects it with LowValue.
    minAcceptanceValue: coins;
    // Original incoming message
    inMsg: Receiver_InMessagePartial;
    // How the confirmation message is sent; see `Receiver_ConfirmOpts`
    confirmationMsg: Receiver_ConfirmOpts;
};

/// Options for sending the confirmation message.
///
/// The confirmation goes to the Router. Receivers that send nothing besides the confirmation can use
/// `Receiver_ConfirmOpts.forwardRemainingValue()` to return all remaining value.
struct Receiver_ConfirmOpts {
    // Value to attach to the confirmation message, defaults to the message's `responseValue`.
    // It must be at least `responseValue`, unless `sendMode` carries all the balance or all the
    // remaining message value.
    value: coins? = null;
    // Send mode for the confirmation message; `SEND_MODE_BOUNCE_ON_ACTION_FAIL` is always added
    sendMode: uint8 = SEND_MODE_PAY_FEES_SEPARATELY;
}

/// Returns a `Receiver_ConfirmOpts` that attaches all remaining inbound message value to the
/// confirmation, leaving no unused value on the receiver.
///
/// **WARNING**: If the Receiver sends other messages besides the confirmation, forwarding all remaining value may result in the TX consuming more GRAM than received, decreasing the balance of the contract.
fun Receiver_ConfirmOpts.forwardRemainingValue(): Receiver_ConfirmOpts {
    return Receiver_ConfirmOpts {
        value: 0,
        sendMode: SEND_MODE_CARRY_ALL_REMAINING_MESSAGE_VALUE,
    }
}

/// Validates an incoming `Receiver_CCIPReceiveV2`, reserves the response budget and enqueues
/// `Router_CCIPReceiveConfirm`. Call it before any other action, so the receiver's own work runs
/// under the gas cap and the message keeps enough value to answer or bounce.
///
/// Use `validate` + `Receiver_Confirmation.send(sentValue)` instead when the receiver sends
/// messages besides the confirmation, so the send can verify that the confirmation still carries
/// the response budget.
///
/// A rejected confirmation leaves the message in progress; the receiver can claim it later by
/// resending Router_CCIPReceiveConfirm with the same `execId`.
fun Receiver_CCIPReceiveV2.validateAndConfirm(self, opts: Receiver_ValidateOptions) {
    // Standard for every receiver to implement:

    val confirmation = self.validate(opts);

    // 5. Enqueue CCIPReceiveConfirm to the Router. Nothing else is sent, so nothing reduces
    // the value the confirmation will carry.
    confirmation.send(0);
}

/// Forward fee of a `RichBounce` of `self.body`, with the body inlined like the bounce phase.
/// Only cells outside the message root are charged: `self.body`, and the encoded size of
/// `self.valueCoins` and `valueExtra` inside `originalInfo`. The remaining fields are
/// fixed-size or inline root bits (prefix, phase, exit code, compute phase, `createdLt`/`createdAt`,
/// message value, destination and bounce flag), so their values do not affect the fee.
fun Receiver_InMessagePartial.estimateRichBounceFwdFee(self): coins {
    val simulatedBounce = createMessage({
        bounce: BounceMode.NoBounce,
        value: 0,
        dest: self.senderAddress,
        body: UnsafeBodyNoRef {
            forceInline: RichBounceBody {
                originalBody: self.body.toCell(),
                originalInfo: RichBounceOriginalMsgInfo {
                    valueCoins: self.valueCoins,
                    valueExtra: self.valueExtra,
                    createdLt: 0,
                    createdAt: 0,
                }.toCell(),
                bouncedByPhase: 1,
                exitCode: 0,
                computePhase: RichBounceComputePhaseInfo { gasUsed: 0, vmSteps: 0 },
            },
        },
    });
    return simulatedBounce.estimateFeeWithoutSending(SEND_MODE_REGULAR);
}

/// Builds the confirmation message and returns it together with the minimum incoming value that
/// passes the `LowValue` check.
fun buildConfirmationAndCalculateRequiredValue(
    queryId: uint64,
    execId: ReceiveExecutionID,
    responseValue: coins,
    opts: Receiver_ValidateOptions,
): (Receiver_Confirmation, coins) {
    val confirmationValue = opts.confirmationMsg.value ?? responseValue;
    val receiveConfirm = createMessage({
        bounce: BounceMode.RichBounce,
        value: confirmationValue,
        dest: opts.inMsg.senderAddress,
        body: Router_CCIPReceiveConfirm {
            queryId,
            execId,
        }
    });
    val sendMode = opts.confirmationMsg.sendMode | SEND_MODE_BOUNCE_ON_ACTION_FAIL;

    // The response budget has to be attached explicitly, unless a carry-all mode provides it.
    val carriesAll = (sendMode & (SEND_MODE_CARRY_ALL_BALANCE | SEND_MODE_CARRY_ALL_REMAINING_MESSAGE_VALUE)) != 0;
    assert (carriesAll || confirmationValue >= responseValue) throw (Receiver_Error.LowValue);

    // Pass the real mode so the estimate uses the value the send will attach (+64 adds the
    // incoming value, +128 the balance). The fee only moves if that wider value overflows the
    // message root and spills the body into a ref; root bits are paid by the lump price.
    val confirmationFwdFee = receiveConfirm.estimateFeeWithoutSending(sendMode);
    val bouncedMsgFwdFee = opts.inMsg.estimateRichBounceFwdFee();
    val requiredValue =
        opts.minAcceptanceValue + max(bouncedMsgFwdFee, confirmationFwdFee) + responseValue;

    return (
        Receiver_Confirmation {
            message: receiveConfirm,
            sendMode,
            responseValue,
            inboundValue: opts.inMsg.valueCoins,
        },
        requiredValue
    );
}

fun Receiver_CCIPReceiveV2.validate(self, opts: Receiver_ValidateOptions): Receiver_Confirmation  {
    // 1. Check that Receiver_CCIPReceiveV2 comes only from the Router
    assert (opts.inMsg.senderAddress == opts.router) throw (Receiver_Error.Unauthorized);

    // 2. Build the confirmation and calculate the minimum incoming value.
    val (confirmation, requiredValue) = buildConfirmationAndCalculateRequiredValue(
        self.queryId,
        self.execId,
        self.responseValue,
        opts,
    );
    assert (opts.inMsg.valueCoins >= requiredValue) throw (Receiver_Error.LowValue);

    // 3. Cap gas at what the message can pay with `responseValue` set aside: if the compute phase
    // burns the whole limit, the TX reverts with exitCode -14 and the remaining value pays the
    // bounce's forward fee.
    // calculateGasFee would return the flat price, i.e. the price of `flat_gas_limit` gas units
    // instead of the price of one gas unit
    val gasPrice = calculateGasFeeWithoutFlatPrice(contract.getAddress().getWorkchain(), 1);
    // floor division, so the limit never buys more gas than `valueCoins - responseValue`
    val gasLimit = (opts.inMsg.valueCoins - self.responseValue) / gasPrice;
    setGasLimit(gasLimit);

    return confirmation;
}

/// Gas units still to be consumed after the confirmation check: `SENDRAWMSG`, the return from
/// `send`, and the end of the compute phase. It upper-bounds the part of the gas fee that is not
/// known yet when the check runs (gas is settled at the end of the compute phase).
const CONFIRMATION_CHECK_GAS_RESERVE = 3000

struct Receiver_Confirmation {
    message: OutMessage;
    sendMode: int;
    // Minimum value the confirmation must carry; set from the inbound message
    responseValue: coins;
    // Value credited by the inbound message, used by the carry-all-remaining-value mode
    inboundValue: coins;
}

/// Sends the confirmation after checking that a carry-all mode leaves at least `responseValue`
/// for it (before the message's own forwarding fee, which `requiredValue` already accounts for).
///
/// `sentValue` is the total amount that the action phase subtracts from the balance before this
/// message: attached values plus separately paid forwarding fees of the messages already sent,
/// and any amount already reserved on the balance. Pass 0 when the confirmation is the only
/// action. The check runs in the compute phase, so a failure bounces with the inbound value
/// instead of letting the receiver answer with an under-funded confirmation.
///
/// `SEND_MODE_CARRY_ALL_REMAINING_MESSAGE_VALUE` is verified against the inbound value, so it must
/// not follow a message that already consumed the remaining message value (any carry-all send).
fun Receiver_Confirmation.send(self, sentValue: coins) {
    val workchain = contract.getAddress().getWorkchain();
    // `getOriginalBalance()` is the balance at the start of the compute phase: it already includes
    // the inbound value, and is not reduced by the gas fees consumed so far (gas is settled at the
    // end of the compute phase). Subtract both to get what the confirmation will carry.
    val gasFee = calculateGasFee(
        workchain,
        getGasConsumedAtTheMoment() + CONFIRMATION_CHECK_GAS_RESERVE,
    );
    if ((self.sendMode & SEND_MODE_CARRY_ALL_BALANCE) != 0) {
        assert (contract.getOriginalBalance() - gasFee - sentValue >= self.responseValue) throw (Receiver_Error.LowValue);
    } else if ((self.sendMode & SEND_MODE_CARRY_ALL_REMAINING_MESSAGE_VALUE) != 0) {
        // This mode carries the inbound message value, not the contract balance.
        assert (self.inboundValue - gasFee >= self.responseValue) throw (Receiver_Error.LowValue);
    }
    self.message.send(self.sendMode);
}

/// Confirmation sent back to the Router after the receiver accepted the message
struct (0x1e55bbf6) Router_CCIPReceiveConfirm {
    queryId: uint64;
    execId: ReceiveExecutionID;
}