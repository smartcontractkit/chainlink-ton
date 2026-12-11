import * as fs from 'fs'
import * as path from 'path'
import * as c from '@ton/core'
import { snakedCell } from '@chainlink/ton-contracts'
import { asSnakedCell, fromSnakeData } from '../../testing/helpers/common/utils/types'

const REFERENCE = path.resolve(__dirname, '../../../packages/ton-contracts/src/snakedCell.ts')

// Generated bindings that carry a copy of the reference implementation: the published ones and
// the test-only ones.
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

const storeUint256 = (v: bigint, b: c.Builder) => void b.storeUint(v, 256)
const loadUint256 = (s: c.Slice) => s.loadUintBig(256)
const storeUint8 = (v: bigint, b: c.Builder) => void b.storeUint(v, 8)
const loadUint8 = (s: c.Slice) => s.loadUintBig(8)
const storeAddress = (v: c.Address, b: c.Builder) => void b.storeAddress(v)
const loadAddress = (s: c.Slice) => s.loadAddress()

const range = (n: number): bigint[] => Array.from({ length: n }, (_, i) => BigInt(i + 1) << 200n)
const bytes = (n: number): bigint[] => Array.from({ length: n }, (_, i) => BigInt(i % 256))
const addresses = (n: number): c.Address[] =>
  Array.from({ length: n }, (_, i) => new c.Address(0, Buffer.alloc(32, i + 1)))

// The hash of the snaked cell of `range`, `bytes` and `addresses` of each length, fixed so that the
// layout Tolk's iterator reads cannot change unnoticed. The lengths are around a cell boundary:
// 3 x 256 bits fit in a cell, and 1023 bits is the cell limit.
const EXPECTED_HASHES = [
  {
    length: 0,
    u256: '96a296d224f285c67bee93c30f8a309157f0daa35dc5b87e410b78630a09cfc7',
    u8: '96a296d224f285c67bee93c30f8a309157f0daa35dc5b87e410b78630a09cfc7',
    addr: '96a296d224f285c67bee93c30f8a309157f0daa35dc5b87e410b78630a09cfc7',
  },
  {
    length: 1,
    u256: '0608e6c36f32475842aa5fc1a67d1edc48cdba585a2bd61aa9501bfdd87ad7f1',
    u8: 'dbbc7025e89eb9b1ec9e8e2c7a2db6869dbb50fba21bf374c86529dc311cede9',
    addr: 'c0f8cd52dce19b44e8584f35dafc688df8e699fcf57e29a84cff1aae7382f678',
  },
  {
    length: 3,
    u256: '931050dea3348c3e6ec85fb624286c521257a1a71461d798363977c7d530405f',
    u8: '2bd12ce198e25ecf4695d3adef75d34633527132908caca664834b81a656e897',
    addr: 'ad6db1972fb93de6d9def350f01e62235e56d32855f7261102fe1ca70cdb0e9a',
  },
  {
    length: 4,
    u256: '3f6bfad382f850e6b806d974660977bb8b6527e8b7e7fa852c6a4f7b65d96159',
    u8: 'c8ca3b71f4d9dfe1108ad4fc7abf15b48af662b8ef3cf6927a0c8cd7035f3f43',
    addr: 'd21404fad392fe3e52fd662501eb75843dd8b776a919ccd59b626eee01146058',
  },
  {
    length: 5,
    u256: '03ccac795acb3a8bb30a61f65dc738505c13f1b99131e0f74081d39678000796',
    u8: 'fee959f9322da02058f21d47f34ee41017f0e03126abb150eb6145d2b9052a67',
    addr: 'd7369ee9899827ae507653444bac01535d2c854dd1c843fe16ba2249103d2697',
  },
  {
    length: 12,
    u256: '9cd9398863828e67b74e5e58efd401e68bfb767fb1cb31f0e2fe42173ff0741b',
    u8: '0699894e2807e9b2fc7bfe4aa1de273f2b7b1dfe23b28b3effde70933ff10179',
    addr: '14fe2cb79c43b29d296787abb482a8330813d47aa8dc26b3ed8c855ef6428dfe',
  },
  {
    length: 100,
    u256: '1dade0affa113c0aa66ffd135e0f10fd338ecb3a27004f6488d71f40b5c17778',
    u8: '4db178545654064aa587023790bfd64593443b4d7d6e46f81dc1ac572f5573a9',
    addr: 'b731a2dffcea18312179d89996c15a5afb8beb4545e9366839bb38ad3854514a',
  },
]

const hash = (cell: c.Cell): string => cell.hash().toString('hex')

