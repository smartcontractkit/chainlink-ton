import { beginCell } from '@ton/core'

import { costs } from '@chainlink/ton-ccip-contracts'
import { Costs as RouterCosts, getSenderAccountCost } from '../../testing/helpers/ccip/Router'
import { executeValue as helperExecuteValue } from '../../testing/helpers/ccip/OffRamp'

// The published costs (packages/ton-ccip-contracts/src/costs.ts) mirror the Tolk `*_Costs` functions.
// The cost tables of the test helpers (testing/helpers/ccip/Router.ts, OffRamp.ts) are the ones the
// specs run with, and these tests pin the published values to them.
//
// Keeping them current:
// 1. A change to a Tolk `*_Costs` function, or to a constant it uses, is first mirrored in the helpers'
//    tables. The end-to-end specs (CCIPSend, OffRamp.execute, the Router specs) fail when a value
//    there is too low.
// 2. These tests then fail until the values in costs.ts equal the helpers' tables. Set them to the
//    helpers' values, for example `fromNano(Costs.ccipSend)` for the cost `costs.ccipSend` adds to the fee.
describe('published costs', () => {
  it('costs.ccipSend is the fee plus the Router CCIPSend cost', () => {
    const fee = 123_456_789n

    expect(costs.ccipSend({ fee, hasTokens: false })).toBe(fee + RouterCosts.ccipSend)
    expect(costs.ccipSend({ fee, hasTokens: true })).toBe(fee + RouterCosts.ccipSendWithTokens)
    expect(costs.ccipSend({ fee: 0n, hasTokens: false })).toBe(RouterCosts.ccipSend)
  })

  it('costs.getValidatedFee is the Router GetValidatedFee cost', () => {
    expect(costs.getValidatedFee).toBe(RouterCosts.getValidatedFee)
  })

  it('costs.getSenderAccount is the Router GetSenderAccount cost', () => {
    const leaf = beginCell().storeUint(1, 32).endCell()
    const context = beginCell().storeUint(2, 7).storeRef(leaf).storeRef(leaf).endCell()

    expect(costs.getSenderAccount({ context: null })).toBe(RouterCosts.getSenderAccount)
    expect(costs.getSenderAccount({ context })).toBe(getSenderAccountCost(context))
  })

  describe('costs.execute', () => {
    const messages = [
      { gasLimit: 0n, tokenAmounts: null },
      { gasLimit: 30_000_000n, tokenAmounts: [] },
      { gasLimit: 25_000_000n, tokenAmounts: [{ destGasAmount: 100_500_000n }] },
      {
        gasLimit: 50_000_000n,
        tokenAmounts: [{ destGasAmount: 100_000_000n }, { destGasAmount: 58_300_000n }],
      },
    ]

    it.each(messages)('is the value the helper attaches, for $tokenAmounts', (message) => {
      expect(costs.execute(message)).toBe(helperExecuteValue(message))
    })
  })
})
