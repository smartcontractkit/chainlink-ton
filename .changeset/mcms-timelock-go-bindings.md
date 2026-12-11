---
"chainlink-ton": patch
---

MCMS/Timelock Go bindings: add the missing outgoing Timelock messages (`BatchScheduled`, `BatchExecuted`, `BypasserBatchExecuted`, `ErrorReportSubmitted`, `BounceHandled`) and the missing `MCMS_BounceHandled`, register the previously omitted `OpFinalizationTimeoutChange` / `CleanExpiredRoots` / `ExpiredRootsCleaned` types in the TLB maps, correct the drifted `MCMS_SubmitErrorReport` / `MCMS_CleanExpiredRoots` opcodes to match the contracts, and follow the `Timelock_Canceled` → `Timelock_Cancelled` reply rename. Add opcode regression tests for both packages.
