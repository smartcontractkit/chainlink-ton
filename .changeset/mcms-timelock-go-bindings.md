---
"chainlink-ton": patch
---

MCMS/Timelock Go bindings: add the missing outgoing Timelock messages (`BatchScheduled`, `BatchExecuted`, `BypasserBatchExecuted`, `ErrorReportSubmitted`, `BounceHandled`) and the missing `MCMS_BounceHandled`, register the previously omitted `OpFinalizationTimeoutChange` / `CleanExpiredRoots` / `ExpiredRootsCleaned` types in the TLB maps, and correct the drifted `MCMS_SubmitErrorReport` / `MCMS_CleanExpiredRoots` opcodes to match the contracts. Add opcode regression tests for both packages.
