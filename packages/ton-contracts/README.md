# @chainlink/ton-contracts

TypeScript bindings for the Chainlink contract libraries on TON (ownable, access control, upgradeable, withdrawable, deployable), generated from the Tolk contracts, with helpers to derive the address of a Deployable contract and to encode snaked cells.

## Install

```sh
npm install @chainlink/ton-contracts @ton/core
```

`@ton/core` is a peer dependency, so the application and the package share one copy of it.

The package is published as ES modules. Use `import`; `require()` also works on Node 22.12 and later.

## Usage

Each generated binding is a subpath import. The helpers are the `deployable` and `snakedCell` namespaces of the root:

```ts
import { deployable, snakedCell } from '@chainlink/ton-contracts'
import * as access from '@chainlink/ton-contracts/bindings/lib/access/IAccessControl'
```

`deployable.deriveAddress(owner, namespace, id)` gives the address of a contract deployed through the Deployable pattern. The namespaces it takes are `deployable.Namespaces`:

```ts
import { beginCell } from '@ton/core'

// The Router's deposit account that escrows `token` sent by `user`
const address = deployable.deriveAddress(
  router,
  deployable.Namespaces.SenderAccount,
  beginCell().storeAddress(user).storeAddress(token),
)
```

## Browsers

`@ton/core` and the generated bindings use the global `Buffer`, which Node provides and browsers do not. Without it, importing `@ton/core` throws `Buffer is not defined`. Install the `buffer` package and set the global before anything imports `@ton/core`:

```ts
// polyfills.ts, imported first in the entry point
import { Buffer } from 'buffer'

globalThis.Buffer = Buffer
```

With webpack 5, `new webpack.ProvidePlugin({ Buffer: ['buffer', 'Buffer'] })` does the same.

## Versioning

This package is independent from the contract releases, as we may apply fixes to the bindings or, in the future, support multiple contract versions in the same package version.

The bindings are generated from the contracts source and describe the libraries and interfaces that the CCIP and MCMS contracts include. The `deployable` helpers pin the Deployable code (`deployable.CODE`). The table lists, per release, the contracts it is generated from.

| This package         | Generated from                                         |
| -------------------- | ------------------------------------------------------ |
| Pre-releases (`0.x`) | The contracts source on `main` at the release's commit |

## License

MIT, see [LICENSE](./LICENSE).
