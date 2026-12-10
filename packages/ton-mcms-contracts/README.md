# @chainlink/ton-mcms-contracts

TypeScript bindings for the MCMS and Timelock contracts on TON, generated from the Tolk contracts.

## Install

```sh
npm install @chainlink/ton-mcms-contracts @ton/core
```

`@ton/core` is a peer dependency, so the application and the package share one copy of it.

The package is published as ES modules. Use `import`; `require()` also works on Node 22.12 and later.

## Usage

The package exports each generated binding as a subpath:

```ts
import * as mcms from '@chainlink/ton-mcms-contracts/bindings/MCMS'
import * as timelock from '@chainlink/ton-mcms-contracts/bindings/Timelock'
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

The bindings are generated from the contracts source. Each deployed contract reports its own version through its `typeAndVersion` getter (`getTypeAndVersion` on the generated wrappers). The table lists, per release, the contracts it is generated from.

| This package         | Generated from                                         |
| -------------------- | ------------------------------------------------------ |
| Pre-releases (`0.x`) | The contracts source on `main` at the release's commit |

## License

BUSL-1.1 with a Change Date of March 12, 2029 and a Change License of MIT, see [LICENSE](./LICENSE).
