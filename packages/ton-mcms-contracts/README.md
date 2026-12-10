# @chainlink/ton-mcms-contracts

TypeScript bindings for the MCMS and Timelock contracts on TON, generated from the Tolk contracts.

## Install

```sh
npm install @chainlink/ton-mcms-contracts @ton/core
```

`@ton/core` is a peer dependency, so the application and the package share one copy of it.

The package is ES modules only. Use `import`; `require()` works only on Node versions that can require an ES module (22.12 and later).

## Usage

The package has no root export. Each generated binding is a subpath import:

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

## License

BUSL-1.1 with a Change Date of March 12, 2029 and a Change License of MIT, see [LICENSE](./LICENSE).
