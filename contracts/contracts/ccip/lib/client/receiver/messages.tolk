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

/// Confirmation strategy: caller-provided value and send mode.
///
/// Prefer `validateAndConfirm`, `validateAndPrepareConfirm` and
/// `validateAndPrepareConfirmWithFixedValue`, which select the safe modes for you. Here the caller
/// owns the mode and, for `SEND_MODE_CARRY_ALL_BALANCE`, the reserve.
///
/// `SEND_MODE_BOUNCE_ON_ACTION_FAIL` is always added and `SEND_MODE_IGNORE_ERRORS` is rejected, so a
/// failed action always bounces.
struct Receiver_ConfirmRaw {
    /// Value attached to the confirmation. Its meaning depends on `sendMode`:
    /// - `SEND_MODE_CARRY_ALL_REMAINING_MESSAGE_VALUE`: added on top of the inbound value and paid
    ///   from the receiver's balance. Use 0 to forward only the inbound value.
    /// - `SEND_MODE_CARRY_ALL_BALANCE`: ignored, the balance supplies the value. Use 0.
    /// - Otherwise: the value attached. It must leave at least `responseValue` after the forward fee,
    ///   which is deducted from it unless `SEND_MODE_PAY_FEES_SEPARATELY` is set.
    value: coins;
    /// Send mode for the confirmation message.
    sendMode: int;
}

// Every strategy exposes the same interface, used by `validateAndPrepareConfirmWithSpec`:
// - `attachValue()`: value to attach to the confirmation message;
// - `messageMode()`: send mode before `SEND_MODE_BOUNCE_ON_ACTION_FAIL` is added;
// - `responseCost()`: part of the required incoming value allocated to the confirmation, excluding
//   its forward fee: `validateAndPrepareConfirmWithSpec` adds the forward fee of the costlier
//   response once.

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

/// The caller-provided value.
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
/// caller owns the value, the send mode and, for `SEND_MODE_CARRY_ALL_BALANCE`, the reservation of the
/// original balance.
/// The response-budget checks still run in `Receiver_Confirmation.send`.
fun Receiver_CCIPReceiveV2.validateAndPrepareConfirmWithRawOpts(
    self,
    opts: Receiver_ValidateOptions,
    raw: Receiver_ConfirmRaw,
): Receiver_Confirmation<Receiver_ConfirmRaw> {
    return validateAndPrepareConfirmWithSpec(self, opts, raw);
}

/// Internal helper behind the `validateAndPrepareConfirm*` entry points.
fun validateAndPrepareConfirmWithSpec<TSpec>(
    ccipReceive: Receiver_CCIPReceiveV2,
    opts: Receiver_ValidateOptions,
    spec: TSpec,
): Receiver_Confirmation<TSpec> {
    // 1. Check that Receiver_CCIPReceiveV2 comes only from the Router
    assert (opts.inMsg.senderAddress == opts.router) throw (Receiver_Error.Unauthorized);

    // 2. Build the confirmation
    val confirmationValue = spec.attachValue();
    val receiveConfirm = createMessage({
        bounce: BounceMode.RichBounce,
        value: confirmationValue,
        dest: opts.inMsg.senderAddress,
        body: Router_CCIPReceiveConfirm {
            queryId: ccipReceive.queryId,
            execId: ccipReceive.execId,
        }
    });

    // A failed action must always bounce, otherwise the response budget is lost silently.
    val rawSendMode = spec.messageMode();
    assert ((rawSendMode & SEND_MODE_IGNORE_ERRORS) == 0) throw (Receiver_Error.InvalidSendMode);
    val sendMode = rawSendMode | SEND_MODE_BOUNCE_ON_ACTION_FAIL;
    val carriesAll = (sendMode & (SEND_MODE_CARRY_ALL_BALANCE | SEND_MODE_CARRY_ALL_REMAINING_MESSAGE_VALUE)) != 0;

    // 3. Calculate the minimum incoming value.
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
    assert (carriesAll || carriedValue >= ccipReceive.responseValue) throw (Receiver_Error.LowValue);

    // `responseCost` excludes the forward fee, so it is added here exactly once: the incoming value
    // must cover the value the confirmation attaches (or the response budget for carry-all modes)
    // plus the forward fee of whichever response is delivered.
    val requiredValue = spec.responseCost(ccipReceive.responseValue) + max(bouncedMsgFwdFee, confirmationFwdFee);
    assert (opts.inMsg.valueCoins >= requiredValue) throw (Receiver_Error.LowValue);

    // 4. Cap gas at what the message can pay with `requiredValue` set aside. It includes the
    // forward fee of the bounce: if the compute phase burns the whole limit, the TX fails with
    // exitCode -14 and the bounce still delivers `responseValue` to the Router.
    val gasLimit = setGasLimitInNano(opts.inMsg.valueCoins - requiredValue);

    return Receiver_Confirmation {
        spec,
        message: receiveConfirm,
        sendMode,
        requiredValue,
        inboundValue: opts.inMsg.valueCoins,
        gasLimit,
    };
}

/// Confirmation prepared by the `validateAndPrepareConfirm*` entry points. `TSpec` selects how the
/// confirmation is funded and, therefore, which `send` is called.
struct Receiver_Confirmation<TSpec> {
    spec: TSpec;
    message: OutMessage;
    // Send mode with the bounce bit already included
    sendMode: int;
    // Value set aside for the response: the confirmation's cost plus the forward fee of the
    // costlier response, the confirmation or the bounce
    requiredValue: coins;
    // Value credited by the inbound message
    inboundValue: coins;
    // Gas limit set at validation
    gasLimit: int;
}

