import { type Cell, toNano } from '@ton/core'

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

// Basechain prices of config params 21 (gas) and 25 (forward fees), scaled by 2^16.
const GAS_PRICE = 4369067n
const BIT_PRICE = 4369067n
const CELL_PRICE = 436906667n
const CELL_LOAD_GAS = 100n

/**
 * Minimum value of a `Router_GetSenderAccount`, which grows with the size of its `context`. Mirrors
 * `Router_Costs.GetSenderAccount`. The Router rejects a context of more than 256 distinct cells.
 */
export function getSenderAccount(args: { context: Cell | null }): bigint {
  const base = toNano('0.0255')
  if (args.context === null) return base
  const { cells, bits } = cellTreeSize(args.context)
  return (
    base +
    3n * ceilShift16(cells * CELL_LOAD_GAS * GAS_PRICE) +
    6n * ceilShift16(bits * BIT_PRICE + cells * CELL_PRICE)
  )
}

function ceilShift16(x: bigint): bigint {
  return (x + 0xffffn) >> 16n
}

function cellTreeSize(root: Cell): { cells: bigint; bits: bigint } {
  const seen = new Set<string>()
  let bits = 0n
  const visit = (cell: Cell) => {
    const hash = cell.hash().toString('hex')
    if (seen.has(hash)) return
    seen.add(hash)
    bits += BigInt(cell.bits.length)
    cell.refs.forEach(visit)
  }
  visit(root)
  return { cells: BigInt(seen.size), bits }
}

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
