import * as c from '@ton/core'
import { Deployable_NamespacedStorage, Namespace } from './bindings/lib/Deployable.js'

// The namespaces `deriveAddress` takes, so a caller needs no deep import of the binding
export { Namespaces, Namespace } from './bindings/lib/Deployable.js'

/**
 * The code of Deployable, the contract that every contract at a derived address (a sender account,
 * a merkle root, ...) is deployed as first. Its bytecode is pinned: it is the one in
 * `contracts/contracts/lib/deployable/Deployable.boc`.
 */
export const CODE: c.Cell = c.Cell.fromBase64(
  'te6cckEBCAEAsgABFP8A9KQT9LzyyAsBAgFiAgMApND4kfJA7UTQ+kgwgSPw+JJYxwXy9NcsJdIzIjyY1NdMAfsE7VTg1ywlh2KKvI4g1NT6ANdMA/sEAe1U+CjIz4UI+lIB+gJxzwtqzMlx+wDg8j8CAUgEBwIBIAUGAFO2K/Gg62NLc1lzG0MLS3Fzo3txc2NLEXIjK4Nje8sLE2MsEWpiXGBcYRAAGbXFECR+FAQQgfd+UJAACbhoWAXIbbZN/w==',
)

/**
 * The address of the contract that `owner` deploys through the Deployable pattern: Deployable's code,
 * with `owner`, `namespace` and `id` as its data. `code` is Deployable's pinned code unless given.
 *
 * `id` is the builder of the id the namespace's contract is deployed with, which is what the
 * `owner` derives the address from on-chain:
 *
 * | namespace          | `owner`            | `id`                                      |
 * | ------------------ | ------------------ | ----------------------------------------- |
 * | `CCIPSendExecutor` | OnRamp             | `uint224` executor id                     |
 * | `ReceiveExecutor`  | OffRamp            | `uint192` execution id                    |
 * | `MerkleRoot`       | OffRamp            | `uint256` merkle root                     |
 * | `TokenRegistry`    | TokenAdminRegistry | the token's address                       |
 * | `SenderAccount`    | Router             | the user's address, then the token's      |
 * | `ReceiverAccount`  | Router             | the receiver's address, then the token's  |
 *
 * @example
 * // The Router's deposit account that escrows `token` sent by `user`
 * deployable.deriveAddress(
 *   router,
 *   deployable.Namespaces.SenderAccount,
 *   beginCell().storeAddress(user).storeAddress(token),
 * )
 */
export function deriveAddress(
  owner: c.Address,
  namespace: Namespace,
  id: c.Builder,
  code: c.Cell = CODE,
  workchain = 0,
): c.Address {
  const data = Deployable_NamespacedStorage.toCell({
    $: 'DeployableInit',
    owner,
    id: { $: 'Namespaced', namespace, id: id.asSlice() },
  })
  return c.contractAddress(workchain, { code, data })
}
