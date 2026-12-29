---
"chainlink-ton": patch
---

Chain accessor: `GetFeeQuoterTokenUpdates` no longer reports a zero price for tokens the FeeQuoter has never priced. It skips them, along with zero-value and zero-timestamp updates, matching `DefaultAccessor` on EVM. A single unpriced token in the commit plugin's `TokenInfo` can no longer make every oracle reject the observation and halt commits to TON.
