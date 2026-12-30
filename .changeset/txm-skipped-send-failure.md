---
"chainlink-ton": patch
---

TXM: a transaction whose wallet send was skipped (e.g. for insufficient balance) is now reported as failed instead of successful, and `Enqueue` reserves the balance of queued transactions so an underfunded wallet rejects new requests. `Enqueue` also rejects the `CarryAllRemainingBalance` send mode.
