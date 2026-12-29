---
id: contracts-overview-wgram-gas-report
title: Gas Report
sidebar_label: Gas Report
sidebar_position: 2
---

# wGRAM - Gas Reporter And Fee Constants

The fee guards in `fees-management.tolk` must stay aligned with the measured live paths covered by [tests/gas-report/token/wgram.spec.ts](../../../../contracts/tests/gas-report/token/wgram.spec.ts).

From [contracts/package.json](../../../../contracts/package.json), run the dedicated reporter from the `contracts` workspace:

```sh
cd chainlink-ton/contracts
yarn gas-report-wgram
```

This suite measures the worst covered execution branches and compares them against the constants in [contracts/contracts/wgram/fees-management.tolk](../../../../contracts/contracts/wgram/fees-management.tolk):

- `GAS_CONSUMPTION_JettonTransfer`
- `GAS_CONSUMPTION_JettonReceive`
- `GAS_CONSUMPTION_BurnRequest`
- `GAS_CONSUMPTION_BurnNotification`
- `GAS_CONSUMPTION_MintNew`
- `MESSAGE_SIZE_BurnNotification_*`
- `MESSAGE_SIZE_ReturnExcesses_*`
- `MESSAGE_SIZE_MintStateInit_*`

When the reporter fails after a contract-path change:

1. Re-run `yarn gas-report-wgram` and read the measured values printed by the failing test.
2. Update the matching constants in [contracts/contracts/wgram/fees-management.tolk](../../../../contracts/contracts/wgram/fees-management.tolk).
3. Re-run `yarn gas-report-wgram` until the measured values and configured constants match exactly.

Only update these constants after an intentional logic change on a covered path. If the numbers drift unexpectedly, treat that as a behavior change to review first, not just a docs-only constant refresh.
