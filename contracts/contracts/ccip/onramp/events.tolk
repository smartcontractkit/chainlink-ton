// SPDX-License-Identifier: BUSL-1.1
import "types"

const CCIP_MESSAGE_SENT_TOPIC: int = "CCIPMessageSent".crc32();

struct CCIPMessageSent {
    message: TVM2AnyRampMessage;
}

const DEST_CHAIN_SELECTOR_ADDED_TOPIC: int = "DestChainSelectorAdded".crc32();
struct DestChainSelectorAdded {
    destChainSelector: uint64;
}

const DEST_CHAIN_CONFIG_UPDATED_TOPIC: int = "DestChainConfigUpdated".crc32();
struct DestChainConfigUpdated {
    destChainSelector: uint64;
    destChainConfig: OnRamp_DestChainConfig;
}

const CONFIG_SET_TOPIC: int = "ConfigSet".crc32();
struct ConfigSet {
    chainSelector: uint64;
    dynamicConfig: OnRamp_DynamicConfig;
}

// The Typescript generator doesn't expose constants, so the topics are exposed through this enum.
/// `OnRamp_Topic` lists the topics (`crc32` of the event name) of the events emitted by the OnRamp.
enum OnRamp_Topic: uint32 {
    CCIPMessageSent = CCIP_MESSAGE_SENT_TOPIC as int
    DestChainSelectorAdded = DEST_CHAIN_SELECTOR_ADDED_TOPIC as int
    DestChainConfigUpdated = DEST_CHAIN_CONFIG_UPDATED_TOPIC as int
    ConfigSet = CONFIG_SET_TOPIC as int
}
