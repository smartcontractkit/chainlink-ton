---
"chainlink-ton": patch
---

LogPoller: change the default `BlockTime` from 2.5 s to 400 ms so duration-based lookbacks cover the configured time. Node configs that set `BlockTime` explicitly are not affected.
