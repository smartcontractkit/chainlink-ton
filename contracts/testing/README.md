# Test-only TypeScript

Everything here is for tests and tooling. None of it is published.

| Folder      | Contents                                                                                                                                                                                                                                                                      | Written by |
| ----------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------- |
| `wrappers/` | Generated wrappers of test-only contracts (`acton wrapper`, via `abigen`). The path mirrors the contract's reverse-DNS facility name relative to `link.chain.ton.`, without the `test` segment: `link.chain.ton.test.gas.CctCostHarness` is `wrappers/gas/CctCostHarness.ts`. | `abigen`   |
| `helpers/`  | Hand-written wrappers and contract-specific test helpers (`Costs`, `SUPPORTED_PREV_VERSIONS`, curse-policy builders, code loader, random-address generators, ...). Grouped by contract area with the same naming. `common/` holds what is not tied to one contract.           | people     |

Generated wrappers are the preferred way to talk to a contract. When a hand-written wrapper in
`helpers/<area>/` is replaced by a generated one, the file moves to `wrappers/<area>/` and the tests
change an import path.
