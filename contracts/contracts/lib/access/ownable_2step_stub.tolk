// SPDX-License-Identifier: MIT
// NOTE: This is a stub contract for tooling to generate bindings. Do not deploy.

tolk 1.5.0

import "ownable_2step"

contract IOwnable2Step {
    author: "SmartContract Chainlink Limited SEZC"
    version: "1.0.0"
    description: "link.chain.ton.lib.access.Ownable2Step"

    incomingMessages: Ownable2Step_Messages
    forceAbiExport: (Ownable2Step
        | Ownable2Step_OwnershipTransferRequested
        | Ownable2Step_OwnershipTransferred)
    thrownErrors: Ownable2Step_Error
}
