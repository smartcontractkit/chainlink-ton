---
"@chainlink/contracts-ton": patch
"@chainlink/ton-ccip-contracts": patch
---

`Router_GetSenderAccount` now charges for the size of `context`: its minimum value grows with the context's cells and bits, and a context of more than 256 cells is rejected. A large context could leave the sender account stuck in `InitPending`.

Breaking change: `costs.getSenderAccount` in `@chainlink/ton-ccip-contracts` is now a function that takes the `context`.
