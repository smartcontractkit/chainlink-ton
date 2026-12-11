// SPDX-License-Identifier: MIT
// NOTE: This is a stub contract for tooling to generate bindings. Do not deploy.

tolk 1.5.0

import "types"
import "namespace"

// The TypeScript generator emits codecs for concrete types, so the storage and the namespaced storage that the contracts derive addresses from get an alias each.

/// `Deployable_Storage` exposes the generic `DeployableInit<T>` used to derive the Address of a contract deployed with the Deployable lib.
type Deployable_Storage = DeployableInit<RemainingBitsAndRefs>

/// `Deployable_NamespacedStorage` exposes `DeployableInit<Namespaced<T>>` used to derive the Address of a namespaced contract deployed with the Deployable lib.
type Deployable_NamespacedStorage = DeployableInit<Namespaced<RemainingBitsAndRefs>>

// The Typescript generator doesn't expose constants, so we use this enum.
/// `Namespaces` list the reserved namespaces used in the Deployable pattern.
enum Namespaces: uint32 {
    /// Used to deploy the CCIPSendExecutor contract.
    CCIPSendExecutor = DeployableNamespace_CCIPSendExecutor as int
    /// Used to deploy the ReceiveExecutor contract.
    ReceiveExecutor = DeployableNamespace_ReceiveExecutor as int
    /// Used to deploy the MerkleRoot contract.
    MerkleRoot = DeployableNamespace_MerkleRoot as int
    /// Used to deploy the TokenRegistry contract.
    TokenRegistry = DeployableNamespace_TokenRegistry as int
    /// Used to deploy the DepositAccount contract for the receiver.
    ReceiverAccount = DeployableNamespace_ReceiverAccount as int
    /// Used to deploy the DepositAccount contract for the sender.
    SenderAccount = DeployableNamespace_SenderAccount as int
}

contract Deployable {
    author: "SmartContract Chainlink Limited SEZC"
    version: "1.0.0"
    description: "link.chain.ton.lib.Deployable"

    storage: Deployable_Storage
    incomingMessages: Deployable_InMessage
    forceAbiExport: (Deployable_NamespacedStorage, Namespaces)
    thrownErrors: Deployable_Error
}
