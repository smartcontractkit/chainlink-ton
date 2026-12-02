import * as fs from 'fs'
import * as path from 'path'
import * as c from '@ton/core'
import {
  Deployable,
  Deployable_NamespacedStorage,
  Namespaces,
} from '@chainlink/ton-contracts/bindings/lib/Deployable'
import { CCIPNamespace, deriveAddress } from '../../../testing/helpers/ccip/NameSpace'

const NAMESPACE_TOLK = path.resolve(__dirname, '../../../contracts/lib/deployable/namespace.tolk')

const owner = new c.Address(0, Buffer.alloc(32, 7))
const code = c.beginCell().storeUint(1, 8).endCell()
const leaf = c.beginCell().storeUint(9, 8).endCell()

// The generated enum members, as `name -> value`.
const generatedNamespaces = Object.fromEntries(
  Object.entries(Namespaces).filter(([, value]) => typeof value === 'bigint'),
) as Record<string, bigint>

describe('Namespaces', () => {
  // The enum in the wrapper stub is defined from these constants, so this also catches a generated
  // binding that was not regenerated after the constants changed.
  it('has the value of each DeployableNamespace_* constant in namespace.tolk', () => {
    const source = fs.readFileSync(NAMESPACE_TOLK, 'utf8')
    const constants = [...source.matchAll(/^const DeployableNamespace_(\w+): Namespace = (\d+);/gm)]

    expect(constants).toHaveLength(6)
    expect(Object.keys(generatedNamespaces)).toHaveLength(constants.length)
    for (const [, name, value] of constants) {
      expect(generatedNamespaces[name]).toBe(BigInt(value))
    }
  })

  it('has the values of the namespaces the test helpers derive addresses with', () => {
    const helperValues = Object.values(CCIPNamespace)
      .filter((value): value is number => typeof value === 'number')
      .map(BigInt)

    expect(helperValues.sort()).toEqual(Object.values(generatedNamespaces).sort())
  })
})

describe('Deployable_NamespacedStorage', () => {
  const ids: [string, c.Builder][] = [
    ['bits only', c.beginCell().storeUint(123456789n, 256)],
    ['no data', c.beginCell()],
    ['a ref', c.beginCell().storeUint(5, 16).storeRef(leaf)],
    ['two refs', c.beginCell().storeUint(5, 16).storeRef(leaf).storeRef(c.Cell.EMPTY)],
  ]
  const namespaces = Object.entries(generatedNamespaces)

  describe.each(namespaces)('namespace %s', (_name, namespace) => {
    it.each(ids)('derives the address deriveAddress gives, for an id of %s', (_label, id) => {
      const storage = Deployable_NamespacedStorage.toCell({
        $: 'DeployableInit',
        owner,
        id: {
          $: 'Namespaced',
          namespace,
          id: id.asSlice(),
        },
      })

      expect(
        c
          .contractAddress(0, { code, data: storage })
          .equals(deriveAddress(owner, Number(namespace), id, code)),
      ).toBe(true)
    })
  })

  it.each(ids)('loads what it stores, for an id of %s', (_label, id) => {
    const id_ = id.asSlice()
    const cell = Deployable_NamespacedStorage.toCell({
      $: 'DeployableInit',
      owner,
      id: { $: 'Namespaced', namespace: Namespaces.SenderAccount, id: id_ },
    })

    const loaded = Deployable_NamespacedStorage.fromSlice(cell.beginParse())

    expect(loaded.owner.equals(owner)).toBe(true)
    expect(loaded.id.namespace).toBe(Namespaces.SenderAccount)
    expect(c.beginCell().storeSlice(loaded.id.id).endCell().equals(id.endCell())).toBe(true)
  })

  it('stores the namespace in 32 bits', () => {
    const cell = Deployable_NamespacedStorage.toCell({
      $: 'DeployableInit',
      owner,
      id: { $: 'Namespaced', namespace: 0xffffffffn, id: c.Cell.EMPTY.beginParse() },
    })
    const s = cell.beginParse()
    s.loadAddress()

    expect(s.remainingBits).toBe(32)
    expect(s.loadUintBig(32)).toBe(0xffffffffn)
  })

  it('is the storage of Deployable.fromStorage, once the namespace is part of the id', () => {
    const id = c.beginCell().storeUint(42, 64)
    const namespaced = c
      .beginCell()
      .storeUint(Namespaces.MerkleRoot, 32)
      .storeBuilder(id)
      .endCell()
      .beginParse()

    const viaStorage = Deployable.fromStorage(
      { $: 'DeployableInit', owner, id: namespaced },
      { overrideContractCode: code },
    ).address
    const viaNamespacedStorage = c.contractAddress(0, {
      code,
      data: Deployable_NamespacedStorage.toCell({
        $: 'DeployableInit',
        owner,
        id: { $: 'Namespaced', namespace: Namespaces.MerkleRoot, id: id.asSlice() },
      }),
    })

    expect(viaStorage.equals(viaNamespacedStorage)).toBe(true)
  })
})
