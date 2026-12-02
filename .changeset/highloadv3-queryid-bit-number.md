---
"chainlink-ton": patch
---

TXM: the HighloadV3 wallet no longer builds queryIds with bit number 1023, which the wallet contract rejects (exit code 8 or 9). One in every 1024 relayer transactions was failing to broadcast as rejected.
