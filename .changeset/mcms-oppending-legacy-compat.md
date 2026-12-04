---
"chainlink-ton": patch
---

MCMS/Timelock bindings: decode `getOpPendingInfo` against both current and legacy contracts. Timelock tolerates the legacy `opPendingCalls` dict (or an absent fourth value) and leaves `OpPendingExecutionLt` zero; MCMS only treats the fourth value as `OpPendingExecutionLt` when it fits in 64 bits, otherwise it is the legacy `opPendingBodyTruncated` hash. This keeps proposal execution working against contracts deployed before `opPendingExecutionLt` was introduced.
