---
"@chainlink/contracts-ton": patch
---

wGRAM: the mint value check now includes the gas of the minter's `MintNewJettons` handler and the forward fee of the full wallet StateInit, so minimum-value mints no longer spend the minter's surplus balance. The minimum value to mint increases by those fees.
