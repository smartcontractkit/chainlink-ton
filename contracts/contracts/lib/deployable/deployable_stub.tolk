// SPDX-License-Identifier: MIT
// NOTE: This is a stub contract for tooling to generate bindings. Do not deploy.

tolk 1.5.0

import "types"

// Deployable's real storage is `Deployable<RemainingBitsAndRefs>`, which the TypeScript generator
// does not support. The wrapper is generated for its messages and errors only.
contract IDeployable {
    author: "SmartContract Chainlink Limited SEZC"
    version: "1.0.0"
    description: "link.chain.ton.lib.Deployable"

    incomingMessages: Deployable_InMessage
    thrownErrors: Deployable_Error
}
