// SPDX-License-Identifier: MIT

const Deployable_FACILITY_NAME = "link.chain.ton.lib.Deployable";
const Deployable_FACILITY_ID = Deployable_FACILITY_NAME.crc32() % 640 + 10;  // 92
// NOTE: inlined getFacilityId because compiler doesn't allow custom compile time functions

struct DeployableInit<T> {
    owner: address;
    id: T // builder on serialize, RemainingBitsAndRefs on deserialize
}

fun DeployableInit<T>.load(): DeployableInit<T> {
    return DeployableInit<T>.fromCell(contract.getData());
}

fun DeployableInit<T>.store(self) {
    return contract.setData(self.toCell());
}

type Deployable_InMessage =
    | Deployable_Initialize
    | Deployable_InitializeAndSend
    ;

// Message for Initializing the Deployable contract. It sets the code and data of the contract.
/// Value every Deployable instance is deployed with, sent with PAY_FEES_SEPARATELY so it lands in
/// full: covers `initialize` and leaves a storage reserve. Ephemeral instances return it when they
/// are drained.
const DEPLOYABLE_INIT_VALUE: coins = grams("0.01");

struct (0xba466447) Deployable_Initialize {
    stateInit: ContractState;
}
// This message initializes the Deployable contract and immediately sends a message to itself to execute some logic. It allows to carry the message value.
struct (0xb0ec5157) Deployable_InitializeAndSend {
    stateInit: ContractState;
    selfMessage: Deployable_Message;
}

struct Deployable_Message {
    value: coins;
    body: cell;
}

enum Deployable_Error {
    NotOwner = Deployable_FACILITY_ID * 100
}
