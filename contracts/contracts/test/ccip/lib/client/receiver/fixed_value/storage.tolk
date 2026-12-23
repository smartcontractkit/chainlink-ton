// SPDX-License-Identifier: BUSL-1.1

struct Storage {
    id: uint32;
    router: address;
    /// Value attached to Router_CCIPReceiveConfirm. Must be at least `responseValue`.
    confirmValue: coins;
    /// Value the overspend behavior tries to send after the confirmation.
    overspendValue: coins;
    behavior: TestReceiver_Behavior;
}

enum TestReceiver_Behavior : uint8 {
    Accept = 0,
    ConsumeAllGas,
    Overspend
}

fun Storage.load(): Storage {
    return Storage.fromCell(contract.getData());
}

fun Storage.store(self) {
    return contract.setData(self.toCell());
}
