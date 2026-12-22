// SPDX-License-Identifier: BUSL-1.1

import "@lib/utils";

import "@ccip/lib/client/receiver/messages"

import "storage"

tolk 1.5.0

const CONTRACT_VERSION = "1.6.1".literalSlice();

/// Example Receiver that doesn't have any outgoing messages other than the Router_CCIPReceiveConfirm
contract ExampleReceiver_NoMessages {
    author: "SmartContract Chainlink Limited SEZC"
    version: "1.6.1"
    description: "link.chain.ton.ccip.test.Receiver.NoMessages"

    storage: Storage
    incomingMessages: Receiver_CCIPReceiveV2
}

fun onInternalMessage(in: InMessage) {
    val ccipReceive = Receiver_CCIPReceiveV2.fromSlice(in.body);
    val st = lazy Storage.load();

    // 1. Validate the incoming CCIP message and enqueue the confirmation
    ccipReceive.validateAndConfirm(Receiver_ValidateOptions {
        router: st.router,
        minAcceptanceValue: 0, // Relies on setGasLimit
        inMsg: Receiver_InMessagePartial {
            senderAddress: in.senderAddress,
            valueCoins: in.valueCoins,
            valueExtra: in.valueExtra,
            body: in.body,
        },
        confirmationMsg: Receiver_ConfirmOpts.forwardRemainingValue(),
    });

    // 2. Handle the business logic
    match (st.behavior) {
        TestReceiver_Behavior.Accept => {
            return;
        },
        TestReceiver_Behavior.ConsumeAllGas => {
            processConsumeAllGas()
        }
    }
}

// This is just for testing purposes
fun processConsumeAllGas(): never {
    var x: int = 0;
    while (true) { x = x + 1; }
}

const ExampleReceiver_NoMessages_FACILITY_NAME = "link.chain.ton.ccip.test.Receiver.NoMessages.";
const ExampleReceiver_NoMessages_FACILITY_ID = ExampleReceiver_NoMessages_FACILITY_NAME.crc32() % 640 + 10;  // TODO calculate

get fun typeAndVersion(): (slice, slice) {
    return (ExampleReceiver_NoMessages_FACILITY_NAME.literalSlice(), CONTRACT_VERSION);
}

get fun facilityId(): uint16  {
    return ExampleReceiver_NoMessages_FACILITY_ID;
}

get fun errorCode(local: uint16): uint16 {
    return getErrorCode(ExampleReceiver_NoMessages_FACILITY_NAME.crc32(), local);
}
