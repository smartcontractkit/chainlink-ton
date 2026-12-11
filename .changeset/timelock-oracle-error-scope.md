---
"@chainlink/contracts-ton": patch
---

RBACTimelock: restrict the oracle error report to the current pending operation. Previously the oracle could mark any historical done operation as errored, which could permanently block dependent operations.
