# chainlink-ton

## 1.0.5

### Patch Changes

- [#1056](https://github.com/smartcontractkit/chainlink-ton/pull/1056) [`5913d18`](https://github.com/smartcontractkit/chainlink-ton/commit/5913d1860ddca4a7e51e95c493ccf094328a1d25) Thanks [@duck-types](https://github.com/duck-types)! - TXM: the HighloadV3 wallet no longer builds queryIds with bit number 1023, which the wallet contract rejects (exit code 8 or 9). One in every 1024 relayer transactions was failing to broadcast as rejected.

- [#1012](https://github.com/smartcontractkit/chainlink-ton/pull/1012) [`693c6dd`](https://github.com/smartcontractkit/chainlink-ton/commit/693c6dd6cf9ecbef151f0f1e62294efce00a253e) Thanks [@duck-types](https://github.com/duck-types)! - LogPoller: save each processed block range in a single database transaction so a crash or restart can no longer leave gaps.

- [#1063](https://github.com/smartcontractkit/chainlink-ton/pull/1063) [`bc0654a`](https://github.com/smartcontractkit/chainlink-ton/commit/bc0654a5bbe2cba54f7cff17c09604c50853ae36) Thanks [@krebernisak](https://github.com/krebernisak)! - MCMS/Timelock bindings: decode `getOpPendingInfo` against both current and legacy contracts. Timelock tolerates the legacy `opPendingCalls` dict (or an absent fourth value) and leaves `OpPendingExecutionLt` zero; MCMS only treats the fourth value as `OpPendingExecutionLt` when it fits in 64 bits, otherwise it is the legacy `opPendingBodyTruncated` hash. This keeps proposal execution working against contracts deployed before `opPendingExecutionLt` was introduced.

## 1.0.4

### Patch Changes

- [#32](https://github.com/smartcontractkit/chainlink-ton/pull/32) [`6ed0b1b`](https://github.com/smartcontractkit/chainlink-ton/commit/6ed0b1b07dfa605288e2aab13ce3caa9945a2c39) Thanks [@krebernisak](https://github.com/krebernisak)! - This is a test changeset (changesets integration added)
