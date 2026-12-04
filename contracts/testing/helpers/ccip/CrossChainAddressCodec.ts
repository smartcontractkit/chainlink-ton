import * as c from '@ton/core'
import * as rt from '@chainlink/ton-ccip-contracts/bindings/Router'

export function ToBuffer(cca: c.Slice): Buffer {
  const s = cca.clone()
  return s.loadBuffer(s.remainingBits / 8)
}

export function FromBuffer(buffer: Buffer): rt.CrossChainAddress {
  const addrSlice = c.beginCell().storeBuffer(buffer).asSlice()
  return addrSlice as rt.CrossChainAddress
}

const TON_CROSS_CHAIN_ADDRESS_BYTES_SIZE = 36

export function FromTonAddress(addr: c.Address): rt.CrossChainAddress {
  const hash = addr.hash
  return c
    .beginCell()
    .storeUint(0, 32) // basechain prefix
    .storeBuffer(hash, 32) // accountId (hash)
    .asSlice()
}
