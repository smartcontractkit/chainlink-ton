import { Router_FeeTokens as Generated } from './bindings/Router.js'

// The struct's tag (`$`) is not a fee token.
const { $: _tag, ...defaults } = Generated.create({})

/**
 * The `feeToken` addresses the Router treats specially, read from its ABI. This is the generated
 * `Router_FeeTokens` plus the default of each field as a property, for example `FeeTokens.native`.
 */
export const FeeTokens = Object.freeze({ ...Generated, ...defaults })
