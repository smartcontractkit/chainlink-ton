---
"@chainlink/contracts-ton": patch
"@chainlink/ton-mcms-contracts": patch
"chainlink-ton": patch
---

RBACTimelock: reject a batch that would exceed the transaction action limit with `Timelock_Error.BatchTooLarge` in `scheduleBatch` and `bypasserExecuteBatch`, so scheduled operations cannot become permanently unexecutable. Add the error to the generated TS and Go bindings.
