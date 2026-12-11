import { toNano } from '@ton/core'

// Minimum values to attach to the permissionless messages of the CCIP contracts. They mirror the
// `*_Costs` functions in Tolk (3x the measured compute and 2x the measured forward fees, from the
// gas report), so a message with at least this value is not rejected for insufficient value. The
// contracts return what is not spent.

/**
 * Value to attach to a `Router_CCIPSend`: the `fee` that `Router_GetValidatedFee` returns, plus the
 * minimum the contracts need to run the send (`Router_Costs.CCIPSend`). The fee alone is not enough.
 */
export function ccipSend(args: { fee: bigint; hasTokens: boolean }): bigint {
  return args.fee + (args.hasTokens ? toNano('0.5185') : toNano('0.364'))
}

/** Minimum value of a `Router_GetValidatedFee`. Mirrors `Router_Costs.GetValidatedFee`. */
export const getValidatedFee: bigint = toNano('0.262')

/** Minimum value of a `Router_GetSenderAccount`. Mirrors `Router_Costs.GetSenderAccount`. */
export const getSenderAccount: bigint = toNano('0.0255')

/**
 * Value to attach to an `OffRamp_ManuallyExecute` of `message`: the CCIP-owned cost
 * (`OffRamp_Costs.execute`) plus the receiver's `gasLimit` and the pools' `destGasAmount`s.
 */
export function execute(message: {
  gasLimit: bigint
  tokenAmounts: { destGasAmount: bigint }[] | null
}): bigint {
  const tokens = message.tokenAmounts ?? []
  const ccipCost = tokens.length > 0 ? toNano('0.139') : toNano('0.0735')
  return ccipCost + message.gasLimit + tokens.reduce((sum, t) => sum + t.destGasAmount, 0n)
}