/// Sets the gas limit to the gas `value` pays for, in gas units, and returns it.
fun setGasLimitInNano(value: coins): int {
    // calculateGasFee would return the flat price, i.e. the price of `flat_gas_limit` gas units
    // instead of the price of one gas unit
    val gasPrice = calculateGasFeeWithoutFlatPrice(contract.getAddress().getWorkchain(), 1);
    // floor division, so the limit never buys more gas than `value`
    val gasLimit = value / gasPrice;
    setGasLimit(gasLimit);
    return gasLimit;
}

/// Lowers the gas limit to the gas `available` pays for. It never goes above `ceiling`, the limit
/// set at validation: `setGasLimit` can raise the limit up to the network's maximum, which the
/// receiver's own balance would pay for.
///
/// Throws `LowValue` when the gas consumed so far already costs more than `available`.
fun lowerGasLimit(available: coins, ceiling: int) {
    val workchain = contract.getAddress().getWorkchain();
    assert (available >= calculateGasFee(workchain, getGasConsumedAtTheMoment())) throw (Receiver_Error.LowValue);
    if (available < ceiling * calculateGasFeeWithoutFlatPrice(workchain, 1)) {
        setGasLimitInNano(available);
    }
}

/// Sends the confirmation prepared by `validateAndPrepareConfirm`.
///
/// `sentValue` is the total amount that the action phase subtracts from the balance before this
/// message: attached values plus separately paid forwarding fees of the messages already sent.
/// Pass 0 when the confirmation is the only action.
///
/// The gas limit is lowered to what the inbound value pays for once `sentValue` and `requiredValue`
/// are set aside, so the rest of the compute phase cannot eat into the confirmation: the
/// transaction either completes with the confirmation funded or fails with exitCode -14 and
/// bounces with the inbound value.
///
/// The receiver's original balance is reserved here, so the confirmation can only use the inbound
/// value.
fun Receiver_Confirmation<Receiver_ConfirmCarryRemaining>.send(self, sentValue: coins) {
    lowerGasLimit(self.inboundValue - self.requiredValue - sentValue, self.gasLimit);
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
/// message, including any amount already reserved by the caller. It is used only with
/// `SEND_MODE_CARRY_ALL_BALANCE`, where earlier sends reduce what the confirmation carries. In the
/// other modes the confirmation's value is independent of them:
/// - `SEND_MODE_CARRY_ALL_REMAINING_MESSAGE_VALUE` forwards the whole inbound value, so the
///   receiver's balance pays for every other message, and also for gas and the forward fee when
///   combined with `SEND_MODE_PAY_FEES_SEPARATELY`.
/// - Explicit-value modes attach exactly `value`; sends beyond what is left of the inbound value are
///   paid from the receiver's balance.
///
/// To fund other messages from the inbound value, use `validateAndPrepareConfirm`.
///
/// For carry-all modes the gas limit is lowered like the carry-remaining `send`, against the value
/// the mode carries.
fun Receiver_Confirmation<Receiver_ConfirmRaw>.send(self, sentValue: coins) {
    if ((self.sendMode & SEND_MODE_CARRY_ALL_BALANCE) != 0) {
        lowerGasLimit(contract.getOriginalBalance() - self.requiredValue - sentValue, self.gasLimit);
    } else if ((self.sendMode & SEND_MODE_CARRY_ALL_REMAINING_MESSAGE_VALUE) != 0) {
        // This mode carries the inbound message value, not the contract balance.
        lowerGasLimit(self.inboundValue - self.requiredValue, self.gasLimit);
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
/// sends.send({ bounce, value, dest, body }, sendMode);
/// confirmation.send(sends.total);
/// ```
struct Receiver_OutBox {
    total: coins;
}

fun Receiver_OutBox.new(): Receiver_OutBox {
    return Receiver_OutBox { total: 0 };
}

/// Creates and sends a receiver message from `options`, the same options `createMessage` takes, and
/// adds its balance debit (`options.value` plus the forwarding fee when paid separately) to `self`.
///
/// Carry-all modes are rejected with `InvalidSendMode`: their debit is not `options.value`, and
/// they would leave nothing for a carry-remaining confirmation.
fun Receiver_OutBox.send<TBody>(mutate self, options: CreateMessageOptions<TBody>, sendMode: int) {
    val carriesAll = (sendMode & (SEND_MODE_CARRY_ALL_BALANCE | SEND_MODE_CARRY_ALL_REMAINING_MESSAGE_VALUE)) != 0;
    assert (!carriesAll) throw (Receiver_Error.InvalidSendMode);
    val hasExplicitActionFailureBehaviour = (sendMode & (SEND_MODE_IGNORE_ERRORS | SEND_MODE_BOUNCE_ON_ACTION_FAIL)) != 0;
    // otherwise, if the action fails, the TX reverts (reverting the confirmation too) but no bounce occurs.
    assert (hasExplicitActionFailureBehaviour) throw (Receiver_Error.InvalidSendMode);

    val preparedMsg = createMessage(options);
    self.total += match (options.value) {
        coins => options.value,
        (coins, ExtraCurrenciesMap) => options.value.0,
    };
    if ((sendMode & SEND_MODE_PAY_FEES_SEPARATELY) != 0) {
        self.total += preparedMsg.estimateFeeWithoutSending(sendMode);
    }
    preparedMsg.send(sendMode);
}

/// Confirmation sent back to the Router after the receiver accepted the message
struct (0x1e55bbf6) Router_CCIPReceiveConfirm {
    queryId: uint64;
    execId: ReceiveExecutionID;
}