---
"chainlink-ton": patch
---

LogPoller: a replay request is retried after a transient liteserver error instead of being dropped. TXM: `Enqueue` rejects a request with an invalid `StateInit`, and a transaction whose wallet message can't be built counts as a failed broadcast.
