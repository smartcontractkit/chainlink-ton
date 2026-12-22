// SPDX-License-Identifier: BUSL-1.1

struct Storage {
    id: uint32;
    router: address;
    minAcceptanceValue: coins;
    outMsgValue: coins;
}

enum TestReceiver_Behavior : uint8 {
    Accept = 0,
    ConsumeAllGas
}

fun Storage.load(): Storage {
    return Storage.fromCell(contract.getData());
}

fun Storage.store(self) {
    return contract.setData(self.toCell());
}
