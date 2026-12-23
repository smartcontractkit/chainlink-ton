// SPDX-License-Identifier: BUSL-1.1

import "@lib/utils";

import "@ccip/lib/client/receiver/messages"
import "@ccip/lib/client/receiver/types";

import "storage"

tolk 1.5.0

const CONTRACT_VERSION = "1.6.1".literalSlice();

/// Example Receiver that emits an event when receiving a CCIP message.
/// Used to show a case where the outgoing value is unknown.
contract ExampleReceiver_OutgoingValue {
    author: "SmartContract Chainlink Limited SEZC"
    version: "1.6.1"
    description: "link.chain.ton.ccip.test.Receiver.OutgoingValue"

    storage: Storage
    incomingMessages: Receiver_CCIPReceiveV2
}

const RECEIVED_MESSAGE_TOPIC = 0xc5a40ab3; //crc32('Receiver_CCIPMessageReceived')

struct CCIPMessageReceived {
    message: Any2TVMMessage
}

fun onInternalMessage(in: InMessage) {
    val ccipReceive = Receiver_CCIPReceiveV2.fromSlice(in.body);
    val st = lazy Storage.load();

    // 1. Validate the incoming CCIP message and prepare the confirmation message
    val confirmation = ccipReceive.validate(Receiver_ValidateOptions {
        router: st.router,
        minAcceptanceValue: st.minAcceptanceValue,
        inMsg: Receiver_InMessagePartial {
            senderAddress: in.senderAddress,
            valueCoins: in.valueCoins,
            valueExtra: in.valueExtra,
            body: in.body,
        },
        confirmationMsg: Receiver_ConfirmOpts { value: 0, sendMode: SEND_MODE_CARRY_ALL_BALANCE },
    });

    // 2. Simulate business logic that involves sending some message
    // Receivers with differed send must track the total value sent out before sending the confirmation, so that the confirmation can verify it still carries the required response budget.
    val sentValue = businessLogicAndSendMsg(st);

    // 3. Confirmation is prepared to be sent with SEND_MODE_CARRY_ALL_BALANCE, so we need to call reserveGramsOnBalance
    val reservedValue = contract.getOriginalBalance() - in.valueCoins;
    reserveGramsOnBalance(0, RESERVE_MODE_INCREASE_BY_ORIGINAL_BALANCE | RESERVE_MODE_BOUNCE_ON_ACTION_FAIL);
    // 4. Send confirmation message. `sentValue` and `reservedValue` are the amounts the action
    // phase subtracts from the balance before the confirmation, so `send` can verify that the
    // confirmation still carries the response budget.
    confirmation.send(sentValue + reservedValue);
}

fun businessLogicAndSendMsg(st: Storage): coins {
    val outMessage = createMessage(CreateMessageOptions {
        bounce: BounceMode.NoBounce,
        value: st.outMsgValue,
        dest: ZERO_ADDRESS,
        // Full cell
        body: beginCell().storeInt(0, 256).storeInt(0, 256).storeInt(0, 256).storeInt(0, 255).endCell(),
    });
    // All other messages should be sent with SEND_MODE_BOUNCE_ON_ACTION_FAIL. Otherwise, if the action fails, the confirmation can be lost without bouncing.
    val sendMode = SEND_MODE_PAY_FEES_SEPARATELY | SEND_MODE_BOUNCE_ON_ACTION_FAIL;
    // Total debit: attached value + forwarding fee paid separately.
    val cost = st.outMsgValue + outMessage.estimateFeeWithoutSending(sendMode);
    outMessage.send(sendMode);
    return cost;
}

const ExampleReceiver_OutgoingValue_FACILITY_NAME = "link.chain.ton.ccip.test.Receiver.OutgoingValue.";
const ExampleReceiver_OutgoingValue_FACILITY_ID = ExampleReceiver_OutgoingValue_FACILITY_NAME.crc32() % 640 + 10;  // TODO calculate
// NOTE: inlined getFacilityId because compiler doesn't allow custom compile time functions

const ExampleReceiver_OutgoingValue_ERROR_CODE = ExampleReceiver_OutgoingValue_FACILITY_ID * 100;


get fun typeAndVersion(): (slice, slice) {
    return (ExampleReceiver_OutgoingValue_FACILITY_NAME.literalSlice(), CONTRACT_VERSION);
}

get fun facilityId(): uint16  {
    return ExampleReceiver_OutgoingValue_FACILITY_ID;
}

get fun errorCode(local: uint16): uint16 {
    return getErrorCode(ExampleReceiver_OutgoingValue_FACILITY_NAME.crc32(), local);
}
