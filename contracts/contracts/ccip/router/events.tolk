// SPDX-License-Identifier: BUSL-1.1
import "../../lib/utils"

const ON_RAMP_SET_TOPIC: int = "OnRampSet".crc32();
struct OnRampSet {
    destChainSelectors: SnakedCell<uint64>;
    onRamp: address?;
}

const OFF_RAMP_ADDED_TOPIC: int = "OffRampAdded".crc32();
struct OffRampAdded {
    sourceChainSelectors: SnakedCell<uint64>;
    offRampAdded: address;
}

const OFF_RAMP_REMOVED_TOPIC: int = "OffRampRemoved".crc32();
struct OffRampRemoved {
    sourceChainSelectors: SnakedCell<uint64>;
    offRampRemoved: address;
}

const MESSAGE_TO_OFF_RAMP_BOUNCED_TOPIC = "MessageToOffRampBounced".crc32();
struct MessageToOffRampBounced {
    offRamp: address,
    execId: uint192,
}

// The Typescript generator doesn't expose constants, so the topics are exposed through this enum.
/// `Router_Topic` lists the topics (`crc32` of the event name) of the events emitted by the Router.
enum Router_Topic: uint32 {
    OnRampSet = ON_RAMP_SET_TOPIC as int
    OffRampAdded = OFF_RAMP_ADDED_TOPIC as int
    OffRampRemoved = OFF_RAMP_REMOVED_TOPIC as int
    MessageToOffRampBounced = MESSAGE_TO_OFF_RAMP_BOUNCED_TOPIC as int
}
