---
"@chainlink/ton-mcms-contracts": patch
---

Add `Timelock_Error.OperationNotPending`, rename `Timelock_Canceled` to `Timelock_Cancelled` (opcode recomputed), and drop the redundant `matchesPendingOp` field from the `Timelock_ErrorReportSubmitted` reply.
