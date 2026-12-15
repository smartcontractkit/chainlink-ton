---
"@chainlink/contracts-ton": patch
---

MCMS: retry an attributable bounce of the current pending op even after `opFinalizationTimeout` (EVM parity: a failed call does not consume its nonce), including under `overridePreviousRoot`; only unattributable bounces expire the root. A late rollback can move `opCount` back until the next `setRoot`, so off-chain tooling must re-read `opCount` before signing.
