import { beginCell, Cell } from '@ton/core'
import {
  computeAddress,
  getBytes,
  hashMessage,
  keccak256,
  recoverAddress,
  SigningKey,
} from 'ethers'

import { asSnakedCell, uint8ArrayToBigInt } from '../utils'

import { mcms } from '../../wrappers/mcms'

export const ROOT_METADATA_LEAF_INDEX = 0

export type OpProofs = bigint[][]

export function build(
  signers: SigningKey[],
  validUntil: bigint,
  metadata: mcms.RootMetadata,
  ops: mcms.Op[],
): [mcms.SetRoot, OpProofs] {
  const leaves = constructLeaves(ops, metadata)

  const { root, metadataProof, signatures } = constructAnsSignRootAndProof(
    leaves,
    validUntil,
    signers,
  )

  // Compute proofs for each op
  const computeProof = (i: number): bigint[] => computeProofForLeaf(leaves, getLeafIndexOfOp(i))
  const opProofs: OpProofs = Array.from({ length: ops.length }, (_, i) => computeProof(i))

  const encodeProof = (v) => beginCell().storeUint(v, 256)
  const encodeSignature = (v) => mcms.builder.data.signature.encode(v)

  return [
    {
      queryId: 0n,
      root,
      validUntil,
      metadata,
      metadataProof: asSnakedCell<bigint>(metadataProof, encodeProof),
      signatures: asSnakedCell<mcms.Signature>(signatures, encodeSignature),
    },
    opProofs,
  ]
}

// Pads an odd level by duplicating its last node. This matches the Go MCMS tooling
// (mcms/internal/core/merkle/tree.go) and the EVM MCMS tooling, and ensures every
// leaf is committed to the root for any leaf count (not only powers of two).
const padOddLevel = (level: bigint[]): bigint[] =>
  level.length % 2 === 0 ? level : [...level, level[level.length - 1]]

export function computeProofForLeaf(data: bigint[], index: number): bigint[] {
  const _proofLen = proofLen(data.length)

  const proof: bigint[] = []
  while (data.length > 1) {
    data = padOddLevel(data)
    if ((index & 0x1) === 1) {
      proof.push(data[index - 1])
    } else {
      proof.push(data[index + 1])
    }
    index = Math.floor(index / 2)
    data = hashLevel(data)
  }

  if (proof.length !== _proofLen) {
    throw new Error(`Invalid proof length: expected ${_proofLen}, got ${proof.length}`)
  }

  return proof
}

export const hashLevel = (data: bigint[]): bigint[] => {
  const level = padOddLevel(data)
  const newData: bigint[] = []
  for (let i = 0; i < level.length; i += 2) {
    newData.push(hashPair(level[i], level[i + 1]))
  }
  return newData
}

// Hashes two 256-bit BigInts, ordering them by value before hashing.
export function hashPair(a: bigint, b: bigint): bigint {
  return a < b ? hashInternalNode(a, b) : hashInternalNode(b, a)
}

// Hashes an internal Merkle node by concatenating two 256-bit BigInts and hashing.
// Notice: uses keccak256 to match Ethereum (+tooling) implementation
export function hashInternalNode(left: bigint, right: bigint): bigint {
  const data = beginCell()
    .storeUint(left, 256)
    .storeUint(right, 256)
    .endCell()
    .asSlice()
    .loadBuffer(32 * 2)
  const bytes = Buffer.from(keccak256(data).slice(2), 'hex')
  return uint8ArrayToBigInt(bytes)
}

export function constructLeaves(ops: mcms.Op[], rootMetadata: mcms.RootMetadata): bigint[] {
  const leaves: bigint[] = new Array(ops.length + 1)

  // Encode rootMetadata as cell and hash
  const leafMetadata = leafMetadataPreimage(rootMetadata).hash()
  leaves[ROOT_METADATA_LEAF_INDEX] = uint8ArrayToBigInt(leafMetadata)

  for (let i = 0; i < ops.length; i++) {
    const leaf = leafOpPreimage(ops[i]).hash()
    const leafIndex = i >= ROOT_METADATA_LEAF_INDEX ? i + 1 : i
    leaves[leafIndex] = uint8ArrayToBigInt(leaf)
  }

  return leaves
}

export function leafMetadataPreimage(rootMetadata: mcms.RootMetadata): Cell {
  return beginCell()
    .storeUint(mcms.MANY_CHAIN_MULTI_SIG_DOMAIN_SEPARATOR_METADATA, 256)
    .storeBuilder(mcms.builder.data.rootMetadata.encode(rootMetadata))
    .endCell()
}

export function leafOpPreimage(op: mcms.Op): Cell {
  return beginCell()
    .storeUint(mcms.MANY_CHAIN_MULTI_SIG_DOMAIN_SEPARATOR_OP, 256)
    .storeRef(mcms.builder.data.op.encode(op)) // Doesn't fit in root cell
    .endCell()
}

export function proofLen(leavesLen: number): number {
  return Math.ceil(Math.log2(leavesLen))
}

export function getLeafIndexOfOp(opIndex: number): number {
  return opIndex < ROOT_METADATA_LEAF_INDEX ? opIndex : opIndex + 1
}

export function constructAnsSignRootAndProof(
  leaves: bigint[],
  validUntil: bigint,
  signers: SigningKey[],
): {
  root: bigint
  metadataProof: bigint[]
  signatures: mcms.Signature[]
} {
  const root = computeRoot(leaves)
  const metadataProof = computeProofForLeaf(leaves, ROOT_METADATA_LEAF_INDEX)
  const signatures = fillSignatures(root, validUntil, signers)
  return { root, metadataProof, signatures }
}

export function computeRoot(leaves: bigint[]): bigint {
  let currentLayer = leaves
  while (currentLayer.length > 1) {
    currentLayer = hashLevel(currentLayer)
  }
  return currentLayer[0]
}

// Notice: constructs and signs an EIP191 message
function fillSignatures(root: bigint, validUntil: bigint, signers: SigningKey[]): mcms.Signature[] {
  const signatures: mcms.Signature[] = []
  const data = beginCell()
    .storeUint(root, 256)
    .storeUint(validUntil, 256)
    .asSlice()
    .loadBuffer(32 * 2)

  const hash = getBytes(keccak256(data))
  const msgHash = hashMessage(hash)

  // `setRoot` requires the recovered signer addresses to be strictly increasing,
  // so sort signers by address instead of relying on the caller to do it.
  const sortedSigners = signers
    .map((signer) => ({ signer, address: computeAddress(signer.publicKey) }))
    .sort((a, b) => {
      const aAddress = BigInt(a.address)
      const bAddress = BigInt(b.address)
      return aAddress < bAddress ? -1 : aAddress > bAddress ? 1 : 0
    })

  for (const { signer, address: expectedAddress } of sortedSigners) {
    const signature = signer.sign(msgHash)

    // Validate that the signature recovers to the signer's address over the same
    // EIP191 message hash the contract verifies on-chain.
    const recoveredAddress = recoverAddress(msgHash, signature)
    if (recoveredAddress !== expectedAddress) {
      throw new Error(
        `Invalid signature: recovered ${recoveredAddress} does not match signer ${expectedAddress}`,
      )
    }

    signatures.push({ v: signature.v, r: BigInt(signature.r), s: BigInt(signature.s) })
  }

  return signatures
}
