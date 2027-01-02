# chainlink-ton

## 1.0.5

### Patch Changes

- [#1114](https://github.com/smartcontractkit/chainlink-ton/pull/1114) [`6bac5b2`](https://github.com/smartcontractkit/chainlink-ton/commit/6bac5b2c04bbfcf7e392964d1eee06608b7e3533) Thanks [@duck-types](https://github.com/duck-types)! - Chain accessor: `GetFeeQuoterTokenUpdates` no longer reports a zero price for tokens the FeeQuoter has never priced. It skips them, along with zero-value and zero-timestamp updates, matching `DefaultAccessor` on EVM. A single unpriced token in the commit plugin's `TokenInfo` can no longer make every oracle reject the observation and halt commits to TON.

- [#1090](https://github.com/smartcontractkit/chainlink-ton/pull/1090) [`40d04b6`](https://github.com/smartcontractkit/chainlink-ton/commit/40d04b6c4291a0b86f4edad6ebb69e167dd322a1) Thanks [@krebernisak](https://github.com/krebernisak)! - Go bindings: align `Withdraw.Reserve` (`coins?`), `PoolInfo.TransferInitiator` (`address?`), `MCMS.OpExecuted.Value`, `MCMS.ExpiredRootsCleaned`, and `Router.CCIPSendNACK` with their Tolk contracts. Remove the unused `MCMS.Root` / `MCMS.ValidUntil` wrappers.

- [#1056](https://github.com/smartcontractkit/chainlink-ton/pull/1056) [`5913d18`](https://github.com/smartcontractkit/chainlink-ton/commit/5913d1860ddca4a7e51e95c493ccf094328a1d25) Thanks [@duck-types](https://github.com/duck-types)! - TXM: the HighloadV3 wallet no longer builds queryIds with bit number 1023, which the wallet contract rejects (exit code 8 or 9). One in every 1024 relayer transactions was failing to broadcast as rejected.

- [#1082](https://github.com/smartcontractkit/chainlink-ton/pull/1082) [`3abc8b6`](https://github.com/smartcontractkit/chainlink-ton/commit/3abc8b618800f1c2e315c4ee43cc9772272ec8b8) Thanks [@krebernisak](https://github.com/krebernisak)! - Jetton wallet bindings: align `AskToTransfer.CustomPayload` with Tolk `cell?` (`Maybe ^Cell`) and `TransferNotificationForRecipient.ForwardPayload` with `ForwardPayloadRemainder` (`Either Cell ^Cell`). Codec: treat cells shorter than 32 bits as unknown and never dispatch nil values to resolvers.

- [#1012](https://github.com/smartcontractkit/chainlink-ton/pull/1012) [`693c6dd`](https://github.com/smartcontractkit/chainlink-ton/commit/693c6dd6cf9ecbef151f0f1e62294efce00a253e) Thanks [@duck-types](https://github.com/duck-types)! - LogPoller: save each processed block range in a single database transaction so a crash or restart can no longer leave gaps.

- [#1063](https://github.com/smartcontractkit/chainlink-ton/pull/1063) [`bc0654a`](https://github.com/smartcontractkit/chainlink-ton/commit/bc0654a5bbe2cba54f7cff17c09604c50853ae36) Thanks [@krebernisak](https://github.com/krebernisak)! - MCMS/Timelock bindings: decode `getOpPendingInfo` against both current and legacy contracts. Timelock tolerates the legacy `opPendingCalls` dict (or an absent fourth value) and leaves `OpPendingExecutionLt` zero; MCMS only treats the fourth value as `OpPendingExecutionLt` when it fits in 64 bits, otherwise it is the legacy `opPendingBodyTruncated` hash. This keeps proposal execution working against contracts deployed before `opPendingExecutionLt` was introduced.

- [#1071](https://github.com/smartcontractkit/chainlink-ton/pull/1071) [`d08456c`](https://github.com/smartcontractkit/chainlink-ton/commit/d08456cbe01ea156abc73a14aa4ff700feb1d74b) Thanks [@krebernisak](https://github.com/krebernisak)! - MCMS/Timelock Go bindings: add the missing outgoing messages (`Timelock_*` replies, `MCMS_BounceHandled`), register the omitted `OpFinalizationTimeoutChange` / `CleanExpiredRoots` / `ExpiredRootsCleaned` types, and fix the drifted `MCMS_SubmitErrorReport` / `MCMS_CleanExpiredRoots` opcodes. Add opcode regression tests.

- [#1089](https://github.com/smartcontractkit/chainlink-ton/pull/1089) [`8256d61`](https://github.com/smartcontractkit/chainlink-ton/commit/8256d61008aacbab4708c4e919bf914bc4555f5b) Thanks [@krebernisak](https://github.com/krebernisak)! - RBACTimelock: reject a batch that would exceed the transaction action limit with `Timelock_Error.BatchTooLarge` in `scheduleBatch` and `bypasserExecuteBatch`, so scheduled operations cannot become permanently unexecutable. Add the error to the generated TS and Go bindings.

- [#1116](https://github.com/smartcontractkit/chainlink-ton/pull/1116) [`1468d36`](https://github.com/smartcontractkit/chainlink-ton/commit/1468d36fc39d76035cba20de8777c173f19cc7e2) Thanks [@duck-types](https://github.com/duck-types)! - TON message/trace parsing hardening: internal message bodies shorter than 32 bits are treated as carrying no event opcode instead of as parse errors, so plain transfers no longer produce log and metric noise. Mapping a transaction without an inbound message (tick-tock, split and merge transactions) now returns an error instead of panicking.

- [#1095](https://github.com/smartcontractkit/chainlink-ton/pull/1095) [`72a0f0f`](https://github.com/smartcontractkit/chainlink-ton/commit/72a0f0fcbdb155677444ffae871de683ffc2e61f) Thanks [@vicentevieytes](https://github.com/vicentevieytes)! - TXM: a transaction whose wallet send was skipped (e.g. for insufficient balance) is now reported as failed instead of successful, and `Enqueue` reserves the balance of queued transactions so an underfunded wallet rejects new requests. `Enqueue` also rejects the `CarryAllRemainingBalance` send mode.

## 1.0.4

### Patch Changes

- [#32](https://github.com/smartcontractkit/chainlink-ton/pull/32) [`6ed0b1b`](https://github.com/smartcontractkit/chainlink-ton/commit/6ed0b1b07dfa605288e2aab13ce3caa9945a2c39) Thanks [@krebernisak](https://github.com/krebernisak)! - This is a test changeset (changesets integration added)
