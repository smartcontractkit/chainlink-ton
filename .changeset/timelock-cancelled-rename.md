---
"@chainlink/contracts-ton": patch
---

RBACTimelock: rename the `Timelock_Canceled` reply to `Timelock_Cancelled` for naming consistency, recomputing its opcode to `crc32("Timelock_Cancelled")`. The reply is not consumed by current tooling.
