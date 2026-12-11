import { beginCell } from '@ton/core'
import {
  computeAddress,
  getBytes,
  hashMessage,
  keccak256,
  recoverAddress,
  SigningKey,
  toUtf8Bytes,
} from 'ethers'

import { merkleProof } from '../../testing/helpers/mcms/utils'

function leavesFor(count: number): bigint[] {
  return Array.from({ length: count }, (_, i) => BigInt(keccak256(toUtf8Bytes(`leaf-${i}`))))
}

function verify(leaf: bigint, proof: bigint[], root: bigint): boolean {
  let hash = leaf
  for (const sibling of proof) {
    hash = merkleProof.hashPair(hash, sibling)
  }
  return hash === root
}

describe('MCMS merkle proof helper', () => {
  it('commits every leaf for non-power-of-two leaf counts', () => {
    for (const count of [1, 2, 3, 4, 5, 6, 7, 9, 10, 12, 14, 70]) {
      const leaves = leavesFor(count)
      const root = merkleProof.computeRoot(leaves)

      for (let i = 0; i < count; i++) {
        const proof = merkleProof.computeProofForLeaf(leaves, i)
        expect(proof).toHaveLength(merkleProof.proofLen(count))
        expect(verify(leaves[i], proof, root)).toBe(true)
      }
    }
  })

  it('sorts signatures by recovered signer address', () => {
    const signersByAddress = [
      new SigningKey('0x' + '01'.repeat(32)),
      new SigningKey('0x' + '02'.repeat(32)),
      new SigningKey('0x' + '03'.repeat(32)),
      new SigningKey('0x' + '04'.repeat(32)),
    ].sort((a, b) => {
      const aAddress = BigInt(computeAddress(a.publicKey))
      const bAddress = BigInt(computeAddress(b.publicKey))
      return aAddress < bAddress ? -1 : aAddress > bAddress ? 1 : 0
    })

    // Pass signers in descending address order; the helper must still emit ascending.
    const unsortedSigners = [...signersByAddress].reverse()
    const leaves = leavesFor(6)
    const validUntil = 1_900_000_000n

    const { root, signatures } = merkleProof.constructAnsSignRootAndProof(
      leaves,
      validUntil,
      unsortedSigners,
    )

    const preimage = beginCell()
      .storeUint(root, 256)
      .storeUint(validUntil, 256)
      .asSlice()
      .loadBuffer(64)
    const msgHash = hashMessage(getBytes(keccak256(preimage)))

    const recoveredAddresses = signatures.map((signature) =>
      BigInt(
        recoverAddress(msgHash, {
          v: signature.v,
          r: '0x' + signature.r.toString(16).padStart(64, '0'),
          s: '0x' + signature.s.toString(16).padStart(64, '0'),
        }),
      ),
    )

    for (let i = 1; i < recoveredAddresses.length; i++) {
      expect(recoveredAddresses[i]).toBeGreaterThan(recoveredAddresses[i - 1])
    }
  })
})
