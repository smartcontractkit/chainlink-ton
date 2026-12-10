import * as c from '@ton/core'

// Codec for the Tolk type `CrossChainAddress`: a byte string of at most 64 bytes, stored as a
// uint8 length followed by the bytes. In memory a value is a slice holding the raw bytes.
//
// `scripts/abigen/customSerializers.json` points the generated bindings at the two functions
// below, and abigen copies them into every binding that serializes the type. Keep this file
// self-contained: its only import is `@ton/core` as `c`, the alias the generated code uses.
//
// The package root does not export them: users encode and decode the type with the
// `CrossChainAddress` of a generated binding (`CrossChainAddress.store`, `.fromSlice`, `.toCell`).

const CROSS_CHAIN_ADDRESS_MAX_BYTES = 64

export function packCrossChainAddress(self: c.Slice, b: c.Builder): void {
  const src = self.clone()
  const bytes = src.loadBuffer(src.remainingBits / 8)
  if (bytes.length > CROSS_CHAIN_ADDRESS_MAX_BYTES) {
    throw new Error('CrossChainAddress too long')
  }
  b.storeUint(bytes.length, 8).storeBuffer(bytes)
}

export function unpackCrossChainAddress(s: c.Slice): c.Slice {
  const length = s.loadUint(8)
  if (length > CROSS_CHAIN_ADDRESS_MAX_BYTES) {
    throw new Error('CrossChainAddress too long')
  }
  return c.beginCell().storeBuffer(s.loadBuffer(length)).asSlice()
}
