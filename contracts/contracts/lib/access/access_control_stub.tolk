// SPDX-License-Identifier: MIT
// NOTE: This is a stub contract for tooling to generate bindings. Do not deploy.

tolk 1.5.0

import "access_control"

contract IAccessControl {
    author: "SmartContract Chainlink Limited SEZC"
    version: "1.0.0"
    description: "link.chain.ton.lib.access.AccessControl"

    incomingMessages: AccessControl_InMessage
    forceAbiExport: (AccessControl_Data
        | AccessControl_RoleGranted
        | AccessControl_RoleRevoked
        | AccessControl_RoleAdminChanged)
    thrownErrors: AccessControl_Error
}
