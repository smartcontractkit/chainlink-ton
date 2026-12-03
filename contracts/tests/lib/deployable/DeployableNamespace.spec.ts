import * as fs from 'fs'
import * as path from 'path'
import * as c from '@ton/core'
import { deployable } from '@chainlink/ton-contracts'
import {
  Deployable,
  Deployable_NamespacedStorage,
  Namespaces,
} from '@chainlink/ton-contracts/bindings/lib/Deployable'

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
})

describe('Deployable_NamespacedStorage', () => {
  const ids: [string, c.Builder][] = [
    ['bits only', c.beginCell().storeUint(123456789n, 256)],
    ['no data', c.beginCell()],
    ['a ref', c.beginCell().storeUint(5, 16).storeRef(leaf)],
    ['two refs', c.beginCell().storeUint(5, 16).storeRef(leaf).storeRef(c.Cell.EMPTY)],
  ]

  // The layout of the data, written out: the owner, the 32-bit namespace and the id.
  const dataOf = (namespace: bigint, id: c.Builder): c.Cell =>
    c.beginCell().storeAddress(owner).storeUint(namespace, 32).storeBuilder(id).endCell()

  describe.each(Object.entries(generatedNamespaces))('namespace %s', (_name, namespace) => {
    it.each(ids)('stores the data layout, for an id of %s', (_label, id) => {
      const storage = Deployable_NamespacedStorage.toCell({
        $: 'DeployableInit',
        owner,
        id: { $: 'Namespaced', namespace, id: id.asSlice() },
      })

      expect(storage.equals(dataOf(namespace, id))).toBe(true)
    })

    it.each(ids)('derives the address of that data, for an id of %s', (_label, id) => {
      const expected = c.contractAddress(0, { code, data: dataOf(namespace, id) })

      expect(deployable.deriveAddress(owner, namespace, id, code).equals(expected)).toBe(true)
    })
  })

  it.each(ids)('loads what it stores, for an id of %s', (_label, id) => {
    const cell = Deployable_NamespacedStorage.toCell({
      $: 'DeployableInit',
      owner,
      id: { $: 'Namespaced', namespace: Namespaces.SenderAccount, id: id.asSlice() },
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

    expect(
      viaStorage.equals(deployable.deriveAddress(owner, Namespaces.MerkleRoot, id, code)),
    ).toBe(true)
  })
})

describe('deriveDeployableAddress', () => {
  const id = c.beginCell().storeUint(42, 64)

  it('uses the pinned Deployable code unless given one', () => {
    expect(
      deployable
        .deriveAddress(owner, Namespaces.SenderAccount, id)
        .equals(deployable.deriveAddress(owner, Namespaces.SenderAccount, id, deployable.CODE)),
    ).toBe(true)
  })

  it('depends on the code', () => {
    expect(
      deployable
        .deriveAddress(owner, Namespaces.SenderAccount, id, code)
        .equals(deployable.deriveAddress(owner, Namespaces.SenderAccount, id)),
    ).toBe(false)
  })

  it('depends on the owner, the namespace and the id', () => {
    const base = deployable.deriveAddress(owner, Namespaces.SenderAccount, id)
    const other = new c.Address(0, Buffer.alloc(32, 8))

    expect(deployable.deriveAddress(other, Namespaces.SenderAccount, id).equals(base)).toBe(false)
    expect(deployable.deriveAddress(owner, Namespaces.MerkleRoot, id).equals(base)).toBe(false)
    expect(
      deployable
        .deriveAddress(owner, Namespaces.SenderAccount, c.beginCell().storeUint(43, 64))
        .equals(base),
    ).toBe(false)
  })

  it('puts the contract in the given workchain', () => {
    expect(deployable.deriveAddress(owner, Namespaces.SenderAccount, id, code, -1).workChain).toBe(
      -1,
    )
  })
})
