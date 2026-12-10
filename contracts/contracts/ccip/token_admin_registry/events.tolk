// SPDX-License-Identifier: BUSL-1.1

const ADMINISTRATOR_TRANSFER_REQUESTED_TOPIC: int = "AdministratorTransferRequested".crc32();
const ADMINISTRATOR_TRANSFERRED_TOPIC: int = "AdministratorTransferred".crc32();
const POOL_SET_TOPIC: int = "PoolSet".crc32();

// The Typescript generator doesn't expose constants, so the topics are exposed through this enum.
/// `TokenAdminRegistry_Topic` lists the topics (`crc32` of the event name) of the events emitted by the TokenAdminRegistry.
enum TokenAdminRegistry_Topic: uint32 {
    AdministratorTransferRequested = ADMINISTRATOR_TRANSFER_REQUESTED_TOPIC as int
    AdministratorTransferred = ADMINISTRATOR_TRANSFERRED_TOPIC as int
    PoolSet = POOL_SET_TOPIC as int
}
