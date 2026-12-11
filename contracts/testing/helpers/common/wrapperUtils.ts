import { Address, Builder, Cell, Slice, TupleItem } from '@ton/core'
import { Blockchain } from '@ton/sandbox'
import { createHash } from 'crypto'

/// Returns the facility ID for the given CRC16 key (e.g. stringCrc16("link.chain.ton.mcms.Timelock")).
/// Returns a value in range 10..649 (640 values).
export const facilityId = (crc32Key: number): number => {
  return (crc32Key % 640) + 10
}

/// Returns an error code composed from facility and local code (max 2^16-1).
export const errorCode = (crc32Key: number, local: number = 0): number => {
  return facilityId(crc32Key) * 100 + local
}

// Helper function to compute a SHA-256 hash of a string (e.g., Tolk's stringSha256)
export const sha256 = (input: string): bigint => {
  const hash = createHash('sha256').update(input).digest()
  return BigInt('0x' + hash.toString('hex'))
}

// Helper function to compute a 32-bit SHA-256 hash of a string (e.g., Tolk's stringSha256_32)
export const sha256_32 = (input: string): bigint => {
  const hash = createHash('sha256').update(input).digest()
  // Take the first 4 bytes as a 32-bit unsigned integer (big-endian)
  return BigInt(hash.readUInt32BE(0))
}

export interface CellCodec<T> {
  encode: (data: T) => Builder
  load: (src: Slice) => T
}

// The shape of a generated struct: its `fromSlice` and `store`.
export interface GenCellCodec<T> {
  fromSlice(s: Slice): T
  store(self: T, b: Builder): void
}

export interface StackCodec<T> {
  encode: (data: T) => TupleItem[]
  load: (src: TupleItem[]) => T
}

// This is the codec for RemainingBitsOrRef<T> type in Tolk
// It allows storing/loading a Slice either directly as bits or as a reference
// to a cell, depending on available space.
// It has a different interface than the usual CellCodec<T> because it needs
// to access the Builder instance to check available bits.
export const remainingBitsOrRefCodec = {
  encode: function (data: Slice, b: Builder) {
    const nBits = data.remainingBits
    if (b.availableBits < nBits - 1) {
      b.storeBit(1) // ref
      b.storeRef(data.asCell())
    } else {
      b.storeBit(0) // bits
      b.storeSlice(data)
    }
  },
  load: function (src: Slice): Slice {
    const isRef = src.loadBit()
    if (isRef) {
      const ref = src.loadRef()
      return ref.beginParse()
    } else {
      return src
    }
  },
}

export async function getStorage(blockchain: Blockchain, addr: Address): Promise<Cell> {
  const contract = await blockchain.getContract(addr)
  if (contract.accountState == undefined) throw new Error('Contract account state is undefined')
  const state = contract.accountState
  if (state.type !== 'active') throw new Error('Contract account state is not active')
  return state.state.data!
}
