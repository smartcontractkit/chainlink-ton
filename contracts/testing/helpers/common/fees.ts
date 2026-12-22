import { Address, beginCell, Cell, MessageRelaxed, storeMessageRelaxed } from '@ton/core'
import type { Blockchain } from '@ton/sandbox'
import { computeFwdFees, loadConfigParamsAsSlice, parseFullConfig } from '@ton/ton'

import { ZERO_ADDRESS } from './utils'

/**
 * Counts the cells and bits of a cell tree, including the root cell.
 *
 * Identical cells are stored once (refs point to the same cell), so the tree is deduplicated by
 * hash. This mirrors the storage accounting TON uses for forward fees.
 */
export function distinctCellStats(root: Cell): { cells: bigint; bits: bigint } {
  const seen = new Set<string>()
  let cells = 0n
  let bits = 0n

  const visit = (cell: Cell) => {
    const hash = cell.hash().toString('hex')
    if (seen.has(hash)) return
    seen.add(hash)
    cells += 1n
    bits += BigInt(cell.bits.length)
    cell.refs.forEach(visit)
  }

  visit(root)
  return { cells, bits }
}

/**
 * Full forward fee of an internal message, matching the on-chain `estimateFeeWithoutSending`:
 * the lump price plus every distinct cell and bit outside the message root.
 *
 * `src` is `null` for messages built by Tolk `createMessage` (the action phase fills the sender,
 * so the body can stay inline in the root), and an address for messages built by the TS sender
 * (the larger header pushes the body into a ref, and TON charges that cell).
 *
 * This helper is required because the builtin @ton/ton's computeMessageForwardFees always excludes
 * the root cell of the body from the calculation, even if it's stored in a ref.
 */
export function messageForwardFee(blockchain: Blockchain, body: Cell, src: Address | null): bigint {
  const message: MessageRelaxed = {
    info: {
      type: 'internal',
      src,
      dest: ZERO_ADDRESS,
      value: { coins: 0n },
      bounce: true,
      bounced: false,
      ihrDisabled: true,
      ihrFee: 0n,
      forwardFee: 0n,
      createdAt: 0,
      createdLt: 0n,
    },
    body,
    init: null,
  }
  const root = beginCell()
    .store(storeMessageRelaxed(message, { forceRef: src !== null }))
    .endCell()

  const { cells, bits } = distinctCellStats(root)
  const prices = parseFullConfig(loadConfigParamsAsSlice(blockchain.configBase64)).msgPrices
    .workchain
  // The message root's bits and cell are paid by the lump price.
  return computeFwdFees(prices, cells - 1n, bits - BigInt(root.bits.length))
}
