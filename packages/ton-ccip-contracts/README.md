# @chainlink/ton-ccip-contracts

TypeScript bindings for the CCIP contracts on TON (Router, OnRamp, OffRamp, FeeQuoter, TokenAdminRegistry and the token pools), generated from the Tolk contracts, with the values a client needs to send and execute messages.

## Install

```sh
npm install @chainlink/ton-ccip-contracts @ton/core
```

`@ton/core` is a peer dependency, so the application and the package share one copy of it.

The package is ES modules only. Use `import`; `require()` works only on Node versions that can require an ES module (22.12 and later).

## Usage

Each generated binding is a subpath import. The root exports `FeeTokens` and the namespaces `any2tvm` (message ID and metadata hash of an Any2TVM message) and `costs` (the minimum value to attach to the permissionless messages):

```ts
import { any2tvm, costs, FeeTokens } from '@chainlink/ton-ccip-contracts'
import * as router from '@chainlink/ton-ccip-contracts/bindings/Router'
```

## Bundlers

The package sets `"sideEffects": false`, so a bundler may drop a module that nothing imports a name from. That is safe here: each generated binding registers its `CrossChainAddress` codec inside its own module, and the registration stays whenever the binding is used. Import a binding for the names you use. An import for its side effects only (`import '@chainlink/ton-ccip-contracts/bindings/OnRamp'`) is removed from the bundle and does nothing.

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
