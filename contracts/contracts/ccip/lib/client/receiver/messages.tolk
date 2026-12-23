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
    // Original incoming message
    inMsg: Receiver_InMessagePartial;
};

/// Advanced options for the confirmation message.
///
/// Prefer `validateAndConfirm`, `validateAndPrepareConfirm` and
/// `validateAndPrepareConfirmWithFixedValue`, which select the safe modes for you. Here the caller
/// owns the mode and, for carry-all modes, the reserve.
///
/// `SEND_MODE_BOUNCE_ON_ACTION_FAIL` is always added and `SEND_MODE_IGNORE_ERRORS` is rejected, so a
/// failed action always bounces.
struct Receiver_ConfirmOpts {
    // Value to attach to the confirmation message, defaults to the message's `responseValue`.
    // It must be at least `responseValue`, unless `sendMode` carries all the balance or all the
    // remaining message value.
    value: coins? = null;
    // Send mode for the confirmation message
    sendMode: uint8 = SEND_MODE_PAY_FEES_SEPARATELY;
}

/// Validates an incoming `Receiver_CCIPReceiveV2` and enqueues `Router_CCIPReceiveConfirm`.
///
/// Use it when the confirmation is the only message the receiver sends: the Router receives
/// everything left of the inbound value and the receiver's own balance is preserved. Call it
/// before any other action, so the response runs under the gas cap.
///
/// A rejected confirmation leaves the message in progress; the receiver can claim it later by
/// resending Router_CCIPReceiveConfirm with the same `execId`.
fun Receiver_CCIPReceiveV2.validateAndConfirm(self, opts: Receiver_ValidateOptions) {
    val confirmation = self.validateAndPrepareConfirm(opts);

    // Enqueue CCIPReceiveConfirm to the Router. Nothing else is sent, so nothing reduces the value
    // the confirmation will carry.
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

/// Confirmation strategy: carry everything left of the inbound value after the receiver's own
/// messages, keeping the receiver's original balance.
struct Receiver_ConfirmCarryRemaining {}

/// Confirmation strategy: attach exactly `value`.
struct Receiver_ConfirmFixedValue {
    value: coins;
}

/// Confirmation strategy: caller-provided value and send mode. The caller owns the reserve for
/// carry-all modes.
struct Receiver_ConfirmRaw {
    value: coins;
    sendMode: int;
}

// Every strategy exposes the same interface, used by `buildConfirmationAndCalculateRequiredValue`:
// - `attachValue()`: value to attach to the confirmation message;
// - `messageMode()`: send mode before `SEND_MODE_BOUNCE_ON_ACTION_FAIL` is added;
// - `responseCost()`: part of the required incoming value allocated to the confirmation, excluding
//   its forward fee (added once by the builder).

/// No value is attached: `SEND_MODE_CARRY_ALL_BALANCE` supplies it.
fun Receiver_ConfirmCarryRemaining.attachValue(self): coins {
    return 0;
}

/// `SEND_MODE_CARRY_ALL_BALANCE`; `Receiver_Confirmation.send` reserves the original balance first.
fun Receiver_ConfirmCarryRemaining.messageMode(self): int {
    return SEND_MODE_CARRY_ALL_BALANCE;
}

/// `responseValue` is allocated to the confirmation.
fun Receiver_ConfirmCarryRemaining.responseCost(self, responseValue: coins): coins {
    return responseValue;
}

/// The fixed value to attach.
fun Receiver_ConfirmFixedValue.attachValue(self): coins {
    return self.value;
}

/// `SEND_MODE_PAY_FEES_SEPARATELY`, so the Router receives exactly `value`.
fun Receiver_ConfirmFixedValue.messageMode(self): int {
    return SEND_MODE_PAY_FEES_SEPARATELY;
}

/// `value` is allocated to the confirmation.
fun Receiver_ConfirmFixedValue.responseCost(self, responseValue: coins): coins {
    return self.value;
}

/// The explicit value resolved from `Receiver_ConfirmOpts.value`.
fun Receiver_ConfirmRaw.attachValue(self): coins {
    return self.value;
}

/// The caller-provided mode; the builder adds the bounce bit and rejects `SEND_MODE_IGNORE_ERRORS`.
fun Receiver_ConfirmRaw.messageMode(self): int {
    return self.sendMode;
}

/// `responseValue` for carry-all modes (they supply the value), the explicit value otherwise.
fun Receiver_ConfirmRaw.responseCost(self, responseValue: coins): coins {
    val carriesAll = (self.sendMode & (SEND_MODE_CARRY_ALL_BALANCE | SEND_MODE_CARRY_ALL_REMAINING_MESSAGE_VALUE)) != 0;
    return carriesAll ? responseValue : self.value;
}

/// Validates an incoming `Receiver_CCIPReceiveV2` and returns the confirmation to send after the
/// receiver's own messages. The confirmation carries whatever is left of the inbound value and the
/// receiver's original balance is reserved automatically.
///
/// Pass the total value of the messages sent before it to `Receiver_Confirmation.send`.
fun Receiver_CCIPReceiveV2.validateAndPrepareConfirm(
    self,
    opts: Receiver_ValidateOptions,
): Receiver_Confirmation<Receiver_ConfirmCarryRemaining> {
    return validateAndPrepareConfirmWithSpec(self, opts, Receiver_ConfirmCarryRemaining {});
}

/// Validates an incoming `Receiver_CCIPReceiveV2` and returns a confirmation that attaches exactly
/// `value`, with the forwarding fee paid separately.
///
/// `value` must be at least `responseValue`. Anything left after it stays on the receiver; use
/// `validateAndPrepareConfirm` instead to return the excess to the Router.
fun Receiver_CCIPReceiveV2.validateAndPrepareConfirmWithFixedValue(
    self,
    opts: Receiver_ValidateOptions,
    value: coins,
): Receiver_Confirmation<Receiver_ConfirmFixedValue> {
    return validateAndPrepareConfirmWithSpec(self, opts, Receiver_ConfirmFixedValue { value });
}

/// Validates an incoming `Receiver_CCIPReceiveV2` and builds the confirmation from raw options.
///
/// Advanced: unlike `validateAndPrepareConfirm` and `validateAndPrepareConfirmWithFixedValue`, the
/// caller owns the send mode and, for carry-all modes, the reservation of the original balance.
/// The response-budget checks still run in `Receiver_Confirmation.send`.
fun Receiver_CCIPReceiveV2.validateAndPrepareConfirmWithRawOpts(
    self,
    opts: Receiver_ValidateOptions,
    raw: Receiver_ConfirmOpts,
): Receiver_Confirmation<Receiver_ConfirmRaw> {
    return validateAndPrepareConfirmWithSpec(self, opts, Receiver_ConfirmRaw {
        value: raw.value ?? self.responseValue,
        sendMode: raw.sendMode as int,
    });
}

/// Internal helper behind the `validateAndPrepareConfirm*` entry points.
fun validateAndPrepareConfirmWithSpec<TSpec>(
    ccipReceive: Receiver_CCIPReceiveV2,
    opts: Receiver_ValidateOptions,
    spec: TSpec,
): Receiver_Confirmation<TSpec> {
    // 1. Check that Receiver_CCIPReceiveV2 comes only from the Router
    assert (opts.inMsg.senderAddress == opts.router) throw (Receiver_Error.Unauthorized);

    // 2. Build the confirmation and calculate the minimum incoming value.
    val (confirmation, requiredValue) = buildConfirmationAndCalculateRequiredValue<TSpec>(
        ccipReceive.queryId,
        ccipReceive.execId,
        ccipReceive.responseValue,
        opts,
        spec,
    );
    assert (opts.inMsg.valueCoins >= requiredValue) throw (Receiver_Error.LowValue);

    // 3. Cap gas at what the message can pay with `requiredValue` set aside. It includes the
    // forward fee of the bounce: if the compute phase burns the whole limit, the TX fails with
    // exitCode -14 and the bounce still delivers `responseValue` to the Router.
    // calculateGasFee would return the flat price, i.e. the price of `flat_gas_limit` gas units
    // instead of the price of one gas unit
    val gasPrice = calculateGasFeeWithoutFlatPrice(contract.getAddress().getWorkchain(), 1);
    // floor division, so the limit never buys more gas than `valueCoins - requiredValue`
    val gasLimit = (opts.inMsg.valueCoins - requiredValue) / gasPrice;
    setGasLimit(gasLimit);

    return confirmation;
}

/// Builds the confirmation message and returns it together with the minimum incoming value that
/// passes the `LowValue` check.
fun buildConfirmationAndCalculateRequiredValue<TSpec>(
    queryId: uint64,
    execId: ReceiveExecutionID,
    responseValue: coins,
    opts: Receiver_ValidateOptions,
    spec: TSpec,
): (Receiver_Confirmation<TSpec>, coins) {
    val confirmationValue = spec.attachValue();
    val receiveConfirm = createMessage({
        bounce: BounceMode.RichBounce,
        value: confirmationValue,
        dest: opts.inMsg.senderAddress,
        body: Router_CCIPReceiveConfirm {
            queryId,
            execId,
        }
    });

    // A failed action must always bounce, otherwise the response budget is lost silently.
    val rawSendMode = spec.messageMode();
    assert ((rawSendMode & SEND_MODE_IGNORE_ERRORS) == 0) throw (Receiver_Error.InvalidSendMode);
    val sendMode = rawSendMode | SEND_MODE_BOUNCE_ON_ACTION_FAIL;
    val carriesAll = (sendMode & (SEND_MODE_CARRY_ALL_BALANCE | SEND_MODE_CARRY_ALL_REMAINING_MESSAGE_VALUE)) != 0;

    // Pass the real mode so the estimate uses the value the send will attach (+64 adds the
    // incoming value, +128 the balance). The fee only moves if that wider value overflows the
    // message root and spills the body into a ref; root bits are paid by the lump price.
    val confirmationFwdFee = receiveConfirm.estimateFeeWithoutSending(sendMode);
    val bouncedMsgFwdFee = opts.inMsg.estimateRichBounceFwdFee();

    // The response budget has to be carried explicitly, unless a carry-all mode provides it.
    // `SEND_MODE_PAY_FEES_SEPARATELY` attaches `confirmationValue` as is; without it, the node
    // takes the forwarding fee out of the attached value.
    val paysFeesSeparately = (sendMode & SEND_MODE_PAY_FEES_SEPARATELY) != 0;
    val carriedValue = paysFeesSeparately ? confirmationValue : confirmationValue - confirmationFwdFee;
    assert (carriesAll || carriedValue >= responseValue) throw (Receiver_Error.LowValue);

    // `responseCost` excludes the forward fee, so it is added here exactly once: the incoming value
    // must cover the value the confirmation attaches (or the response budget for carry-all modes)
    // plus the forward fee of whichever response is delivered.
    val requiredValue = spec.responseCost(responseValue) + max(bouncedMsgFwdFee, confirmationFwdFee);

    return (
        Receiver_Confirmation {
            spec,
            message: receiveConfirm,
            sendMode,
            responseValue,
            inboundValue: opts.inMsg.valueCoins,
        },
        requiredValue
    );
}

/// Default for the `gasReserve` parameter of `Receiver_Confirmation.send`: gas units still to be
/// consumed after the confirmation check (`SENDRAWMSG`, the return from `send`, and the end of the
/// compute phase). It upper-bounds the part of the gas fee that is not known yet when the check
/// runs (gas is settled at the end of the compute phase).
const CONFIRMATION_CHECK_GAS_RESERVE = 3000

/// Confirmation prepared by the `validateAndPrepareConfirm*` entry points. `TSpec` selects how the
/// confirmation is funded and, therefore, which `send` is called.
struct Receiver_Confirmation<TSpec> {
    spec: TSpec;
    message: OutMessage;
    // Send mode with the bounce bit already included
    sendMode: int;
    // Minimum value the confirmation must carry; set from the inbound message
    responseValue: coins;
    // Value credited by the inbound message
    inboundValue: coins;
}

/// Gas fee upper bound for the gas consumed so far plus `gasReserve` units for the rest of the
/// compute phase.
fun confirmationGasFee(gasReserve: int): coins {
    return calculateGasFee(
        contract.getAddress().getWorkchain(),
        getGasConsumedAtTheMoment() + gasReserve,
    );
}

/// Sends the confirmation prepared by `validateAndPrepareConfirm`.
///
/// `sentValue` is the total amount that the action phase subtracts from the balance before this
/// message: attached values plus separately paid forwarding fees of the messages already sent.
/// Pass 0 when the confirmation is the only action.
///
/// `gasReserve` overrides `CONFIRMATION_CHECK_GAS_RESERVE`: the gas units the check keeps for the
/// rest of the compute phase. Increase it if the code after `send` consumes more.
///
/// The receiver's original balance is reserved here, so the confirmation can only use the inbound
/// value. A failed check runs in the compute phase, so the transaction bounces with the inbound
/// value instead of answering with an under-funded confirmation.
fun Receiver_Confirmation<Receiver_ConfirmCarryRemaining>.send(
    self,
    sentValue: coins,
    gasReserve: int = CONFIRMATION_CHECK_GAS_RESERVE,
) {
    assert (self.inboundValue - confirmationGasFee(gasReserve) - sentValue >= self.responseValue) throw (Receiver_Error.LowValue);
    reserveGramsOnBalance(0, RESERVE_MODE_INCREASE_BY_ORIGINAL_BALANCE | RESERVE_MODE_BOUNCE_ON_ACTION_FAIL);
    self.message.send(self.sendMode);
}

/// Sends the confirmation prepared by `validateAndPrepareConfirmWithFixedValue`.
///
/// No arguments: the action phase verifies that the balance covers the attached value.
fun Receiver_Confirmation<Receiver_ConfirmFixedValue>.send(self) {
    self.message.send(self.sendMode);
}

/// Sends the confirmation prepared by `validateAndPrepareConfirmWithRawOpts`.
///
/// `sentValue` is the total amount that the action phase subtracts from the balance before this
/// message. For carry-all modes, include any amount already reserved by the caller.
///
/// `gasReserve` overrides `CONFIRMATION_CHECK_GAS_RESERVE`, like the carry-remaining `send`.
fun Receiver_Confirmation<Receiver_ConfirmRaw>.send(
    self,
    sentValue: coins,
    gasReserve: int = CONFIRMATION_CHECK_GAS_RESERVE,
) {
    val gasFee = confirmationGasFee(gasReserve);
    if ((self.sendMode & SEND_MODE_CARRY_ALL_BALANCE) != 0) {
        assert (contract.getOriginalBalance() - gasFee - sentValue >= self.responseValue) throw (Receiver_Error.LowValue);
    } else if ((self.sendMode & SEND_MODE_CARRY_ALL_REMAINING_MESSAGE_VALUE) != 0) {
        // This mode carries the inbound message value, not the contract balance.
        assert (self.inboundValue - gasFee >= self.responseValue) throw (Receiver_Error.LowValue);
    }
    self.message.send(self.sendMode);
}

/// Accumulates the value the receiver's own messages subtract from the balance, for
/// `Receiver_Confirmation.send`.
/// 
/// It's not required to use the Receiver library, but it provides a convenient way to track the total value sent out by the receiver before sending the confirmation.
///
/// ```
/// var sends = Receiver_OutBox.new();
/// sends.send(outMessage, outMsgValue, sendMode);
/// confirmation.send(sends.total);
/// ```
struct Receiver_OutBox {
    total: coins;
}

fun Receiver_OutBox.new(): Receiver_OutBox {
    return Receiver_OutBox { total: 0 };
}

/// Sends a receiver message and adds its balance debit (attached value plus the forwarding fee when
/// paid separately) to `self`.
fun Receiver_OutBox.send(mutate self, message: OutMessage, value: coins, sendMode: int) {
    self.total += value;
    if ((sendMode & SEND_MODE_PAY_FEES_SEPARATELY) != 0) {
        self.total += message.estimateFeeWithoutSending(sendMode);
    }
    message.send(sendMode);
}

/// Confirmation sent back to the Router after the receiver accepted the message
struct (0x1e55bbf6) Router_CCIPReceiveConfirm {
    queryId: uint64;
    execId: ReceiveExecutionID;
}