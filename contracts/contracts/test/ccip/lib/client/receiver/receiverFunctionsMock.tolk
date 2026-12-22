// SPDX-License-Identifier: BUSL-1.1

import "@ccip/lib/client/receiver/messages"

tolk 1.5.0

/// Test-only contract exposing the receiver library's fee calculations.
contract ReceiverFunctions {
    author: "Smart Contract Chainlink Limited SEZC"
    version: "1.6.1"
    description: "link.chain.ton.ccip.test.Receiver.functions"

    storage: Storage
}

struct Storage {}

fun onInternalMessage(in: InMessage) {
    assert (in.body.isEmpty()) throw (0xFFFF);
}

get fun estimateRichBounceFwdFee(senderAddress: address, valueCoins: coins, body: slice): coins {
    return Receiver_InMessagePartial {
        senderAddress,
        valueCoins,
        valueExtra: [],
        body,
    }.estimateRichBounceFwdFee();
}

get fun requiredValue(
    minAcceptanceValue: coins,
    responseValue: coins,
    senderAddress: address,
    valueCoins: coins,
    body: slice,
    confirmationValue: coins?,
    confirmationSendMode: uint8,
): coins {
    val (_, requiredValue) = buildConfirmationAndCalculateRequiredValue(
        0,
        0,
        responseValue,
        {
            router: contract.getAddress(),
            minAcceptanceValue,
            inMsg: {
                senderAddress,
                valueCoins,
                valueExtra: [],
                body,
            },
            confirmationMsg: {
                value: confirmationValue,
                sendMode: confirmationSendMode,
            },
        },
    );
    return requiredValue;
}
