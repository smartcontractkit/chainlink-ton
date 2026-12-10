// SPDX-License-Identifier: BUSL-1.1
import "types"
import "../fee_quoter/types"

const EXECUTION_STATE_CHANGED_TOPIC: int = "ExecutionStateChanged".crc32();
struct ExecutionStateChanged {
    sourceChainSelector: uint64,
    sequenceNumber: uint64,
    messageId: uint256,
    state: ExecutionState,
}

const TOPIC_COMMIT_REPORT_ACCEPTED: int = "CommitReportAccepted".crc32();
struct CommitReportAccepted {
    merkleRoot: MerkleRoot? // vec<MerkleRoots>
    priceUpdates: Cell<PriceUpdates>?;
}

const SOURCE_CHAIN_SELECTOR_ADDED_TOPIC: int = "SourceChainSelectorAdded".crc32();
struct SourceChainSelectorAdded {
    sourceChainSelector: uint64;
}

const SOURCE_CHAIN_CONFIG_UPDATED_TOPIC: int = "SourceChainConfigUpdated".crc32();
struct SourceChainConfigUpdated {
    sourceChainSelector: uint64;
    sourceChainConfig: SourceChainConfig;
}

const DYNAMIC_CONFIG_SET_TOPIC: int = "DynamicConfigSet".crc32();
struct OffRamp_DynamicConfigSet {
    config: OffRamp_DynamicConfig,
}

const RECEIVE_EXECUTOR_INIT_EXECUTE_BOUNCED: int = "ReceiveExecutorInitExecuteBounced".crc32();
struct OffRamp_ReceiveExecutorInitExecuteBounced {
    receiveExecutor: address;
    root: address;
    sequenceNumber: uint64;
}

const DEPLOYABLE_INITIALIZE_BOUNCED_TOPIC: int = "DeployableInitializeBounced".crc32();
struct OffRamp_DeployableInitializeBounced {
    deployableAddress: address;
}

const ROUTE_MESSAGE_BOUNCED_TOPIC: int = "RouteMessageBounced".crc32();
struct OffRamp_RouteMessageBounced {
    router: address;
    execId: uint192;
}

const UPDATE_PRICES_BOUNCED_TOPIC: int = "UpdatePricesBounced".crc32();
struct OffRamp_UpdatePricesBounced {
    feeQuoter: address;
    errorCode: int32;
}

// The Typescript generator doesn't expose constants, so the topics are exposed through this enum.
/// `OffRamp_Topic` lists the topics (`crc32` of the event name) of the events emitted by the OffRamp.
enum OffRamp_Topic: uint32 {
    ExecutionStateChanged = EXECUTION_STATE_CHANGED_TOPIC as int
    CommitReportAccepted = TOPIC_COMMIT_REPORT_ACCEPTED as int
    SourceChainSelectorAdded = SOURCE_CHAIN_SELECTOR_ADDED_TOPIC as int
    SourceChainConfigUpdated = SOURCE_CHAIN_CONFIG_UPDATED_TOPIC as int
    DynamicConfigSet = DYNAMIC_CONFIG_SET_TOPIC as int
    ReceiveExecutorInitExecuteBounced = RECEIVE_EXECUTOR_INIT_EXECUTE_BOUNCED as int
    DeployableInitializeBounced = DEPLOYABLE_INITIALIZE_BOUNCED_TOPIC as int
    RouteMessageBounced = ROUTE_MESSAGE_BOUNCED_TOPIC as int
    UpdatePricesBounced = UPDATE_PRICES_BOUNCED_TOPIC as int
}