describe('snaked cell reference implementation', () => {
  describe.each(EXPECTED_HASHES)('$length items', ({ length, u256, u8, addr }) => {
    it('builds the expected cell, for uint256', () => {
      expect(hash(snakedCell.toCell(range(length), storeUint256))).toBe(u256)
    })

    it('builds the expected cell, for uint8', () => {
      expect(hash(snakedCell.toCell(bytes(length), storeUint8))).toBe(u8)
    })

    it('builds the expected cell, for addresses', () => {
      expect(hash(snakedCell.toCell(addresses(length), storeAddress))).toBe(addr)
    })

    it('loads what it stores, for uint256', () => {
      const items = range(length)
      const b = c.beginCell().storeUint(7, 8)
      snakedCell.store(items, b, storeUint256)
      const s = b.endCell().beginParse()
      s.loadUint(8)

      expect(snakedCell.fromSlice(s, loadUint256)).toEqual(items)
      expect(s.remainingRefs).toBe(0)
    })

    it('loads what it stores, for addresses', () => {
      const items = addresses(length)
      const b = c.beginCell()
      snakedCell.store(items, b, storeAddress)

      expect(snakedCell.fromSlice(b.endCell().beginParse(), loadAddress)).toEqual(items)
    })

    it('is what the test helpers build and read', () => {
      const cell = asSnakedCell(range(length), (v) => new c.Builder().storeUint(v, 256))

      expect(hash(cell)).toBe(u256)
      expect(fromSnakeData(cell, loadUint256)).toEqual(range(length))
    })
  })

  it('loads a chain of cells written by hand', () => {
    const [first, second, third, fourth] = range(4)
    const tail = c.beginCell().storeUint(fourth, 256).endCell()
    const head = c
      .beginCell()
      .storeUint(first, 256)
      .storeUint(second, 256)
      .storeUint(third, 256)
      .storeRef(tail)
      .endCell()
    const s = c.beginCell().storeRef(head).endCell().beginParse()

    expect(snakedCell.fromSlice(s, loadUint256)).toEqual([first, second, third, fourth])
  })

  it('stores an empty list as an empty ref', () => {
    const b = c.beginCell()
    snakedCell.store<bigint>([], b, storeUint256)
    const cell = b.endCell()

    expect(cell.refs).toHaveLength(1)
    expect(cell.refs[0].equals(c.Cell.EMPTY)).toBe(true)
  })

  it('keeps one ref of every cell for the link to the next', () => {
    // 1023 bits hold 3 uint256 items, so 4 items need a second cell.
    const cell = snakedCell.toCell(range(4), storeUint256)

    expect(cell.bits.length).toBe(3 * 256)
    expect(cell.refs).toHaveLength(1)
    expect(cell.refs[0].bits.length).toBe(256)
    expect(cell.refs[0].refs).toHaveLength(0)
  })

  describe('items with refs', () => {
    // An item is a number and `refs` leaves; each leaf is a ref of the cell that holds the item.
    const leaf = (n: number): c.Cell => c.beginCell().storeUint(n, 8).endCell()
    const storeWithRefs =
      (refs: number) =>
      (v: bigint, b: c.Builder): void => {
        b.storeUint(v, 8)
        for (let i = 0; i < refs; i++) b.storeRef(leaf(i))
      }
    const loadWithRefs =
      (refs: number) =>
      (s: c.Slice): bigint => {
        const v = s.loadUintBig(8)
        for (let i = 0; i < refs; i++) expect(s.loadRef().equals(leaf(i))).toBe(true)
        return v
      }

    // Two items with 2 refs fill a cell, which leaves no ref for the link to a third item.
    describe.each([0, 1, 2, 3])('%d refs per item', (refs) => {
      it.each([1, 2, 3, 4, 7, 20])('round-trips %d items', (count) => {
        const items = bytes(count)
        const b = c.beginCell()
        snakedCell.store(items, b, storeWithRefs(refs))
        const s = b.endCell().beginParse()

        expect(snakedCell.fromSlice(s, loadWithRefs(refs))).toEqual(items)
      })
    })

    it.each([1, 2])('rejects an item with 4 refs, among %d items', (count) => {
      expect(() => snakedCell.toCell(bytes(count), storeWithRefs(4))).toThrow(
        'Snaked cell item has 4 refs, at most 3 fit next to the link to the next cell',
      )
    })
  })

  describe('malformed cells', () => {
    it('rejects a cell with two refs left after its items', () => {
      const cell = c
        .beginCell()
        .storeUint(1, 8)
        .storeRef(c.Cell.EMPTY)
        .storeRef(c.Cell.EMPTY)
        .endCell()
      const s = c.beginCell().storeRef(cell).endCell().beginParse()

      expect(() => snakedCell.fromSlice(s, loadUint8)).toThrow(
        'Malformed snaked cell: 2 refs left after the items, expected at most 1',
      )
    })

    it('rejects two refs left in a later cell', () => {
      const second = c.beginCell().storeUint(2, 8).storeRef(c.Cell.EMPTY).storeRef(c.Cell.EMPTY)
      const first = c.beginCell().storeUint(1, 8).storeRef(second.endCell()).endCell()
      const s = c.beginCell().storeRef(first).endCell().beginParse()

      expect(() => snakedCell.fromSlice(s, loadUint8)).toThrow('Malformed snaked cell')
    })
  })
})

describe('snaked cell helpers built into the generated bindings', () => {
  // The three functions, as abigen copies them: from the first doc comment up to the exports.
  const reference = fs.readFileSync(REFERENCE, 'utf8')
  const copied = reference.slice(reference.indexOf('/**'), reference.indexOf('\nexport {')).trim()

  const bindings = GEN_DIRS.flatMap(tsFiles).filter((file) =>
    fs.readFileSync(file, 'utf8').includes('function buildSnakedCellOf'),
  )

  it('covers every binding that has a snaked-cell field', () => {
    // 13 published bindings and the 2 test-only ones; update when a contract starts or stops
    // using snaked cells
    expect(bindings).toHaveLength(15)
  })

  it.each(bindings.map((file) => [path.relative(path.resolve(__dirname, '../../..'), file), file]))(
    '%s carries the reference implementation',
    (_name, file) => {
      expect(fs.readFileSync(file, 'utf8')).toContain(copied)
    },
  )
})
