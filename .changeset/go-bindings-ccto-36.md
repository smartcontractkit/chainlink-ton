---
"chainlink-ton": patch
---

Go bindings: align `Withdraw.Reserve` (`coins?`), `PoolInfo.TransferInitiator` (`address?`), `MCMS.OpExecuted.Value`, `MCMS.ExpiredRootsCleaned`, and `Router.CCIPSendNACK` with their Tolk contracts. Remove the unused `MCMS.Root` / `MCMS.ValidUntil` wrappers. Opcode tests now validate against opcodes declared in contract source instead of crc32 of Go type names.
