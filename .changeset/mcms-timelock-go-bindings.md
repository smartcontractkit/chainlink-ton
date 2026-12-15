---
"chainlink-ton": patch
---

MCMS/Timelock Go bindings: add the missing outgoing messages (`Timelock_*` replies, `MCMS_BounceHandled`), register the omitted `OpFinalizationTimeoutChange` / `CleanExpiredRoots` / `ExpiredRootsCleaned` types, and fix the drifted `MCMS_SubmitErrorReport` / `MCMS_CleanExpiredRoots` opcodes. Add opcode regression tests.
