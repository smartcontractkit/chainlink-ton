# @chainlink/contracts-ton

## 1.6.4

### Patch Changes

- [#980](https://github.com/smartcontractkit/chainlink-ton/pull/980) [`4ba4e1f`](https://github.com/smartcontractkit/chainlink-ton/commit/4ba4e1f69034b143c642b84fca8e14a0bf04efa5) Thanks [@duck-types](https://github.com/duck-types)! - Breaking change: `Receiver_CCIPReceiveV2` gains a trailing `receiverAccounts: array<address>` field: the Router-owned receiver accounts the message's tokens were delivered to, index-aligned with `message.tokenAmounts` (empty when the message has no tokens). Receivers must be rebuilt against the updated receiver library. The Go binding `offramp.CCIPReceiveV2` gets `ReceiverAccounts` (new `offramp.AddressArray` TLB type for Tolk `array<address>`).

- [#980](https://github.com/smartcontractkit/chainlink-ton/pull/980) [`4ba4e1f`](https://github.com/smartcontractkit/chainlink-ton/commit/4ba4e1f69034b143c642b84fca8e14a0bf04efa5) Thanks [@duck-types](https://github.com/duck-types)! - New permissionless Router message `Router_GetReceiverAccountAddress { queryId, token, context? }` (`0x0d5421b4`). The Router replies to the caller with `Router_ReceiverAccountAddress { queryId, account, token, context }` (`0xf540f227`), where `account` is the caller's receiver account for `token`. Nothing is deployed.

- [#980](https://github.com/smartcontractkit/chainlink-ton/pull/980) [`4ba4e1f`](https://github.com/smartcontractkit/chainlink-ton/commit/4ba4e1f69034b143c642b84fca8e14a0bf04efa5) Thanks [@duck-types](https://github.com/duck-types)! - Breaking change: `Router_GetValidatedFee` now starts with `queryId: uint64`, which the Router echoes back in `Router_MessageValidated` and `Router_MessageValidationFailed` (also new leading `queryId` field). The deprecated V1 messages are unchanged (V1 requests are processed with `queryId = 0`).

- [#983](https://github.com/smartcontractkit/chainlink-ton/pull/983) [`3a4e050`](https://github.com/smartcontractkit/chainlink-ton/commit/3a4e0504d93122aad16d867f3704f05fe13a48f7) Thanks [@krebernisak](https://github.com/krebernisak)! - MCMS: attribute bounces to the exact pending operation using rich-bounce logical time and report the bounced opcode.

- [#1071](https://github.com/smartcontractkit/chainlink-ton/pull/1071) [`d08456c`](https://github.com/smartcontractkit/chainlink-ton/commit/d08456cbe01ea156abc73a14aa4ff700feb1d74b) Thanks [@krebernisak](https://github.com/krebernisak)! - MCMS: expire the current root on an oracle error report that lands exactly at `validUntil`, matching the `execute` validity window.

- [#1071](https://github.com/smartcontractkit/chainlink-ton/pull/1071) [`d08456c`](https://github.com/smartcontractkit/chainlink-ton/commit/d08456cbe01ea156abc73a14aa4ff700feb1d74b) Thanks [@krebernisak](https://github.com/krebernisak)! - MCMS: retry an attributable bounce of the current pending op even after `opFinalizationTimeout` (EVM parity: a failed call does not consume its nonce), including under `overridePreviousRoot`; only unattributable bounces expire the root. A late rollback can move `opCount` back until the next `setRoot`, so off-chain tooling must re-read `opCount` before signing.

- [#966](https://github.com/smartcontractkit/chainlink-ton/pull/966) [`a87c633`](https://github.com/smartcontractkit/chainlink-ton/commit/a87c633981be7593d3f78eae41ab21fe8feefbc2) Thanks [@krebernisak](https://github.com/krebernisak)! - MCMS: avoid deleting old signers one-by-one during setConfig, enabling larger single-transaction config rotations.

- [#984](https://github.com/smartcontractkit/chainlink-ton/pull/984) [`3280f4a`](https://github.com/smartcontractkit/chainlink-ton/commit/3280f4ab1c6c1de90d8e12d8f29aff45b23f55f2) Thanks [@krebernisak](https://github.com/krebernisak)! - MCMS: support chunked config staging with atomic commit for larger signer sets.

- [#983](https://github.com/smartcontractkit/chainlink-ton/pull/983) [`3a4e050`](https://github.com/smartcontractkit/chainlink-ton/commit/3a4e0504d93122aad16d867f3704f05fe13a48f7) Thanks [@krebernisak](https://github.com/krebernisak)! - MCMS: bind Timelock initialization to a deploy-time initializer and require deployment transactions to succeed.

- [#841](https://github.com/smartcontractkit/chainlink-ton/pull/841) [`7ba0c36`](https://github.com/smartcontractkit/chainlink-ton/commit/7ba0c36617e08764508fbd1142577e687f063dd1) Thanks [@duck-types](https://github.com/duck-types)! - Breaking change: `Receiver_CCIPReceive` (opcode `0xb3126df1`) was removed in favour of `Receiver_CCIPReceiveV2` (opcode `0x5b4bc7a6`)

- [#980](https://github.com/smartcontractkit/chainlink-ton/pull/980) [`4ba4e1f`](https://github.com/smartcontractkit/chainlink-ton/commit/4ba4e1f69034b143c642b84fca8e14a0bf04efa5) Thanks [@duck-types](https://github.com/duck-types)! - Breaking change: on the receive side, the `ReceiveExecutionID` type is renamed to `ReceiveExecutionID` and every `execId` field is renamed to `execID` (`Receiver_CCIPReceiveV2`, `Router_CCIPReceiveConfirm`, `Router_RouteMessage`, OffRamp/ReceiveExecutor messages and events). Wire encoding and opcodes are unchanged; generated wrappers and the Go `offramp.CCIPReceiveV2.RootID` field (now `ExecID`) follow the new name.

- [#980](https://github.com/smartcontractkit/chainlink-ton/pull/980) [`4ba4e1f`](https://github.com/smartcontractkit/chainlink-ton/commit/4ba4e1f69034b143c642b84fca8e14a0bf04efa5) Thanks [@duck-types](https://github.com/duck-types)! - Breaking change: Router deposit accounts are renamed from OnRampAccount/OffRampAccount to SenderAccount/ReceiverAccount.

  - Messages (new opcodes): `Router_GetSenderAccount` (`0x6cafd96f`), `Router_UseSenderAccount` (`0x900d5435`), `Router_SenderAccountFailed` (`0xda7b0350`), `Router_SenderAccountContext` (`0x4713c0b5`).
  - Getters: `onRampAccountAddress` → `senderAccountAddress`, `offRampAccountAddress` → `receiverAccountAddress`.
  - `Router_WithdrawToTokenPool.onRampAccount` → `senderAccount`; Router errors `SenderIsNotSenderAccount` / `SenderAccountWithdrawFailed` and pool errors `InvalidReceiverAccountReply` / `InvalidReceiverAccountNotification` / `ReceiverAccountDeployFailed` keep their codes.
  - Deployable namespace values and derived account addresses are unchanged.

- [#1089](https://github.com/smartcontractkit/chainlink-ton/pull/1089) [`8256d61`](https://github.com/smartcontractkit/chainlink-ton/commit/8256d61008aacbab4708c4e919bf914bc4555f5b) Thanks [@krebernisak](https://github.com/krebernisak)! - RBACTimelock: reject a batch that would exceed the transaction action limit with `Timelock_Error.BatchTooLarge` in `scheduleBatch` and `bypasserExecuteBatch`, so scheduled operations cannot become permanently unexecutable. Add the error to the generated TS and Go bindings.

- [#983](https://github.com/smartcontractkit/chainlink-ton/pull/983) [`3a4e050`](https://github.com/smartcontractkit/chainlink-ton/commit/3a4e0504d93122aad16d867f3704f05fe13a48f7) Thanks [@krebernisak](https://github.com/krebernisak)! - Timelock: attribute bounces to the exact pending operation using rich-bounce logical time and report the bounced opcode.

- [#1071](https://github.com/smartcontractkit/chainlink-ton/pull/1071) [`d08456c`](https://github.com/smartcontractkit/chainlink-ton/commit/d08456cbe01ea156abc73a14aa4ff700feb1d74b) Thanks [@krebernisak](https://github.com/krebernisak)! - RBACTimelock: rename the `Timelock_Canceled` reply to `Timelock_Cancelled` and recompute its opcode. The reply is not currently consumed.

- [#1071](https://github.com/smartcontractkit/chainlink-ton/pull/1071) [`d08456c`](https://github.com/smartcontractkit/chainlink-ton/commit/d08456cbe01ea156abc73a14aa4ff700feb1d74b) Thanks [@krebernisak](https://github.com/krebernisak)! - RBACTimelock: restrict the oracle error report to the current pending operation. Previously the oracle could mark any historical done operation as errored, which could permanently block dependent operations.

## 1.6.3

### Patch Changes

FeeQuoter extra args normalization and canonical snake validation

- `GetValidatedFee` now returns the CCIPSend message with normalized, validated extra args instead of echoing the caller's input cell.
- Message data, SUI receiver object IDs, and SVM accounts must be canonical snakes: no exotic/branched cells and no elements straddling cell boundaries.
- An absent EVM gas limit resolves to the destination default before the `maxPerMsgGasLimit` check; SVM `accountIsWritableBitmap` is validated against the account list.
- `tokenAmounts` is asserted to be a plain (non-exotic) empty cell.
- New error codes `InvalidExtraArgsData` and `InvalidSVMExtraArgsWritableBitmap`; corrected `TooManySVMExtraArgsAccounts`.

## 1.6.2

### Patch Changes

- [#738](https://github.com/smartcontractkit/chainlink-ton/pull/738) [`82dc5f0`](https://github.com/smartcontractkit/chainlink-ton/commit/82dc5f0b8de3aaa0a8f944e9f967588a84529ffd) Thanks [@vicentevieytes](https://github.com/vicentevieytes)! - - Reverted value bump on UpdatePrices
  - ReceiveExecutor_Bounced is no longer a bounceable message
  - Supported prev versions for upgrade 1.6.0 and 1.6.1

## 1.6.1

### Patch Changes

- [#717](https://github.com/smartcontractkit/chainlink-ton/pull/717) [`cda7674`](https://github.com/smartcontractkit/chainlink-ton/commit/cda76743963ee1feec992e442b69b0f5afa8cefc) Thanks [@vicentevieytes](https://github.com/vicentevieytes)! - OffRamp rejects min value message. FeeQuoter return excess send mode fix. Increase value for FeeQuoter_UpdatePrices. Propagate error reason on failed messages.

- [#32](https://github.com/smartcontractkit/chainlink-ton/pull/32) [`6ed0b1b`](https://github.com/smartcontractkit/chainlink-ton/commit/6ed0b1b07dfa605288e2aab13ce3caa9945a2c39) Thanks [@krebernisak](https://github.com/krebernisak)! - This is a test changeset (changesets integration added)
