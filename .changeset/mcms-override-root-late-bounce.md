---
"@chainlink/contracts-ton": patch
---

MCMS: retry a bounce attributable to the current pending op even when it arrives after `opFinalizationTimeout` (EVM parity: a failed call does not consume its nonce), including under `overridePreviousRoot`. Only bounces that cannot be attributed to the pending op expire the root.
