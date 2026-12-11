# Blueprint compile files (legacy)

This folder only holds the `*.compile.ts` files that `@ton/blueprint` needs to build the legacy Tact
examples. Blueprint looks for them in `wrappers/`, so they cannot live elsewhere.

They are used by `yarn update:legacy-tact-fixtures`, which refreshes the compiled Tact fixtures in
`testdata/legacy-tact` for the async trace-tracking tests (see `docs/contracts/build.md`).

This is not where wrappers live:

- generated bindings of the published contracts: `packages/*/src/bindings`
- generated wrappers of test-only contracts: `contracts/testing/wrappers`
- hand-written test code: `contracts/testing/helpers`

These files are planned to be removed.
