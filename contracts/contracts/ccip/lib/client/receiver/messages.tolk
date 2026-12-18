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

struct Receiver_InMessagePartial { // Tolk compiler doesn't allow passing builtin InMessage as argument of a function
    senderAddress: address;
    valueCoins: coins;
    // Forward fee the Router paid for this message. An upper bound for the bounce's forward fee.
    originalForwardFee: coins;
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
    // Value to attach to the confirmation message, defaults to the message's `responseValue`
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
/// A rejected confirmation leaves the message in progress; the receiver can claim it later by
/// resending Router_CCIPReceiveConfirm with the same `execId`.
fun Receiver_CCIPReceiveV2.validateAndConfirm(self, opts: Receiver_ValidateOptions) {
    // Standard for every receiver to implement:

    val confirmation = self.validate(opts);

    // 5. Enqueue CCIPReceiveConfirm to the Router
    confirmation.send();
}

fun Receiver_CCIPReceiveV2.validate(self, opts: Receiver_ValidateOptions): Receiver_Confirmation  {
    // 1. Check that Receiver_CCIPReceiveV2 comes only from the Router
    assert (opts.inMsg.senderAddress == opts.router) throw (Receiver_Error.Unauthorized);

    // 2. Prepare the confirmation and estimate its forward fee
    val receiveConfirm = createMessage({
        bounce: BounceMode.RichBounce,
        value: opts.confirmationMsg.value ?? self.responseValue,
        dest: opts.inMsg.senderAddress,
        body: Router_CCIPReceiveConfirm {
            queryId: self.queryId,
            execId: self.execId,
        }
    });
    val sendMode = opts.confirmationMsg.sendMode | SEND_MODE_BOUNCE_ON_ACTION_FAIL;

    // Pass the real mode so the estimate uses the value the send will attach (+64 adds the
    // incoming value, +128 the balance). The fee only moves if that wider value overflows the
    // message root and spills the body into a ref; root bits are paid by the lump price.
    val fwdFee = receiveConfirm.estimateFeeWithoutSending(sendMode);

    // 3. Check that the value covers the receiver's own work plus whichever response is taken:
    // the confirmation (its value and fees) or the bounce (paid out of `responseValue`)
    val bouncedMsgFwdFee = opts.inMsg.originalForwardFee;
    val totalResponseCost = max(bouncedMsgFwdFee, fwdFee) + self.responseValue;
    assert (opts.inMsg.valueCoins >= opts.minAcceptanceValue + totalResponseCost) throw (Receiver_Error.LowValue);

    // 4. Cap gas at what the message can pay with `responseValue` set aside: if the compute phase
    // burns the whole limit, the TX reverts with exitCode -14 and the remaining value pays the
    // bounce's forward fee.
    // calculateGasFee would return the flat price, i.e. the price of `flat_gas_limit` gas units
    // instead of the price of one gas unit
    val gasPrice = calculateGasFeeWithoutFlatPrice(contract.getAddress().getWorkchain(), 1);
    // floor division, so the limit never buys more gas than `valueCoins - responseValue`
    val gasLimit = (opts.inMsg.valueCoins - self.responseValue) / gasPrice;
    setGasLimit(gasLimit);

    return Receiver_Confirmation { message: receiveConfirm, sendMode };
}

struct Receiver_Confirmation {
    message: OutMessage;
    sendMode: int;
}

fun Receiver_Confirmation.send(self) {
    self.message.send(self.sendMode);
}

/// Confirmation sent back to the Router after the receiver accepted the message
struct (0x1e55bbf6) Router_CCIPReceiveConfirm {
    queryId: uint64;
    execId: ReceiveExecutionID;
}