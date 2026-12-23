# @chainlink/ton-mcms-contracts

## 0.1.0

### Patch Changes

- [#1089](https://github.com/smartcontractkit/chainlink-ton/pull/1089) [`8256d61`](https://github.com/smartcontractkit/chainlink-ton/commit/8256d61008aacbab4708c4e919bf914bc4555f5b) Thanks [@krebernisak](https://github.com/krebernisak)! - RBACTimelock: reject a batch that would exceed the transaction action limit with `Timelock_Error.BatchTooLarge` in `scheduleBatch` and `bypasserExecuteBatch`, so scheduled operations cannot become permanently unexecutable. Add the error to the generated TS and Go bindings.

- [#1071](https://github.com/smartcontractkit/chainlink-ton/pull/1071) [`d08456c`](https://github.com/smartcontractkit/chainlink-ton/commit/d08456cbe01ea156abc73a14aa4ff700feb1d74b) Thanks [@krebernisak](https://github.com/krebernisak)! - Add `Timelock_Error.OperationNotPending`, rename `Timelock_Canceled` to `Timelock_Cancelled`, and drop the redundant `matchesPendingOp` field from `Timelock_ErrorReportSubmitted`.
