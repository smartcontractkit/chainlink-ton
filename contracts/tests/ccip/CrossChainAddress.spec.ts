import * as fs from 'fs'
import * as path from 'path'
import * as c from '@ton/core'
import { ToBuffer } from '../../testing/helpers/ccip/CrossChainAddressCodec'

// Generated bindings that serialize CrossChainAddress: the published ones and the test-only ones.
// None of them is set up by this spec: each must work as soon as it is imported.
const GEN_DIRS = [
  path.resolve(__dirname, '../../../packages/ton-ccip-contracts/src/bindings'),
  path.resolve(__dirname, '../../../packages/ton-mcms-contracts/src/bindings'),
  path.resolve(__dirname, '../../testing/wrappers'),
]

function tsFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) return tsFiles(full)
    return entry.isFile() && entry.name.endsWith('.ts') ? [full] : []
  })
}

interface CrossChainAddressCodec {
  toCell(self: c.Slice): c.Cell
  fromSlice(s: c.Slice): c.Slice
}

const bindings = GEN_DIRS.flatMap(tsFiles)
  .filter((file) => fs.readFileSync(file, 'utf8').includes("'CrossChainAddress'"))
  .map((file) => ({
    name: path.relative(path.resolve(__dirname, '../../..'), file),
    crossChainAddress: require(file).CrossChainAddress as CrossChainAddressCodec,
  }))

const toSlice = (bytes: Buffer): c.Slice => c.beginCell().storeBuffer(bytes).asSlice()
const filled = (length: number): Buffer => Buffer.alloc(length, 0xab)

describe('CrossChainAddress built into the generated bindings', () => {
  it('covers every binding that uses it', () => {
    // 11 published bindings and the 2 test-only ones; update when a contract starts or stops using it
    expect(bindings.map((b) => b.name)).toHaveLength(13)
  })

  describe.each(bindings)('$name', ({ crossChainAddress }) => {
    it.each([0, 1, 20, 32, 36, 64])('round-trips %d bytes in the on-chain encoding', (length) => {
      const bytes = filled(length)
      const cell = crossChainAddress.toCell(toSlice(bytes))

      // the on-chain encoding, written out: a uint8 length, then the bytes
      const encoded = c.beginCell().storeUint(length, 8).storeBuffer(bytes).endCell()

      expect(cell.equals(encoded)).toBe(true)
      expect(ToBuffer(crossChainAddress.fromSlice(cell.beginParse()))).toEqual(bytes)
    })

    it('rejects more than 64 bytes when encoding', () => {
      expect(() => crossChainAddress.toCell(toSlice(filled(65)))).toThrow(
        'CrossChainAddress too long',
      )
    })

    it('rejects a declared length above 64 bytes when decoding', () => {
      const cell = c.beginCell().storeUint(65, 8).storeBuffer(filled(65)).endCell()
      expect(() => crossChainAddress.fromSlice(cell.beginParse())).toThrow(
        'CrossChainAddress too long',
      )
    })
  })
})
