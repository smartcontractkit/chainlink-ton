import { Address, beginCell, Cell } from '@ton/core'
import { Namespaces } from '@chainlink/ton-contracts/bindings/lib/Deployable'
import { deployable } from '@chainlink/ton-contracts'

/// Derives the Router-owned SenderAccount address for (user, token), matching
/// `Router.senderAccountAddress` and the pool's `deriveDepositAccount` deposit auth.
export function deriveSenderAccountAddress(opts: {
  /// The pool's configured Router (the account's owner).
  router: Address
  user: Address
  token: Address
  deployableCode: Cell
}): Address {
  return deployable.deriveAddress(
    opts.router,
    Namespaces.SenderAccount,
    beginCell().storeAddress(opts.user).storeAddress(opts.token),
    opts.deployableCode,
  )
}
