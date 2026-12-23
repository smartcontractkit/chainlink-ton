// SPDX-License-Identifier: BUSL-1.1

import "@lib/utils";

import "@ccip/lib/client/receiver/messages"

import "storage"

tolk 1.5.0

const CONTRACT_VERSION = "1.6.1".literalSlice();

/// Example Receiver that attaches a fixed value to Router_CCIPReceiveConfirm.
///
/// The confirmation is sent first, so the response is funded before the business logic runs, and
/// everything left of the inbound value is forwarded afterwards. A receiver that knows its
/// response cost up front does not have to track the value of the messages sent before the
/// confirmation: `confirmValue` is set aside by the library and the rest is free to spend.
contract ExampleReceiver_FixedValue {
    author: "SmartContract Chainlink Limited SEZC"
    version: "1.6.1"
    description: "link.chain.ton.ccip.test.Receiver.FixedValue"

    storage: Storage
    incomingMessages: Receiver_CCIPReceiveV2
    outgoingMessages: Router_CCIPReceiveConfirm
}

fun onInternalMessage(in: InMessage) {
    val ccipReceive = Receiver_CCIPReceiveV2.fromSlice(in.body);
    val st = lazy Storage.load();

    // 1. Validate the incoming CCIP message and prepare a confirmation that always attaches
    // `st.confirmValue`.
    val confirmation = ccipReceive.validateAndPrepareConfirmWithFixedValue(Receiver_ValidateOptions {
        router: st.router,
        inMsg: Receiver_InMessagePartial {
            senderAddress: in.senderAddress,
            valueCoins: in.valueCoins,
            valueExtra: in.valueExtra,
            body: in.body,
        },
    }, st.confirmValue);

    // 2. Confirm first. Nothing sent after this message can take the confirmation's value, so the
    // response is always funded.
    confirmation.send();

    // 3. Business logic. It can only spend what is left of the inbound value, and a failed action
    // bounces the whole message with the response budget.
    match (st.behavior) {
        TestReceiver_Behavior.Accept => {
            forwardRemainingValue();
        },
        TestReceiver_Behavior.ConsumeAllGas => {
            processConsumeAllGas();
        },
        TestReceiver_Behavior.Overspend => {
            overspendAfterConfirmation(st);
        },
    }
}

/// Forwards whatever is left of the inbound value after the confirmation's `confirmValue`.
///
/// The receiver's original balance is reserved first and the message carries all of the balance
/// above it, so it takes exactly what the confirmation left of the inbound value and never the
/// receiver's own funds.
fun forwardRemainingValue() {
    reserveGramsOnBalance(0, RESERVE_MODE_INCREASE_BY_ORIGINAL_BALANCE | RESERVE_MODE_BOUNCE_ON_ACTION_FAIL);
    val forward = createMessage({
        bounce: BounceMode.NoBounce,
        value: 0,
        dest: ZERO_ADDRESS,
        body: beginCell().endCell(),
    });
    // SAFETY: the receiver's original balance is reserved above, so mode 128 attaches only the
    // inbound value that the confirmation did not use, never the receiver's own funds.
    forward.send(SEND_MODE_CARRY_ALL_BALANCE | SEND_MODE_BOUNCE_ON_ACTION_FAIL);
}

/// Tries to spend more than what is left after the confirmation. The action phase fails, so the
/// message bounces instead of being delivered without a response.
fun overspendAfterConfirmation(st: Storage) {
    val spend = createMessage({
        bounce: BounceMode.NoBounce,
        value: st.overspendValue,
        dest: ZERO_ADDRESS,
        body: beginCell().endCell(),
    });
    spend.send(SEND_MODE_PAY_FEES_SEPARATELY | SEND_MODE_BOUNCE_ON_ACTION_FAIL);
}

// This is just for testing purposes
fun processConsumeAllGas(): never {
    var x: int = 0;
    while (true) { x = x + 1; }
}

const ExampleReceiver_FixedValue_FACILITY_NAME = "link.chain.ton.ccip.test.Receiver.FixedValue.";
const ExampleReceiver_FixedValue_FACILITY_ID = ExampleReceiver_FixedValue_FACILITY_NAME.crc32() % 640 + 10;  // TODO calculate

get fun typeAndVersion(): (slice, slice) {
    return (ExampleReceiver_FixedValue_FACILITY_NAME.literalSlice(), CONTRACT_VERSION);
}

get fun facilityId(): uint16  {
    return ExampleReceiver_FixedValue_FACILITY_ID;
}

get fun errorCode(local: uint16): uint16 {
    return getErrorCode(ExampleReceiver_FixedValue_FACILITY_NAME.crc32(), local);
}
