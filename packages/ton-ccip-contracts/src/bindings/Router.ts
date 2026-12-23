// AUTO-GENERATED, do not edit
// It's a TypeScript wrapper for a Router contract in Tolk.
/* eslint-disable */

import * as c from '@ton/core';
import { beginCell, ContractProvider, Sender, SendMode } from '@ton/core';

// ————————————————————————————————————————————
//   predefined types and functions
//

type RemainingBitsAndRefs = c.Slice

type array<T> = T[]

// TypeScript wrappers flatten a TVM linked list `[1 [2 [3 null]]]` to `[1 2 3]`
type lisp_list<T> = T[]

type StoreCallback<T> = (obj: T, b: c.Builder) => void
type LoadCallback<T> = (s: c.Slice) => T


function makeCellFrom<T>(self: T, storeFn_T: StoreCallback<T>): c.Cell {
    let b = beginCell();
    storeFn_T(self, b);
    return b.endCell();
}

function loadAndCheckPrefix32(s: c.Slice, expected: number, structName: string): void {
    let prefix = s.loadUint(32);
    if (prefix !== expected) {
        throw new Error(`Incorrect prefix for '${structName}': expected 0x${expected.toString(16).padStart(8, '0')}, got 0x${prefix.toString(16).padStart(8, '0')}`);
    }
}

function lookupPrefix(s: c.Slice, expected: number, prefixLen: number): boolean {
    return s.remainingBits >= prefixLen && s.preloadUint(prefixLen) === expected;
}

function throwNonePrefixMatch(fieldPath: string): never {
    throw new Error(`Incorrect prefix for '${fieldPath}': none of variants matched`);
}

function storeCellRef<T>(value: T, b: c.Builder, storeFn_T: StoreCallback<T>): void {
    let b_ref = c.beginCell();
    storeFn_T(value, b_ref);
    b.storeRef(b_ref.endCell());
}

function loadCellRef<T>(s: c.Slice, loadFn_T: LoadCallback<T>): T {
    let s_ref = s.loadRef().beginParse();
    return loadFn_T(s_ref);
}

function dictToMap<K extends c.DictionaryKeyTypes, V>(d: c.Dictionary<K, V>): Map<K, V> {
    const map = new Map<K, V>();
    for (const [k, v] of d) {
        map.set(k, v);
    }
    return map;
}

function mapToDict<K extends c.DictionaryKeyTypes, V>(m: Map<K, V>, keySerializer: c.DictionaryKey<K>, valueSerializer: c.DictionaryValue<V>): c.Dictionary<K, V> {
    const d = c.Dictionary.empty<K, V>(keySerializer, valueSerializer);
    for (const [k, v] of m) {
        d.set(k, v);
    }
    return d;
}


function dictToSet<K extends c.DictionaryKeyTypes>(d: c.Dictionary<K, []>): Set<K> {
    const set = new Set<K>();
    for (const k of d.keys()) {
        set.add(k);
    }
    return set;
}

function setToDict<K extends c.DictionaryKeyTypes>(s: Set<K>, keySerializer: c.DictionaryKey<K>, valueSerializer: c.DictionaryValue<[]>): c.Dictionary<K, []> {
    const d = c.Dictionary.empty<K, []>(keySerializer, valueSerializer);
    for (const k of s) {
        d.set(k, []);
    }
    return d;
}


function storeTolkRemaining(v: RemainingBitsAndRefs, b: c.Builder): void {
    b.storeSlice(v);
}

function loadTolkRemaining(s: c.Slice): RemainingBitsAndRefs {
    let rest = s.clone();
    s.loadBits(s.remainingBits);
    while (s.remainingRefs) {
        s.loadRef();
    }
    return rest;
}

function storeTolkNullable<T>(v: T | null, b: c.Builder, storeFn_T: StoreCallback<T>): void {
    if (v === null) {
        b.storeUint(0, 1);
    } else {
        b.storeUint(1, 1);
        storeFn_T(v, b);
    }
}

function storeArrayOf<T>(v: array<T>, b: c.Builder, storeFn_T: StoreCallback<T>): void {
    // the compiler stores array<T> in chunks; in TypeScript, for simplicity, store "1 elem = 1 ref"
    let tail = null as c.Cell | null;
    for (let i = 0; i < v.length; ++i) {
        let chunkB = beginCell().storeMaybeRef(tail);
        storeFn_T(v[v.length - 1 - i], chunkB);
        tail = chunkB.endCell();
    }
    b.storeUint(v.length, 8);
    b.storeMaybeRef(tail);
}

function loadArrayOf<T>(s: c.Slice, loadFn_T: LoadCallback<T>): array<T> {
    let len = s.loadUint(8);
    let head = s.loadMaybeRef();
    let outArr = [] as array<T>;
    while (head != null) {
        let s = head.beginParse();
        head = s.loadMaybeRef();
        while (s.remainingBits || s.remainingRefs) {
            outArr.push(loadFn_T(s));
        }
    }
    if (len !== outArr.length) {
        throw new Error(`mismatch array binary data: expected ${len} elements, got ${outArr.length}`);
    }
    return outArr;
}

function storeLispListOf<T>(v: lisp_list<T>, b: c.Builder, storeFn_T: StoreCallback<T>): void {

        let tail = c.Cell.EMPTY;
        for (let i = 0; i < v.length; ++i) {
            let itemB = beginCell();
            itemB.storeRef(tail);
            storeFn_T(v[i], itemB);
            tail = itemB.endCell();
        }
        b.storeRef(tail);
      
}

function loadLispListOf<T>(s: c.Slice, loadFn_T: LoadCallback<T>): lisp_list<T> {
    let outArr = [] as lisp_list<T>;
    let head = s.loadRef().beginParse();
    while (head.remainingRefs) {
        let tailSnaked = head.loadRef();
        let headValue = loadFn_T(head);
        head.endParse();    // ensure no data is present besides T
        outArr.unshift(headValue);
        head = tailSnaked.beginParse();
    }
    return outArr;
}

function createDictionaryValue<V>(loadFn_V: LoadCallback<V>, storeFn_V: StoreCallback<V>): c.DictionaryValue<V> {
    return {
        serialize(self: V, b: c.Builder) {
            storeFn_V(self, b);
        },
        parse(s: c.Slice): V {
            const value = loadFn_V(s);
            s.endParse();
            return value;
        }
    }
}

// ————————————————————————————————————————————
//   parse get methods result from a TVM stack
//

class StackReader {
    constructor(private tuple: c.TupleItem[]) {
    }

    static fromGetMethod(expectedN: number, getMethodResult: { stack: c.TupleReader }): StackReader {
        let tuple = [] as c.TupleItem[];
        while (getMethodResult.stack.remaining) {
            tuple.push(getMethodResult.stack.pop());
        }
        if (tuple.length !== expectedN) {
            throw new Error(`expected ${expectedN} stack width, got ${tuple.length}`);
        }
        return new StackReader(tuple);
    }

    private popExpecting<ItemT>(itemType: string): ItemT {
        const item = this.tuple.shift();
        if (item?.type === itemType) {
            return item as ItemT;
        }
        throw new Error(`not '${itemType}' on a stack`);
    }

    private popCellLike(): c.Cell {
        const item = this.tuple.shift();
        if (item && (item.type === 'cell' || item.type === 'slice' || item.type === 'builder')) {
            return item.cell;
        }
        throw new Error(`not cell/slice on a stack`);
    }

    readBigInt(): bigint {
        return this.popExpecting<c.TupleItemInt>('int').value;
    }

    readBoolean(): boolean {
        return this.popExpecting<c.TupleItemInt>('int').value !== 0n;
    }

    readCell(): c.Cell {
        return this.popCellLike();
    }

    readSlice(): c.Slice {
        return this.popCellLike().beginParse();
    }

    readLispListOf<T>(readFn_T: (nestedReader: StackReader) => T): T[] {
        // read `[1 [2 [3 null]]]` to `[1 2 3]`
        let pairReader: StackReader = this;
        let outArr = [] as T[];
        while (true) {
            if (pairReader.tuple[0].type === 'null') {
                pairReader.tuple.shift();
                break;
            }
            let headAndTail = pairReader.popExpecting<c.Tuple>('tuple').items;
            if (headAndTail.length !== 2) {
                throw new Error(`malformed lisp_list, expected 2 stack width, got ${headAndTail.length}`);
            }
            pairReader = new StackReader(headAndTail);
            outArr.push(readFn_T(pairReader));
        }
        return outArr;
    }

    readTuple<T>(expectedN: number, readFn_T: (nestedReader: StackReader) => T): T {
        const subItems = this.popExpecting<c.Tuple>('tuple').items;
        if (subItems.length !== expectedN) {
            throw new Error(`expected ${expectedN} items in a tuple, got ${subItems.length}`);
        }
        return readFn_T(new StackReader(subItems));
    }

    readNullable<T>(readFn_T: (r: StackReader) => T): T | null {
        if (this.tuple[0].type === 'null') {
            this.tuple.shift();
            return null;
        }
        return readFn_T(this);
    }
}

// ————————————————————————————————————————————
//   custom packToBuilder and unpackFromSlice
//

type CustomPackToBuilderFn<T> = (self: T, b: c.Builder) => void
type CustomUnpackFromSliceFn<T> = (s: c.Slice) => T

let customSerializersRegistry: Map<string, [CustomPackToBuilderFn<any> | null, CustomUnpackFromSliceFn<any> | null]> = new Map;

const CROSS_CHAIN_ADDRESS_MAX_BYTES = 64

function packCrossChainAddress(self: c.Slice, b: c.Builder): void {
  const src = self.clone()
  const bytes = src.loadBuffer(src.remainingBits / 8)
  if (bytes.length > CROSS_CHAIN_ADDRESS_MAX_BYTES) {
    throw new Error('CrossChainAddress too long')
  }
  b.storeUint(bytes.length, 8).storeBuffer(bytes)
}

function unpackCrossChainAddress(s: c.Slice): c.Slice {
  const length = s.loadUint(8)
  if (length > CROSS_CHAIN_ADDRESS_MAX_BYTES) {
    throw new Error('CrossChainAddress too long')
  }
  return c.beginCell().storeBuffer(s.loadBuffer(length)).asSlice()
}

customSerializersRegistry.set('CrossChainAddress', [packCrossChainAddress, unpackCrossChainAddress]);

function ensureCustomSerializerRegistered(typeName: string) {
    if (!customSerializersRegistry.has(typeName)) {
        throw new Error(`Custom packToBuilder/unpackFromSlice was not registered for type 'Router.${typeName}'.\n(in Tolk code, they have custom logic \`fun ${typeName}__packToBuilder\`)\nSteps to fix:\n1) in your code, create and implement\n > function ${typeName}__packToBuilder(self: ${typeName}, b: Builder): void { ... }\n > function ${typeName}__unpackFromSlice(s: Slice): ${typeName} { ... }\n2) register them in advance by calling\n > Router.registerCustomPackUnpack('${typeName}', ${typeName}__packToBuilder, ${typeName}__unpackFromSlice);`);
    }
}

function invokeCustomPackToBuilder<T>(typeName: string, self: T, b: c.Builder) {
    ensureCustomSerializerRegistered(typeName);
    customSerializersRegistry.get(typeName)![0]!(self, b);
}

function invokeCustomUnpackFromSlice<T>(typeName: string, s: c.Slice): T {
    ensureCustomSerializerRegistered(typeName);
    return customSerializersRegistry.get(typeName)![1]!(s);
}

// ————————————————————————————————————————————
//   auto-generated serializers to/from cells
//

type coins = bigint

type int32 = bigint

type uint8 = bigint
type uint16 = bigint
type uint32 = bigint
type uint64 = bigint
type uint128 = bigint
type uint192 = bigint
type uint256 = bigint

/**
 > struct ContractState {
 >     code: cell
 >     data: cell
 > }
 */
export interface ContractState {
    readonly $: 'ContractState'
    code: c.Cell
    data: c.Cell
}

export const ContractState = {
    create(args: {
        code: c.Cell
        data: c.Cell
    }): ContractState {
        return {
            $: 'ContractState',
            ...args
        }
    },
    fromSlice(s: c.Slice): ContractState {
        return {
            $: 'ContractState',
            code: s.loadRef(),
            data: s.loadRef(),
        }
    },
    store(self: ContractState, b: c.Builder): void {
        b.storeRef(self.code);
        b.storeRef(self.data);
    },
    toCell(self: ContractState): c.Cell {
        return makeCellFrom<ContractState>(self, ContractState.store);
    }
}

/**
 > struct UnsafeBodyNoRef<T> {
 >     forceInline: T
 > }
 */
export interface UnsafeBodyNoRef<T> {
    readonly $: 'UnsafeBodyNoRef'
    forceInline: T
}

export const UnsafeBodyNoRef = {
    create<T>(args: {
        forceInline: T
    }): UnsafeBodyNoRef<T> {
        return {
            $: 'UnsafeBodyNoRef',
            ...args
        }
    },
}

/**
 > struct Ramp {
 >     chainSelector: uint64
 >     ramp: address
 > }
 */
export interface Ramp {
    readonly $: 'Ramp'
    chainSelector: uint64
    ramp: c.Address
}

export const Ramp = {
    create(args: {
        chainSelector: uint64
        ramp: c.Address
    }): Ramp {
        return {
            $: 'Ramp',
            ...args
        }
    },
    fromSlice(s: c.Slice): Ramp {
        return {
            $: 'Ramp',
            chainSelector: s.loadUintBig(64),
            ramp: s.loadAddress(),
        }
    },
    store(self: Ramp, b: c.Builder): void {
        b.storeUint(self.chainSelector, 64);
        b.storeAddress(self.ramp);
    },
    toCell(self: Ramp): c.Cell {
        return makeCellFrom<Ramp>(self, Ramp.store);
    }
}

/**
 > type SnakedCell<T> = cell
 */
export type SnakedCell<T> = T[]

/**
 * Packs `items` into a chain of cells. An empty list is the empty cell. An item is stored inline,
 * so its refs share the cell with the link to the next one: it may use at most 3.
 */
function buildSnakedCellOf<T>(items: T[], storeItem: (item: T, b: c.Builder) => void): c.Cell {
  if (items.length === 0) {
    return c.Cell.EMPTY
  }
  const cells: c.Builder[] = []
  let builder = c.beginCell()
  for (const item of items) {
    const itemBuilder = c.beginCell()
    storeItem(item, itemBuilder)
    if (itemBuilder.refs > 3) {
      throw new Error(
        `Snaked cell item has ${itemBuilder.refs} refs, at most 3 fit next to the link to the next cell. ` +
          'Store it behind a ref instead.',
      )
    }
    // One ref of every cell is kept free for the link to the next one.
    if (builder.availableBits < itemBuilder.bits || builder.availableRefs - 1 < itemBuilder.refs) {
      cells.push(builder)
      builder = c.beginCell()
    }
    builder.storeBuilder(itemBuilder)
  }
  cells.push(builder)
  let current = cells[cells.length - 1].endCell()
  for (let i = cells.length - 2; i >= 0; i--) {
    cells[i].storeRef(current)
    current = cells[i].endCell()
  }
  return current
}

/** Stores `items` as a snaked cell, in a ref of `b`. */
function storeSnakedCellOf<T>(
  items: T[],
  b: c.Builder,
  storeItem: (item: T, b: c.Builder) => void,
): void {
  b.storeRef(buildSnakedCellOf(items, storeItem))
}

/**
 * Loads the snaked cell in the next ref of `s`. Fails on a cell that is not a well-formed snake:
 * once its items are read, a cell has no ref left, or one that links to the next cell.
 */
function loadSnakedCellOf<T>(s: c.Slice, loadItem: (s: c.Slice) => T): T[] {
  const items: T[] = []
  let head = s.loadRef().beginParse()
  while (true) {
    // Drain every item packed into the current cell before following the chain ref.
    while (head.remainingBits > 0) {
      items.push(loadItem(head))
    }
    if (head.remainingRefs > 1) {
      throw new Error(
        `Malformed snaked cell: ${head.remainingRefs} refs left after the items, expected at most 1`,
      )
    }
    if (head.remainingRefs > 0) {
      head = head.loadRef().beginParse()
    } else {
      break
    }
  }
  return items
}


/**
 > type byte = uint8
 */
export type byte = uint8

export const byte = {
    fromSlice(s: c.Slice): byte {
        return s.loadUintBig(8);
    },
    store(self: byte, b: c.Builder): void {
        b.storeUint(self, 8);
    },
    toCell(self: byte): c.Cell {
        return makeCellFrom<byte>(self, byte.store);
    }
}

/**
 > struct (0xf343fc1b) Withdrawable_Withdraw {
 >     queryId: uint64
 >     destination: address
 >     amount: coins
 >     reserve: coins?
 >     drainAllAvailable: bool
 > }
 */
export interface Withdrawable_Withdraw {
    readonly $: 'Withdrawable_Withdraw'
    queryId: uint64
    destination: c.Address
    amount: coins
    reserve: coins | null
    drainAllAvailable: boolean
}

export const Withdrawable_Withdraw = {
    PREFIX: 0xf343fc1b,

    create(args: {
        queryId?: uint64
        destination: c.Address
        amount: coins
        reserve: coins | null
        drainAllAvailable: boolean
    }): Withdrawable_Withdraw {
        return {
            $: 'Withdrawable_Withdraw',
            ...args,
            queryId: args.queryId ?? 0n
        }
    },
    fromSlice(s: c.Slice): Withdrawable_Withdraw {
        loadAndCheckPrefix32(s, 0xf343fc1b, 'Withdrawable_Withdraw');
        return {
            $: 'Withdrawable_Withdraw',
            queryId: s.loadUintBig(64),
            destination: s.loadAddress(),
            amount: s.loadCoins(),
            reserve: s.loadBoolean() ? s.loadCoins() : null,
            drainAllAvailable: s.loadBoolean(),
        }
    },
    store(self: Withdrawable_Withdraw, b: c.Builder): void {
        b.storeUint(0xf343fc1b, 32);
        b.storeUint(self.queryId, 64);
        b.storeAddress(self.destination);
        b.storeCoins(self.amount);
        storeTolkNullable<coins>(self.reserve, b,
            (v,b) => b.storeCoins(v)
        );
        b.storeBit(self.drainAllAvailable);
    },
    toCell(self: Withdrawable_Withdraw): c.Cell {
        return makeCellFrom<Withdrawable_Withdraw>(self, Withdrawable_Withdraw.store);
    }
}

/**
 > struct JettonWithdrawable_WithdrawFeeTransfer {
 >     wallet: address
 >     value: coins
 >     msg: AskToTransfer
 > }
 */
export interface JettonWithdrawable_WithdrawFeeTransfer {
    readonly $: 'JettonWithdrawable_WithdrawFeeTransfer'
    wallet: c.Address
    value: coins
    msg: AskToTransfer
}

export const JettonWithdrawable_WithdrawFeeTransfer = {
    create(args: {
        wallet: c.Address
        value: coins
        msg: AskToTransfer
    }): JettonWithdrawable_WithdrawFeeTransfer {
        return {
            $: 'JettonWithdrawable_WithdrawFeeTransfer',
            ...args
        }
    },
    fromSlice(s: c.Slice): JettonWithdrawable_WithdrawFeeTransfer {
        return {
            $: 'JettonWithdrawable_WithdrawFeeTransfer',
            wallet: s.loadAddress(),
            value: s.loadCoins(),
            msg: AskToTransfer.fromSlice(s),
        }
    },
    store(self: JettonWithdrawable_WithdrawFeeTransfer, b: c.Builder): void {
        b.storeAddress(self.wallet);
        b.storeCoins(self.value);
        AskToTransfer.store(self.msg, b);
    },
    toCell(self: JettonWithdrawable_WithdrawFeeTransfer): c.Cell {
        return makeCellFrom<JettonWithdrawable_WithdrawFeeTransfer>(self, JettonWithdrawable_WithdrawFeeTransfer.store);
    }
}

/**
 > struct (0x0d00995c) JettonWithdrawable_Withdraw {
 >     queryId: uint64
 >     transfers: array<JettonWithdrawable_WithdrawFeeTransfer>
 > }
 */
export interface JettonWithdrawable_Withdraw {
    readonly $: 'JettonWithdrawable_Withdraw'
    queryId: uint64
    transfers: array<JettonWithdrawable_WithdrawFeeTransfer>
}

export const JettonWithdrawable_Withdraw = {
    PREFIX: 0x0d00995c,

    create(args: {
        queryId?: uint64
        transfers: array<JettonWithdrawable_WithdrawFeeTransfer>
    }): JettonWithdrawable_Withdraw {
        return {
            $: 'JettonWithdrawable_Withdraw',
            ...args,
            queryId: args.queryId ?? 0n
        }
    },
    fromSlice(s: c.Slice): JettonWithdrawable_Withdraw {
        loadAndCheckPrefix32(s, 0x0d00995c, 'JettonWithdrawable_Withdraw');
        return {
            $: 'JettonWithdrawable_Withdraw',
            queryId: s.loadUintBig(64),
            transfers: loadArrayOf<JettonWithdrawable_WithdrawFeeTransfer>(s, JettonWithdrawable_WithdrawFeeTransfer.fromSlice),
        }
    },
    store(self: JettonWithdrawable_Withdraw, b: c.Builder): void {
        b.storeUint(0x0d00995c, 32);
        b.storeUint(self.queryId, 64);
        storeArrayOf<JettonWithdrawable_WithdrawFeeTransfer>(self.transfers, b, JettonWithdrawable_WithdrawFeeTransfer.store);
    },
    toCell(self: JettonWithdrawable_Withdraw): c.Cell {
        return makeCellFrom<JettonWithdrawable_Withdraw>(self, JettonWithdrawable_Withdraw.store);
    }
}

/**
 > struct JettonWithdrawable_FeeTokenWithdrawn {
 >     wallet: address
 >     amount: coins
 > }
 */
export interface JettonWithdrawable_FeeTokenWithdrawn {
    readonly $: 'JettonWithdrawable_FeeTokenWithdrawn'
    wallet: c.Address
    amount: coins
}

export const JettonWithdrawable_FeeTokenWithdrawn = {
    create(args: {
        wallet: c.Address
        amount: coins
    }): JettonWithdrawable_FeeTokenWithdrawn {
        return {
            $: 'JettonWithdrawable_FeeTokenWithdrawn',
            ...args
        }
    },
    fromSlice(s: c.Slice): JettonWithdrawable_FeeTokenWithdrawn {
        return {
            $: 'JettonWithdrawable_FeeTokenWithdrawn',
            wallet: s.loadAddress(),
            amount: s.loadCoins(),
        }
    },
    store(self: JettonWithdrawable_FeeTokenWithdrawn, b: c.Builder): void {
        b.storeAddress(self.wallet);
        b.storeCoins(self.amount);
    },
    toCell(self: JettonWithdrawable_FeeTokenWithdrawn): c.Cell {
        return makeCellFrom<JettonWithdrawable_FeeTokenWithdrawn>(self, JettonWithdrawable_FeeTokenWithdrawn.store);
    }
}

/**
 > struct JettonWithdrawable_WithdrawFailed {
 >     wallet: address
 >     ask: AskToTransfer
 > }
 */
export interface JettonWithdrawable_WithdrawFailed {
    readonly $: 'JettonWithdrawable_WithdrawFailed'
    wallet: c.Address
    ask: AskToTransfer
}

export const JettonWithdrawable_WithdrawFailed = {
    create(args: {
        wallet: c.Address
        ask: AskToTransfer
    }): JettonWithdrawable_WithdrawFailed {
        return {
            $: 'JettonWithdrawable_WithdrawFailed',
            ...args
        }
    },
    fromSlice(s: c.Slice): JettonWithdrawable_WithdrawFailed {
        return {
            $: 'JettonWithdrawable_WithdrawFailed',
            wallet: s.loadAddress(),
            ask: AskToTransfer.fromSlice(s),
        }
    },
    store(self: JettonWithdrawable_WithdrawFailed, b: c.Builder): void {
        b.storeAddress(self.wallet);
        AskToTransfer.store(self.ask, b);
    },
    toCell(self: JettonWithdrawable_WithdrawFailed): c.Cell {
        return makeCellFrom<JettonWithdrawable_WithdrawFailed>(self, JettonWithdrawable_WithdrawFailed.store);
    }
}

/**
 > struct Ownable2Step {
 >     owner: address
 >     pendingOwner: address?
 > }
 */
export interface Ownable2Step {
    readonly $: 'Ownable2Step'
    owner: c.Address
    pendingOwner: c.Address | null /* = null */
}

export const Ownable2Step = {
    create(args: {
        owner: c.Address
        pendingOwner?: c.Address | null /* = null */
    }): Ownable2Step {
        return {
            $: 'Ownable2Step',
            pendingOwner: null,
            ...args
        }
    },
    fromSlice(s: c.Slice): Ownable2Step {
        return {
            $: 'Ownable2Step',
            owner: s.loadAddress(),
            pendingOwner: s.loadMaybeAddress(),
        }
    },
    store(self: Ownable2Step, b: c.Builder): void {
        b.storeAddress(self.owner);
        b.storeAddress(self.pendingOwner);
    },
    toCell(self: Ownable2Step): c.Cell {
        return makeCellFrom<Ownable2Step>(self, Ownable2Step.store);
    }
}

/**
 > struct (0xf21b7da1) Ownable2Step_TransferOwnership {
 >     queryId: uint64
 >     newOwner: address
 > }
 */
export interface Ownable2Step_TransferOwnership {
    readonly $: 'Ownable2Step_TransferOwnership'
    queryId: uint64
    newOwner: c.Address
}

export const Ownable2Step_TransferOwnership = {
    PREFIX: 0xf21b7da1,

    create(args: {
        queryId?: uint64
        newOwner: c.Address
    }): Ownable2Step_TransferOwnership {
        return {
            $: 'Ownable2Step_TransferOwnership',
            ...args,
            queryId: args.queryId ?? 0n
        }
    },
    fromSlice(s: c.Slice): Ownable2Step_TransferOwnership {
        loadAndCheckPrefix32(s, 0xf21b7da1, 'Ownable2Step_TransferOwnership');
        return {
            $: 'Ownable2Step_TransferOwnership',
            queryId: s.loadUintBig(64),
            newOwner: s.loadAddress(),
        }
    },
    store(self: Ownable2Step_TransferOwnership, b: c.Builder): void {
        b.storeUint(0xf21b7da1, 32);
        b.storeUint(self.queryId, 64);
        b.storeAddress(self.newOwner);
    },
    toCell(self: Ownable2Step_TransferOwnership): c.Cell {
        return makeCellFrom<Ownable2Step_TransferOwnership>(self, Ownable2Step_TransferOwnership.store);
    }
}

/**
 > struct (0xf9e29e4a) Ownable2Step_AcceptOwnership {
 >     queryId: uint64
 > }
 */
export interface Ownable2Step_AcceptOwnership {
    readonly $: 'Ownable2Step_AcceptOwnership'
    queryId: uint64
}

export const Ownable2Step_AcceptOwnership = {
    PREFIX: 0xf9e29e4a,

    create(args: {
        queryId?: uint64
    }): Ownable2Step_AcceptOwnership {
        return {
            $: 'Ownable2Step_AcceptOwnership',
            ...args,
            queryId: args.queryId ?? 0n
        }
    },
    fromSlice(s: c.Slice): Ownable2Step_AcceptOwnership {
        loadAndCheckPrefix32(s, 0xf9e29e4a, 'Ownable2Step_AcceptOwnership');
        return {
            $: 'Ownable2Step_AcceptOwnership',
            queryId: s.loadUintBig(64),
        }
    },
    store(self: Ownable2Step_AcceptOwnership, b: c.Builder): void {
        b.storeUint(0xf9e29e4a, 32);
        b.storeUint(self.queryId, 64);
    },
    toCell(self: Ownable2Step_AcceptOwnership): c.Cell {
        return makeCellFrom<Ownable2Step_AcceptOwnership>(self, Ownable2Step_AcceptOwnership.store);
    }
}

/**
 > struct Ownable2Step_OwnershipTransferRequested {
 >     queryId: uint64
 >     newOwner: address
 > }
 */
export interface Ownable2Step_OwnershipTransferRequested {
    readonly $: 'Ownable2Step_OwnershipTransferRequested'
    queryId: uint64
    newOwner: c.Address
}

export const Ownable2Step_OwnershipTransferRequested = {
    create(args: {
        queryId?: uint64
        newOwner: c.Address
    }): Ownable2Step_OwnershipTransferRequested {
        return {
            $: 'Ownable2Step_OwnershipTransferRequested',
            ...args,
            queryId: args.queryId ?? 0n
        }
    },
    fromSlice(s: c.Slice): Ownable2Step_OwnershipTransferRequested {
        return {
            $: 'Ownable2Step_OwnershipTransferRequested',
            queryId: s.loadUintBig(64),
            newOwner: s.loadAddress(),
        }
    },
    store(self: Ownable2Step_OwnershipTransferRequested, b: c.Builder): void {
        b.storeUint(self.queryId, 64);
        b.storeAddress(self.newOwner);
    },
    toCell(self: Ownable2Step_OwnershipTransferRequested): c.Cell {
        return makeCellFrom<Ownable2Step_OwnershipTransferRequested>(self, Ownable2Step_OwnershipTransferRequested.store);
    }
}

/**
 > struct Ownable2Step_OwnershipTransferred {
 >     queryId: uint64
 >     oldOwner: address
 >     newOwner: address
 > }
 */
export interface Ownable2Step_OwnershipTransferred {
    readonly $: 'Ownable2Step_OwnershipTransferred'
    queryId: uint64
    oldOwner: c.Address
    newOwner: c.Address
}

export const Ownable2Step_OwnershipTransferred = {
    create(args: {
        queryId?: uint64
        oldOwner: c.Address
        newOwner: c.Address
    }): Ownable2Step_OwnershipTransferred {
        return {
            $: 'Ownable2Step_OwnershipTransferred',
            ...args,
            queryId: args.queryId ?? 0n
        }
    },
    fromSlice(s: c.Slice): Ownable2Step_OwnershipTransferred {
        return {
            $: 'Ownable2Step_OwnershipTransferred',
            queryId: s.loadUintBig(64),
            oldOwner: s.loadAddress(),
            newOwner: s.loadAddress(),
        }
    },
    store(self: Ownable2Step_OwnershipTransferred, b: c.Builder): void {
        b.storeUint(self.queryId, 64);
        b.storeAddress(self.oldOwner);
        b.storeAddress(self.newOwner);
    },
    toCell(self: Ownable2Step_OwnershipTransferred): c.Cell {
        return makeCellFrom<Ownable2Step_OwnershipTransferred>(self, Ownable2Step_OwnershipTransferred.store);
    }
}

/**
 > struct (0x95cd540f) AccessControl_GrantRole {
 >     queryId: uint64
 >     role: uint256
 >     account: address
 > }
 */
export interface AccessControl_GrantRole {
    readonly $: 'AccessControl_GrantRole'
    queryId: uint64
    role: uint256
    account: c.Address
}

export const AccessControl_GrantRole = {
    PREFIX: 0x95cd540f,

    create(args: {
        queryId?: uint64
        role: uint256
        account: c.Address
    }): AccessControl_GrantRole {
        return {
            $: 'AccessControl_GrantRole',
            ...args,
            queryId: args.queryId ?? 0n
        }
    },
    fromSlice(s: c.Slice): AccessControl_GrantRole {
        loadAndCheckPrefix32(s, 0x95cd540f, 'AccessControl_GrantRole');
        return {
            $: 'AccessControl_GrantRole',
            queryId: s.loadUintBig(64),
            role: s.loadUintBig(256),
            account: s.loadAddress(),
        }
    },
    store(self: AccessControl_GrantRole, b: c.Builder): void {
        b.storeUint(0x95cd540f, 32);
        b.storeUint(self.queryId, 64);
        b.storeUint(self.role, 256);
        b.storeAddress(self.account);
    },
    toCell(self: AccessControl_GrantRole): c.Cell {
        return makeCellFrom<AccessControl_GrantRole>(self, AccessControl_GrantRole.store);
    }
}

/**
 > struct (0x969b0db9) AccessControl_RevokeRole {
 >     queryId: uint64
 >     role: uint256
 >     account: address
 > }
 */
export interface AccessControl_RevokeRole {
    readonly $: 'AccessControl_RevokeRole'
    queryId: uint64
    role: uint256
    account: c.Address
}

export const AccessControl_RevokeRole = {
    PREFIX: 0x969b0db9,

    create(args: {
        queryId?: uint64
        role: uint256
        account: c.Address
    }): AccessControl_RevokeRole {
        return {
            $: 'AccessControl_RevokeRole',
            ...args,
            queryId: args.queryId ?? 0n
        }
    },
    fromSlice(s: c.Slice): AccessControl_RevokeRole {
        loadAndCheckPrefix32(s, 0x969b0db9, 'AccessControl_RevokeRole');
        return {
            $: 'AccessControl_RevokeRole',
            queryId: s.loadUintBig(64),
            role: s.loadUintBig(256),
            account: s.loadAddress(),
        }
    },
    store(self: AccessControl_RevokeRole, b: c.Builder): void {
        b.storeUint(0x969b0db9, 32);
        b.storeUint(self.queryId, 64);
        b.storeUint(self.role, 256);
        b.storeAddress(self.account);
    },
    toCell(self: AccessControl_RevokeRole): c.Cell {
        return makeCellFrom<AccessControl_RevokeRole>(self, AccessControl_RevokeRole.store);
    }
}

/**
 > struct (0x39452c46) AccessControl_RenounceRole {
 >     queryId: uint64
 >     role: uint256
 >     callerConfirmation: address
 > }
 */
export interface AccessControl_RenounceRole {
    readonly $: 'AccessControl_RenounceRole'
    queryId: uint64
    role: uint256
    callerConfirmation: c.Address
}

export const AccessControl_RenounceRole = {
    PREFIX: 0x39452c46,

    create(args: {
        queryId?: uint64
        role: uint256
        callerConfirmation: c.Address
    }): AccessControl_RenounceRole {
        return {
            $: 'AccessControl_RenounceRole',
            ...args,
            queryId: args.queryId ?? 0n
        }
    },
    fromSlice(s: c.Slice): AccessControl_RenounceRole {
        loadAndCheckPrefix32(s, 0x39452c46, 'AccessControl_RenounceRole');
        return {
            $: 'AccessControl_RenounceRole',
            queryId: s.loadUintBig(64),
            role: s.loadUintBig(256),
            callerConfirmation: s.loadAddress(),
        }
    },
    store(self: AccessControl_RenounceRole, b: c.Builder): void {
        b.storeUint(0x39452c46, 32);
        b.storeUint(self.queryId, 64);
        b.storeUint(self.role, 256);
        b.storeAddress(self.callerConfirmation);
    },
    toCell(self: AccessControl_RenounceRole): c.Cell {
        return makeCellFrom<AccessControl_RenounceRole>(self, AccessControl_RenounceRole.store);
    }
}

/**
 > type AccessControl_InMessage = AccessControl_GrantRole | AccessControl_RevokeRole | AccessControl_RenounceRole
 */
export type AccessControl_InMessage =
    | AccessControl_GrantRole
    | AccessControl_RevokeRole
    | AccessControl_RenounceRole

export const AccessControl_InMessage = {
    fromSlice(s: c.Slice): AccessControl_InMessage {
        return lookupPrefix(s, 0x95cd540f, 32) ? AccessControl_GrantRole.fromSlice(s) :
            lookupPrefix(s, 0x969b0db9, 32) ? AccessControl_RevokeRole.fromSlice(s) :
            lookupPrefix(s, 0x39452c46, 32) ? AccessControl_RenounceRole.fromSlice(s) :
            throwNonePrefixMatch('AccessControl_InMessage');
    },
    store(self: AccessControl_InMessage, b: c.Builder): void {
        switch (self.$) {
            case 'AccessControl_GrantRole':
                AccessControl_GrantRole.store(self, b);
                break;
            case 'AccessControl_RevokeRole':
                AccessControl_RevokeRole.store(self, b);
                break;
            case 'AccessControl_RenounceRole':
                AccessControl_RenounceRole.store(self, b);
                break;
        }
    },
    toCell(self: AccessControl_InMessage): c.Cell {
        return makeCellFrom<AccessControl_InMessage>(self, AccessControl_InMessage.store);
    }
}

/**
 > struct (0xcf3ca837) AccessControl_RoleGranted {
 >     queryId: uint64
 >     role: uint256
 >     account: address
 >     sender: address
 > }
 */
export interface AccessControl_RoleGranted {
    readonly $: 'AccessControl_RoleGranted'
    queryId: uint64
    role: uint256
    account: c.Address
    sender: c.Address
}

export const AccessControl_RoleGranted = {
    PREFIX: 0xcf3ca837,

    create(args: {
        queryId?: uint64
        role: uint256
        account: c.Address
        sender: c.Address
    }): AccessControl_RoleGranted {
        return {
            $: 'AccessControl_RoleGranted',
            ...args,
            queryId: args.queryId ?? 0n
        }
    },
    fromSlice(s: c.Slice): AccessControl_RoleGranted {
        loadAndCheckPrefix32(s, 0xcf3ca837, 'AccessControl_RoleGranted');
        return {
            $: 'AccessControl_RoleGranted',
            queryId: s.loadUintBig(64),
            role: s.loadUintBig(256),
            account: s.loadAddress(),
            sender: s.loadAddress(),
        }
    },
    store(self: AccessControl_RoleGranted, b: c.Builder): void {
        b.storeUint(0xcf3ca837, 32);
        b.storeUint(self.queryId, 64);
        b.storeUint(self.role, 256);
        b.storeAddress(self.account);
        b.storeAddress(self.sender);
    },
    toCell(self: AccessControl_RoleGranted): c.Cell {
        return makeCellFrom<AccessControl_RoleGranted>(self, AccessControl_RoleGranted.store);
    }
}

/**
 > struct (0x990fe1c7) AccessControl_RoleRevoked {
 >     queryId: uint64
 >     role: uint256
 >     account: address
 >     sender: address
 > }
 */
export interface AccessControl_RoleRevoked {
    readonly $: 'AccessControl_RoleRevoked'
    queryId: uint64
    role: uint256
    account: c.Address
    sender: c.Address
}

export const AccessControl_RoleRevoked = {
    PREFIX: 0x990fe1c7,

    create(args: {
        queryId?: uint64
        role: uint256
        account: c.Address
        sender: c.Address
    }): AccessControl_RoleRevoked {
        return {
            $: 'AccessControl_RoleRevoked',
            ...args,
            queryId: args.queryId ?? 0n
        }
    },
    fromSlice(s: c.Slice): AccessControl_RoleRevoked {
        loadAndCheckPrefix32(s, 0x990fe1c7, 'AccessControl_RoleRevoked');
        return {
            $: 'AccessControl_RoleRevoked',
            queryId: s.loadUintBig(64),
            role: s.loadUintBig(256),
            account: s.loadAddress(),
            sender: s.loadAddress(),
        }
    },
    store(self: AccessControl_RoleRevoked, b: c.Builder): void {
        b.storeUint(0x990fe1c7, 32);
        b.storeUint(self.queryId, 64);
        b.storeUint(self.role, 256);
        b.storeAddress(self.account);
        b.storeAddress(self.sender);
    },
    toCell(self: AccessControl_RoleRevoked): c.Cell {
        return makeCellFrom<AccessControl_RoleRevoked>(self, AccessControl_RoleRevoked.store);
    }
}

/**
 > struct AccessControl_Data {
 >     roles: map<uint256, Cell<AccessControl_RoleData>>
 > }
 */
export interface AccessControl_Data {
    readonly $: 'AccessControl_Data'
    roles: Map<uint256, AccessControl_RoleData> /* = [] as map<uint256, Cell<AccessControl_RoleData>> */
}

export const AccessControl_Data = {
    create(args: {
        roles: Map<uint256, AccessControl_RoleData> /* = [] as map<uint256, Cell<AccessControl_RoleData>> */
    }): AccessControl_Data {
        return {
            $: 'AccessControl_Data',
            ...args
        }
    },
    fromSlice(s: c.Slice): AccessControl_Data {
        return {
            $: 'AccessControl_Data',
            roles: dictToMap(c.Dictionary.load<uint256, AccessControl_RoleData>(c.Dictionary.Keys.BigUint(256), createDictionaryValue<AccessControl_RoleData>(
                            (s) => loadCellRef<AccessControl_RoleData>(s, AccessControl_RoleData.fromSlice),
                            (v,b) => storeCellRef<AccessControl_RoleData>(v, b, AccessControl_RoleData.store)
                        ), s)),
        }
    },
    store(self: AccessControl_Data, b: c.Builder): void {
        b.storeDict<uint256, AccessControl_RoleData>(mapToDict(self.roles, c.Dictionary.Keys.BigUint(256), createDictionaryValue<AccessControl_RoleData>(
                        (s) => loadCellRef<AccessControl_RoleData>(s, AccessControl_RoleData.fromSlice),
                        (v,b) => storeCellRef<AccessControl_RoleData>(v, b, AccessControl_RoleData.store)
                    )), c.Dictionary.Keys.BigUint(256), createDictionaryValue<AccessControl_RoleData>(
            (s) => loadCellRef<AccessControl_RoleData>(s, AccessControl_RoleData.fromSlice),
            (v,b) => storeCellRef<AccessControl_RoleData>(v, b, AccessControl_RoleData.store)
        ));
    },
    toCell(self: AccessControl_Data): c.Cell {
        return makeCellFrom<AccessControl_Data>(self, AccessControl_Data.store);
    }
}

/**
 > struct AccessControl_RoleData {
 >     adminRole: uint256
 >     membersLen: uint64
 >     hasRole: map<address, bool>
 > }
 */
export interface AccessControl_RoleData {
    readonly $: 'AccessControl_RoleData'
    adminRole: uint256
    membersLen: uint64
    hasRole: Map<c.Address, boolean> /* = [] as map<address, bool> */
}

export const AccessControl_RoleData = {
    create(args: {
        adminRole: uint256
        membersLen: uint64
        hasRole: Map<c.Address, boolean> /* = [] as map<address, bool> */
    }): AccessControl_RoleData {
        return {
            $: 'AccessControl_RoleData',
            ...args
        }
    },
    fromSlice(s: c.Slice): AccessControl_RoleData {
        return {
            $: 'AccessControl_RoleData',
            adminRole: s.loadUintBig(256),
            membersLen: s.loadUintBig(64),
            hasRole: dictToMap(c.Dictionary.load<c.Address, boolean>(c.Dictionary.Keys.Address(), c.Dictionary.Values.Bool(), s)),
        }
    },
    store(self: AccessControl_RoleData, b: c.Builder): void {
        b.storeUint(self.adminRole, 256);
        b.storeUint(self.membersLen, 64);
        b.storeDict<c.Address, boolean>(mapToDict(self.hasRole, c.Dictionary.Keys.Address(), c.Dictionary.Values.Bool()), c.Dictionary.Keys.Address(), c.Dictionary.Values.Bool());
    },
    toCell(self: AccessControl_RoleData): c.Cell {
        return makeCellFrom<AccessControl_RoleData>(self, AccessControl_RoleData.store);
    }
}

/**
 > struct (0x0aa811ed) Upgradeable_Upgrade {
 >     queryId: uint64
 >     code: cell
 > }
 */
export interface Upgradeable_Upgrade {
    readonly $: 'Upgradeable_Upgrade'
    queryId: uint64
    code: c.Cell
}

export const Upgradeable_Upgrade = {
    PREFIX: 0x0aa811ed,

    create(args: {
        queryId?: uint64
        code: c.Cell
    }): Upgradeable_Upgrade {
        return {
            $: 'Upgradeable_Upgrade',
            ...args,
            queryId: args.queryId ?? 0n
        }
    },
    fromSlice(s: c.Slice): Upgradeable_Upgrade {
        loadAndCheckPrefix32(s, 0x0aa811ed, 'Upgradeable_Upgrade');
        return {
            $: 'Upgradeable_Upgrade',
            queryId: s.loadUintBig(64),
            code: s.loadRef(),
        }
    },
    store(self: Upgradeable_Upgrade, b: c.Builder): void {
        b.storeUint(0x0aa811ed, 32);
        b.storeUint(self.queryId, 64);
        b.storeRef(self.code);
    },
    toCell(self: Upgradeable_Upgrade): c.Cell {
        return makeCellFrom<Upgradeable_Upgrade>(self, Upgradeable_Upgrade.store);
    }
}

/**
 > struct Upgradeable_UpgradedEvent {
 >     code: cell
 >     hash: uint256
 >     version: UnsafeBodyNoRef<slice>
 > }
 */
export interface Upgradeable_UpgradedEvent {
    readonly $: 'Upgradeable_UpgradedEvent'
    code: c.Cell
    hash: uint256
    version: UnsafeBodyNoRef<c.Slice>
}

export const Upgradeable_UpgradedEvent = {
    create(args: {
        code: c.Cell
        hash: uint256
        version: UnsafeBodyNoRef<c.Slice>
    }): Upgradeable_UpgradedEvent {
        return {
            $: 'Upgradeable_UpgradedEvent',
            ...args
        }
    },
    fromSlice(s: c.Slice): Upgradeable_UpgradedEvent {
        throw new Error(`Can't unpack 'Upgradeable_UpgradedEvent' from cell, because 'UnsafeBodyNoRef.forceInline' is 'slice' (it can be used for writing only)`);
    },
    store(self: Upgradeable_UpgradedEvent, b: c.Builder): void {
        b.storeRef(self.code);
        b.storeUint(self.hash, 256);
        b.storeSlice(self.version.forceInline);
    },
    toCell(self: Upgradeable_UpgradedEvent): c.Cell {
        return makeCellFrom<Upgradeable_UpgradedEvent>(self, Upgradeable_UpgradedEvent.store);
    }
}

/**
 > type ForwardPayloadRemainder = RemainingBitsAndRefs
 */
export type ForwardPayloadRemainder = RemainingBitsAndRefs

export const ForwardPayloadRemainder = {
    fromSlice(s: c.Slice): ForwardPayloadRemainder {
        return loadTolkRemaining(s);
    },
    store(self: ForwardPayloadRemainder, b: c.Builder): void {
        storeTolkRemaining(self, b);
    },
    toCell(self: ForwardPayloadRemainder): c.Cell {
        return makeCellFrom<ForwardPayloadRemainder>(self, ForwardPayloadRemainder.store);
    }
}

/**
 > struct (0x0f8a7ea5) AskToTransfer {
 >     queryId: uint64
 >     jettonAmount: coins
 >     transferRecipient: address
 >     sendExcessesTo: address?
 >     customPayload: cell?
 >     forwardTonAmount: coins
 >     forwardPayload: ForwardPayloadRemainder
 > }
 */
export interface AskToTransfer {
    readonly $: 'AskToTransfer'
    queryId: uint64
    jettonAmount: coins
    transferRecipient: c.Address
    sendExcessesTo: c.Address | null
    customPayload: c.Cell | null
    forwardTonAmount: coins
    forwardPayload: ForwardPayloadRemainder
}

export const AskToTransfer = {
    PREFIX: 0x0f8a7ea5,

    create(args: {
        queryId?: uint64
        jettonAmount: coins
        transferRecipient: c.Address
        sendExcessesTo: c.Address | null
        customPayload: c.Cell | null
        forwardTonAmount: coins
        forwardPayload: ForwardPayloadRemainder
    }): AskToTransfer {
        return {
            $: 'AskToTransfer',
            ...args,
            queryId: args.queryId ?? 0n
        }
    },
    fromSlice(s: c.Slice): AskToTransfer {
        loadAndCheckPrefix32(s, 0x0f8a7ea5, 'AskToTransfer');
        return {
            $: 'AskToTransfer',
            queryId: s.loadUintBig(64),
            jettonAmount: s.loadCoins(),
            transferRecipient: s.loadAddress(),
            sendExcessesTo: s.loadMaybeAddress(),
            customPayload: s.loadBoolean() ? s.loadRef() : null,
            forwardTonAmount: s.loadCoins(),
            forwardPayload: ForwardPayloadRemainder.fromSlice(s),
        }
    },
    store(self: AskToTransfer, b: c.Builder): void {
        b.storeUint(0x0f8a7ea5, 32);
        b.storeUint(self.queryId, 64);
        b.storeCoins(self.jettonAmount);
        b.storeAddress(self.transferRecipient);
        b.storeAddress(self.sendExcessesTo);
        storeTolkNullable<c.Cell>(self.customPayload, b,
            (v,b) => b.storeRef(v)
        );
        b.storeCoins(self.forwardTonAmount);
        ForwardPayloadRemainder.store(self.forwardPayload, b);
    },
    toCell(self: AskToTransfer): c.Cell {
        return makeCellFrom<AskToTransfer>(self, AskToTransfer.store);
    }
}

/**
 > struct (0x7362d09c) TransferNotificationForRecipient {
 >     queryId: uint64
 >     jettonAmount: coins
 >     transferInitiator: address?
 >     forwardPayload: ForwardPayloadRemainder
 > }
 */
export interface TransferNotificationForRecipient {
    readonly $: 'TransferNotificationForRecipient'
    queryId: uint64
    jettonAmount: coins
    transferInitiator: c.Address | null
    forwardPayload: ForwardPayloadRemainder
}

export const TransferNotificationForRecipient = {
    PREFIX: 0x7362d09c,

    create(args: {
        queryId?: uint64
        jettonAmount: coins
        transferInitiator: c.Address | null
        forwardPayload: ForwardPayloadRemainder
    }): TransferNotificationForRecipient {
        return {
            $: 'TransferNotificationForRecipient',
            ...args,
            queryId: args.queryId ?? 0n
        }
    },
    fromSlice(s: c.Slice): TransferNotificationForRecipient {
        loadAndCheckPrefix32(s, 0x7362d09c, 'TransferNotificationForRecipient');
        return {
            $: 'TransferNotificationForRecipient',
            queryId: s.loadUintBig(64),
            jettonAmount: s.loadCoins(),
            transferInitiator: s.loadMaybeAddress(),
            forwardPayload: ForwardPayloadRemainder.fromSlice(s),
        }
    },
    store(self: TransferNotificationForRecipient, b: c.Builder): void {
        b.storeUint(0x7362d09c, 32);
        b.storeUint(self.queryId, 64);
        b.storeCoins(self.jettonAmount);
        b.storeAddress(self.transferInitiator);
        ForwardPayloadRemainder.store(self.forwardPayload, b);
    },
    toCell(self: TransferNotificationForRecipient): c.Cell {
        return makeCellFrom<TransferNotificationForRecipient>(self, TransferNotificationForRecipient.store);
    }
}

/**
 > struct (0xd53276db) ReturnExcessesBack {
 >     queryId: uint64
 > }
 */
export interface ReturnExcessesBack {
    readonly $: 'ReturnExcessesBack'
    queryId: uint64
}

export const ReturnExcessesBack = {
    PREFIX: 0xd53276db,

    create(args: {
        queryId?: uint64
    }): ReturnExcessesBack {
        return {
            $: 'ReturnExcessesBack',
            ...args,
            queryId: args.queryId ?? 0n
        }
    },
    fromSlice(s: c.Slice): ReturnExcessesBack {
        loadAndCheckPrefix32(s, 0xd53276db, 'ReturnExcessesBack');
        return {
            $: 'ReturnExcessesBack',
            queryId: s.loadUintBig(64),
        }
    },
    store(self: ReturnExcessesBack, b: c.Builder): void {
        b.storeUint(0xd53276db, 32);
        b.storeUint(self.queryId, 64);
    },
    toCell(self: ReturnExcessesBack): c.Cell {
        return makeCellFrom<ReturnExcessesBack>(self, ReturnExcessesBack.store);
    }
}

/**
 > struct (0xba466447) Deployable_Initialize {
 >     stateInit: ContractState
 > }
 */
export interface Deployable_Initialize {
    readonly $: 'Deployable_Initialize'
    stateInit: ContractState
}

export const Deployable_Initialize = {
    PREFIX: 0xba466447,

    create(args: {
        stateInit: ContractState
    }): Deployable_Initialize {
        return {
            $: 'Deployable_Initialize',
            ...args
        }
    },
    fromSlice(s: c.Slice): Deployable_Initialize {
        loadAndCheckPrefix32(s, 0xba466447, 'Deployable_Initialize');
        return {
            $: 'Deployable_Initialize',
            stateInit: ContractState.fromSlice(s),
        }
    },
    store(self: Deployable_Initialize, b: c.Builder): void {
        b.storeUint(0xba466447, 32);
        ContractState.store(self.stateInit, b);
    },
    toCell(self: Deployable_Initialize): c.Cell {
        return makeCellFrom<Deployable_Initialize>(self, Deployable_Initialize.store);
    }
}

/**
 > struct (0x31768d95) Router_CCIPSend {
 >     queryId: uint64
 >     destChainSelector: uint64
 >     receiver: CrossChainAddress
 >     data: SnakedCell<byte>
 >     tokenAmounts: SnakedCell<TokenAmount>
 >     feeToken: address?
 >     extraArgs: Cell<ExtraArgs>
 > }
 */
export interface Router_CCIPSend {
    readonly $: 'Router_CCIPSend'
    queryId: uint64
    destChainSelector: uint64
    receiver: CrossChainAddress
    data: SnakedCell<byte>
    tokenAmounts: SnakedCell<TokenAmount>
    feeToken: c.Address | null
    extraArgs: ExtraArgs
}

export const Router_CCIPSend = {
    PREFIX: 0x31768d95,

    create(args: {
        queryId?: uint64
        destChainSelector: uint64
        receiver: CrossChainAddress
        data: SnakedCell<byte>
        tokenAmounts: SnakedCell<TokenAmount>
        feeToken: c.Address | null
        extraArgs: ExtraArgs
    }): Router_CCIPSend {
        return {
            $: 'Router_CCIPSend',
            ...args,
            queryId: args.queryId ?? 0n
        }
    },
    fromSlice(s: c.Slice): Router_CCIPSend {
        loadAndCheckPrefix32(s, 0x31768d95, 'Router_CCIPSend');
        return {
            $: 'Router_CCIPSend',
            queryId: s.loadUintBig(64),
            destChainSelector: s.loadUintBig(64),
            receiver: CrossChainAddress.fromSlice(s),
            data: loadSnakedCellOf(s, (s) => s.loadUintBig(8)),
            tokenAmounts: loadSnakedCellOf(s, TokenAmount.fromSlice),
            feeToken: s.loadMaybeAddress(),
            extraArgs: loadCellRef<ExtraArgs>(s, ExtraArgs.fromSlice),
        }
    },
    store(self: Router_CCIPSend, b: c.Builder): void {
        b.storeUint(0x31768d95, 32);
        b.storeUint(self.queryId, 64);
        b.storeUint(self.destChainSelector, 64);
        CrossChainAddress.store(self.receiver, b);
        storeSnakedCellOf(self.data, b, (v, b) => b.storeUint(v, 8));
        storeSnakedCellOf(self.tokenAmounts, b, TokenAmount.store);
        b.storeAddress(self.feeToken);
        storeCellRef<ExtraArgs>(self.extraArgs, b, ExtraArgs.store);
    },
    toCell(self: Router_CCIPSend): c.Cell {
        return makeCellFrom<Router_CCIPSend>(self, Router_CCIPSend.store);
    }
}

/**
 > struct (0x78d0f21e) Router_CCIPSendACK {
 >     queryId: uint64
 >     messageId: uint256
 > }
 */
export interface Router_CCIPSendACK {
    readonly $: 'Router_CCIPSendACK'
    queryId: uint64
    messageId: uint256
}

export const Router_CCIPSendACK = {
    PREFIX: 0x78d0f21e,

    create(args: {
        queryId?: uint64
        messageId: uint256
    }): Router_CCIPSendACK {
        return {
            $: 'Router_CCIPSendACK',
            ...args,
            queryId: args.queryId ?? 0n
        }
    },
    fromSlice(s: c.Slice): Router_CCIPSendACK {
        loadAndCheckPrefix32(s, 0x78d0f21e, 'Router_CCIPSendACK');
        return {
            $: 'Router_CCIPSendACK',
            queryId: s.loadUintBig(64),
            messageId: s.loadUintBig(256),
        }
    },
    store(self: Router_CCIPSendACK, b: c.Builder): void {
        b.storeUint(0x78d0f21e, 32);
        b.storeUint(self.queryId, 64);
        b.storeUint(self.messageId, 256);
    },
    toCell(self: Router_CCIPSendACK): c.Cell {
        return makeCellFrom<Router_CCIPSendACK>(self, Router_CCIPSendACK.store);
    }
}

/**
 > struct (0x7c17e3df) Router_CCIPSendNACK {
 >     queryId: uint64
 >     errorCode: int32
 > }
 */
export interface Router_CCIPSendNACK {
    readonly $: 'Router_CCIPSendNACK'
    queryId: uint64
    errorCode: int32
}

export const Router_CCIPSendNACK = {
    PREFIX: 0x7c17e3df,

    create(args: {
        queryId?: uint64
        errorCode: int32
    }): Router_CCIPSendNACK {
        return {
            $: 'Router_CCIPSendNACK',
            ...args,
            queryId: args.queryId ?? 0n
        }
    },
    fromSlice(s: c.Slice): Router_CCIPSendNACK {
        loadAndCheckPrefix32(s, 0x7c17e3df, 'Router_CCIPSendNACK');
        return {
            $: 'Router_CCIPSendNACK',
            queryId: s.loadUintBig(64),
            errorCode: s.loadIntBig(32),
        }
    },
    store(self: Router_CCIPSendNACK, b: c.Builder): void {
        b.storeUint(0x7c17e3df, 32);
        b.storeUint(self.queryId, 64);
        b.storeInt(self.errorCode, 32);
    },
    toCell(self: Router_CCIPSendNACK): c.Cell {
        return makeCellFrom<Router_CCIPSendNACK>(self, Router_CCIPSendNACK.store);
    }
}

/**
 > struct (0x5b4bc7a6) Receiver_CCIPReceiveV2 {
 >     execId: uint192
 >     queryId: uint64
 >     responseValue: coins
 >     message: Cell<Any2TVMMessage>
 >     receiverAccounts: array<address>
 > }
 */
export interface Receiver_CCIPReceiveV2 {
    readonly $: 'Receiver_CCIPReceiveV2'
    execId: uint192
    queryId: uint64
    responseValue: coins
    message: Any2TVMMessage
    receiverAccounts: array<c.Address>
}

export const Receiver_CCIPReceiveV2 = {
    PREFIX: 0x5b4bc7a6,

    create(args: {
        execId: uint192
        queryId?: uint64
        responseValue: coins
        message: Any2TVMMessage
        receiverAccounts: array<c.Address>
    }): Receiver_CCIPReceiveV2 {
        return {
            $: 'Receiver_CCIPReceiveV2',
            ...args,
            queryId: args.queryId ?? 0n
        }
    },
    fromSlice(s: c.Slice): Receiver_CCIPReceiveV2 {
        loadAndCheckPrefix32(s, 0x5b4bc7a6, 'Receiver_CCIPReceiveV2');
        return {
            $: 'Receiver_CCIPReceiveV2',
            execId: s.loadUintBig(192),
            queryId: s.loadUintBig(64),
            responseValue: s.loadCoins(),
            message: loadCellRef<Any2TVMMessage>(s, Any2TVMMessage.fromSlice),
            receiverAccounts: loadArrayOf<c.Address>(s,
                (s) => s.loadAddress()
            ),
        }
    },
    store(self: Receiver_CCIPReceiveV2, b: c.Builder): void {
        b.storeUint(0x5b4bc7a6, 32);
        b.storeUint(self.execId, 192);
        b.storeUint(self.queryId, 64);
        b.storeCoins(self.responseValue);
        storeCellRef<Any2TVMMessage>(self.message, b, Any2TVMMessage.store);
        storeArrayOf<c.Address>(self.receiverAccounts, b,
            (v,b) => b.storeAddress(v)
        );
    },
    toCell(self: Receiver_CCIPReceiveV2): c.Cell {
        return makeCellFrom<Receiver_CCIPReceiveV2>(self, Receiver_CCIPReceiveV2.store);
    }
}

/**
 > struct (0x1e55bbf6) Router_CCIPReceiveConfirm {
 >     queryId: uint64
 >     execId: ReceiveExecutionID
 > }
 */
export interface Router_CCIPReceiveConfirm {
    readonly $: 'Router_CCIPReceiveConfirm'
    queryId: uint64
    execId: ReceiveExecutionID
}

export const Router_CCIPReceiveConfirm = {
    PREFIX: 0x1e55bbf6,

    create(args: {
        queryId?: uint64
        execId: ReceiveExecutionID
    }): Router_CCIPReceiveConfirm {
        return {
            $: 'Router_CCIPReceiveConfirm',
            ...args,
            queryId: args.queryId ?? 0n
        }
    },
    fromSlice(s: c.Slice): Router_CCIPReceiveConfirm {
        loadAndCheckPrefix32(s, 0x1e55bbf6, 'Router_CCIPReceiveConfirm');
        return {
            $: 'Router_CCIPReceiveConfirm',
            queryId: s.loadUintBig(64),
            execId: ReceiveExecutionID.fromSlice(s),
        }
    },
    store(self: Router_CCIPReceiveConfirm, b: c.Builder): void {
        b.storeUint(0x1e55bbf6, 32);
        b.storeUint(self.queryId, 64);
        ReceiveExecutionID.store(self.execId, b);
    },
    toCell(self: Router_CCIPReceiveConfirm): c.Cell {
        return makeCellFrom<Router_CCIPReceiveConfirm>(self, Router_CCIPReceiveConfirm.store);
    }
}

/**
 > struct Any2TVMMessage {
 >     messageId: uint256
 >     sourceChainSelector: uint64
 >     sender: CrossChainAddress
 >     data: SnakedCell<byte>
 >     tokenAmounts: SnakedCell<TokenAmount>?
 > }
 */
export interface Any2TVMMessage {
    readonly $: 'Any2TVMMessage'
    messageId: uint256
    sourceChainSelector: uint64
    sender: CrossChainAddress
    data: SnakedCell<byte>
    tokenAmounts: SnakedCell<TokenAmount> | null
}

export const Any2TVMMessage = {
    create(args: {
        messageId: uint256
        sourceChainSelector: uint64
        sender: CrossChainAddress
        data: SnakedCell<byte>
        tokenAmounts: SnakedCell<TokenAmount> | null
    }): Any2TVMMessage {
        return {
            $: 'Any2TVMMessage',
            ...args
        }
    },
    fromSlice(s: c.Slice): Any2TVMMessage {
        return {
            $: 'Any2TVMMessage',
            messageId: s.loadUintBig(256),
            sourceChainSelector: s.loadUintBig(64),
            sender: CrossChainAddress.fromSlice(s),
            data: loadSnakedCellOf(s, (s) => s.loadUintBig(8)),
            tokenAmounts: s.loadBoolean() ? loadSnakedCellOf(s, TokenAmount.fromSlice) : null,
        }
    },
    store(self: Any2TVMMessage, b: c.Builder): void {
        b.storeUint(self.messageId, 256);
        b.storeUint(self.sourceChainSelector, 64);
        CrossChainAddress.store(self.sender, b);
        storeSnakedCellOf(self.data, b, (v, b) => b.storeUint(v, 8));
        storeTolkNullable<SnakedCell<TokenAmount>>(self.tokenAmounts, b, (v,b) => storeSnakedCellOf(v, b, TokenAmount.store));
    },
    toCell(self: Any2TVMMessage): c.Cell {
        return makeCellFrom<Any2TVMMessage>(self, Any2TVMMessage.store);
    }
}

/**
 > type ReceiveExecutionID = uint192
 */
export type ReceiveExecutionID = uint192

export const ReceiveExecutionID = {
    fromSlice(s: c.Slice): ReceiveExecutionID {
        return s.loadUintBig(192);
    },
    store(self: ReceiveExecutionID, b: c.Builder): void {
        b.storeUint(self, 192);
    },
    toCell(self: ReceiveExecutionID): c.Cell {
        return makeCellFrom<ReceiveExecutionID>(self, ReceiveExecutionID.store);
    }
}

/**
 > struct (0x6890a205) DepositAccount_Init {
 >     queryId: uint64
 >     context: cell?
 > }
 */
export interface DepositAccount_Init {
    readonly $: 'DepositAccount_Init'
    queryId: uint64
    context: c.Cell | null
}

export const DepositAccount_Init = {
    PREFIX: 0x6890a205,

    create(args: {
        queryId?: uint64
        context: c.Cell | null
    }): DepositAccount_Init {
        return {
            $: 'DepositAccount_Init',
            ...args,
            queryId: args.queryId ?? 0n
        }
    },
    fromSlice(s: c.Slice): DepositAccount_Init {
        loadAndCheckPrefix32(s, 0x6890a205, 'DepositAccount_Init');
        return {
            $: 'DepositAccount_Init',
            queryId: s.loadUintBig(64),
            context: s.loadBoolean() ? s.loadRef() : null,
        }
    },
    store(self: DepositAccount_Init, b: c.Builder): void {
        b.storeUint(0x6890a205, 32);
        b.storeUint(self.queryId, 64);
        storeTolkNullable<c.Cell>(self.context, b,
            (v,b) => b.storeRef(v)
        );
    },
    toCell(self: DepositAccount_Init): c.Cell {
        return makeCellFrom<DepositAccount_Init>(self, DepositAccount_Init.store);
    }
}

/**
 > struct (0x784d98e9) DepositAccount_Initialized {
 >     queryId: uint64
 >     context: cell?
 > }
 */
export interface DepositAccount_Initialized {
    readonly $: 'DepositAccount_Initialized'
    queryId: uint64
    context: c.Cell | null
}

export const DepositAccount_Initialized = {
    PREFIX: 0x784d98e9,

    create(args: {
        queryId?: uint64
        context: c.Cell | null
    }): DepositAccount_Initialized {
        return {
            $: 'DepositAccount_Initialized',
            ...args,
            queryId: args.queryId ?? 0n
        }
    },
    fromSlice(s: c.Slice): DepositAccount_Initialized {
        loadAndCheckPrefix32(s, 0x784d98e9, 'DepositAccount_Initialized');
        return {
            $: 'DepositAccount_Initialized',
            queryId: s.loadUintBig(64),
            context: s.loadBoolean() ? s.loadRef() : null,
        }
    },
    store(self: DepositAccount_Initialized, b: c.Builder): void {
        b.storeUint(0x784d98e9, 32);
        b.storeUint(self.queryId, 64);
        storeTolkNullable<c.Cell>(self.context, b,
            (v,b) => b.storeRef(v)
        );
    },
    toCell(self: DepositAccount_Initialized): c.Cell {
        return makeCellFrom<DepositAccount_Initialized>(self, DepositAccount_Initialized.store);
    }
}

/**
 > struct (0x9293d68e) DepositAccount_WalletUnavailable {
 >     queryId: uint64
 >     context: cell?
 > }
 */
export interface DepositAccount_WalletUnavailable {
    readonly $: 'DepositAccount_WalletUnavailable'
    queryId: uint64
    context: c.Cell | null
}

export const DepositAccount_WalletUnavailable = {
    PREFIX: 0x9293d68e,

    create(args: {
        queryId?: uint64
        context: c.Cell | null
    }): DepositAccount_WalletUnavailable {
        return {
            $: 'DepositAccount_WalletUnavailable',
            ...args,
            queryId: args.queryId ?? 0n
        }
    },
    fromSlice(s: c.Slice): DepositAccount_WalletUnavailable {
        loadAndCheckPrefix32(s, 0x9293d68e, 'DepositAccount_WalletUnavailable');
        return {
            $: 'DepositAccount_WalletUnavailable',
            queryId: s.loadUintBig(64),
            context: s.loadBoolean() ? s.loadRef() : null,
        }
    },
    store(self: DepositAccount_WalletUnavailable, b: c.Builder): void {
        b.storeUint(0x9293d68e, 32);
        b.storeUint(self.queryId, 64);
        storeTolkNullable<c.Cell>(self.context, b,
            (v,b) => b.storeRef(v)
        );
    },
    toCell(self: DepositAccount_WalletUnavailable): c.Cell {
        return makeCellFrom<DepositAccount_WalletUnavailable>(self, DepositAccount_WalletUnavailable.store);
    }
}

/**
 > struct (0x1936d112) DepositAccount_Withdraw {
 >     queryId: uint64
 >     ask: AskToTransfer
 > }
 */
export interface DepositAccount_Withdraw {
    readonly $: 'DepositAccount_Withdraw'
    queryId: uint64
    ask: AskToTransfer
}

export const DepositAccount_Withdraw = {
    PREFIX: 0x1936d112,

    create(args: {
        queryId?: uint64
        ask: AskToTransfer
    }): DepositAccount_Withdraw {
        return {
            $: 'DepositAccount_Withdraw',
            ...args,
            queryId: args.queryId ?? 0n
        }
    },
    fromSlice(s: c.Slice): DepositAccount_Withdraw {
        loadAndCheckPrefix32(s, 0x1936d112, 'DepositAccount_Withdraw');
        return {
            $: 'DepositAccount_Withdraw',
            queryId: s.loadUintBig(64),
            ask: AskToTransfer.fromSlice(s),
        }
    },
    store(self: DepositAccount_Withdraw, b: c.Builder): void {
        b.storeUint(0x1936d112, 32);
        b.storeUint(self.queryId, 64);
        AskToTransfer.store(self.ask, b);
    },
    toCell(self: DepositAccount_Withdraw): c.Cell {
        return makeCellFrom<DepositAccount_Withdraw>(self, DepositAccount_Withdraw.store);
    }
}

/**
 > struct (0xa51b6cba) DepositAccount_WithdrawFailed {
 >     queryId: uint64
 >     user: address
 >     token: address
 >     walletAddress: address
 >     request: Cell<DepositAccount_Withdraw>
 > }
 */
export interface DepositAccount_WithdrawFailed {
    readonly $: 'DepositAccount_WithdrawFailed'
    queryId: uint64
    user: c.Address
    token: c.Address
    walletAddress: c.Address
    request: DepositAccount_Withdraw
}

export const DepositAccount_WithdrawFailed = {
    PREFIX: 0xa51b6cba,

    create(args: {
        queryId?: uint64
        user: c.Address
        token: c.Address
        walletAddress: c.Address
        request: DepositAccount_Withdraw
    }): DepositAccount_WithdrawFailed {
        return {
            $: 'DepositAccount_WithdrawFailed',
            ...args,
            queryId: args.queryId ?? 0n
        }
    },
    fromSlice(s: c.Slice): DepositAccount_WithdrawFailed {
        loadAndCheckPrefix32(s, 0xa51b6cba, 'DepositAccount_WithdrawFailed');
        return {
            $: 'DepositAccount_WithdrawFailed',
            queryId: s.loadUintBig(64),
            user: s.loadAddress(),
            token: s.loadAddress(),
            walletAddress: s.loadAddress(),
            request: loadCellRef<DepositAccount_Withdraw>(s, DepositAccount_Withdraw.fromSlice),
        }
    },
    store(self: DepositAccount_WithdrawFailed, b: c.Builder): void {
        b.storeUint(0xa51b6cba, 32);
        b.storeUint(self.queryId, 64);
        b.storeAddress(self.user);
        b.storeAddress(self.token);
        b.storeAddress(self.walletAddress);
        storeCellRef<DepositAccount_Withdraw>(self.request, b, DepositAccount_Withdraw.store);
    },
    toCell(self: DepositAccount_WithdrawFailed): c.Cell {
        return makeCellFrom<DepositAccount_WithdrawFailed>(self, DepositAccount_WithdrawFailed.store);
    }
}

/**
 > struct (0xdcf993c2) OnRamp_Send {
 >     msg: Cell<Router_CCIPSend>
 >     metadata: Metadata
 > }
 */
export interface OnRamp_Send {
    readonly $: 'OnRamp_Send'
    msg: Router_CCIPSend
    metadata: Metadata
}

export const OnRamp_Send = {
    PREFIX: 0xdcf993c2,

    create(args: {
        msg: Router_CCIPSend
        metadata: Metadata
    }): OnRamp_Send {
        return {
            $: 'OnRamp_Send',
            ...args
        }
    },
    fromSlice(s: c.Slice): OnRamp_Send {
        loadAndCheckPrefix32(s, 0xdcf993c2, 'OnRamp_Send');
        return {
            $: 'OnRamp_Send',
            msg: loadCellRef<Router_CCIPSend>(s, Router_CCIPSend.fromSlice),
            metadata: Metadata.fromSlice(s),
        }
    },
    store(self: OnRamp_Send, b: c.Builder): void {
        b.storeUint(0xdcf993c2, 32);
        storeCellRef<Router_CCIPSend>(self.msg, b, Router_CCIPSend.store);
        Metadata.store(self.metadata, b);
    },
    toCell(self: OnRamp_Send): c.Cell {
        return makeCellFrom<OnRamp_Send>(self, OnRamp_Send.store);
    }
}

/**
 > struct (0x9c2ccc7e) OnRamp_GetValidatedFee {
 >     queryId: uint64
 >     ccipSend: Cell<Router_CCIPSend>
 >     context: cell?
 > }
 */
export interface OnRamp_GetValidatedFee {
    readonly $: 'OnRamp_GetValidatedFee'
    queryId: uint64
    ccipSend: Router_CCIPSend
    context: c.Cell | null /* = null */
}

export const OnRamp_GetValidatedFee = {
    PREFIX: 0x9c2ccc7e,

    create(args: {
        queryId?: uint64
        ccipSend: Router_CCIPSend
        context?: c.Cell | null /* = null */
    }): OnRamp_GetValidatedFee {
        return {
            $: 'OnRamp_GetValidatedFee',
            context: null,
            ...args,
            queryId: args.queryId ?? 0n
        }
    },
    fromSlice(s: c.Slice): OnRamp_GetValidatedFee {
        loadAndCheckPrefix32(s, 0x9c2ccc7e, 'OnRamp_GetValidatedFee');
        return {
            $: 'OnRamp_GetValidatedFee',
            queryId: s.loadUintBig(64),
            ccipSend: loadCellRef<Router_CCIPSend>(s, Router_CCIPSend.fromSlice),
            context: s.loadBoolean() ? s.loadRef() : null,
        }
    },
    store(self: OnRamp_GetValidatedFee, b: c.Builder): void {
        b.storeUint(0x9c2ccc7e, 32);
        b.storeUint(self.queryId, 64);
        storeCellRef<Router_CCIPSend>(self.ccipSend, b, Router_CCIPSend.store);
        storeTolkNullable<c.Cell>(self.context, b,
            (v,b) => b.storeRef(v)
        );
    },
    toCell(self: OnRamp_GetValidatedFee): c.Cell {
        return makeCellFrom<OnRamp_GetValidatedFee>(self, OnRamp_GetValidatedFee.store);
    }
}

/**
 > struct (0x2afb11bd) OnRamp_MessageValidated {
 >     fee: coins
 >     msg: Cell<Router_CCIPSend>
 >     context: cell?
 > }
 */
export interface OnRamp_MessageValidated {
    readonly $: 'OnRamp_MessageValidated'
    fee: coins
    msg: Router_CCIPSend
    context: c.Cell | null
}

export const OnRamp_MessageValidated = {
    PREFIX: 0x2afb11bd,

    create(args: {
        fee: coins
        msg: Router_CCIPSend
        context: c.Cell | null
    }): OnRamp_MessageValidated {
        return {
            $: 'OnRamp_MessageValidated',
            ...args
        }
    },
    fromSlice(s: c.Slice): OnRamp_MessageValidated {
        loadAndCheckPrefix32(s, 0x2afb11bd, 'OnRamp_MessageValidated');
        return {
            $: 'OnRamp_MessageValidated',
            fee: s.loadCoins(),
            msg: loadCellRef<Router_CCIPSend>(s, Router_CCIPSend.fromSlice),
            context: s.loadBoolean() ? s.loadRef() : null,
        }
    },
    store(self: OnRamp_MessageValidated, b: c.Builder): void {
        b.storeUint(0x2afb11bd, 32);
        b.storeCoins(self.fee);
        storeCellRef<Router_CCIPSend>(self.msg, b, Router_CCIPSend.store);
        storeTolkNullable<c.Cell>(self.context, b,
            (v,b) => b.storeRef(v)
        );
    },
    toCell(self: OnRamp_MessageValidated): c.Cell {
        return makeCellFrom<OnRamp_MessageValidated>(self, OnRamp_MessageValidated.store);
    }
}

/**
 > struct (0xac1dd12e) OnRamp_MessageValidationFailed {
 >     errorCode: int32
 >     msg: Cell<Router_CCIPSend>
 >     context: cell?
 > }
 */
export interface OnRamp_MessageValidationFailed {
    readonly $: 'OnRamp_MessageValidationFailed'
    errorCode: int32
    msg: Router_CCIPSend
    context: c.Cell | null
}

export const OnRamp_MessageValidationFailed = {
    PREFIX: 0xac1dd12e,

    create(args: {
        errorCode: int32
        msg: Router_CCIPSend
        context: c.Cell | null
    }): OnRamp_MessageValidationFailed {
        return {
            $: 'OnRamp_MessageValidationFailed',
            ...args
        }
    },
    fromSlice(s: c.Slice): OnRamp_MessageValidationFailed {
        loadAndCheckPrefix32(s, 0xac1dd12e, 'OnRamp_MessageValidationFailed');
        return {
            $: 'OnRamp_MessageValidationFailed',
            errorCode: s.loadIntBig(32),
            msg: loadCellRef<Router_CCIPSend>(s, Router_CCIPSend.fromSlice),
            context: s.loadBoolean() ? s.loadRef() : null,
        }
    },
    store(self: OnRamp_MessageValidationFailed, b: c.Builder): void {
        b.storeUint(0xac1dd12e, 32);
        b.storeInt(self.errorCode, 32);
        storeCellRef<Router_CCIPSend>(self.msg, b, Router_CCIPSend.store);
        storeTolkNullable<c.Cell>(self.context, b,
            (v,b) => b.storeRef(v)
        );
    },
    toCell(self: OnRamp_MessageValidationFailed): c.Cell {
        return makeCellFrom<OnRamp_MessageValidationFailed>(self, OnRamp_MessageValidationFailed.store);
    }
}

/**
 > struct Metadata {
 >     sender: address
 >     value: coins
 > }
 */
export interface Metadata {
    readonly $: 'Metadata'
    sender: c.Address
    value: coins
}

export const Metadata = {
    create(args: {
        sender: c.Address
        value: coins
    }): Metadata {
        return {
            $: 'Metadata',
            ...args
        }
    },
    fromSlice(s: c.Slice): Metadata {
        return {
            $: 'Metadata',
            sender: s.loadAddress(),
            value: s.loadCoins(),
        }
    },
    store(self: Metadata, b: c.Builder): void {
        b.storeAddress(self.sender);
        b.storeCoins(self.value);
    },
    toCell(self: Metadata): c.Cell {
        return makeCellFrom<Metadata>(self, Metadata.store);
    }
}

/**
 > struct (0x28f4166f) OffRamp_CCIPReceiveConfirm {
 >     queryId: uint64
 >     execId: ReceiveExecutionID
 >     receiver: address
 > }
 */
export interface OffRamp_CCIPReceiveConfirm {
    readonly $: 'OffRamp_CCIPReceiveConfirm'
    queryId: uint64
    execId: ReceiveExecutionID
    receiver: c.Address
}

export const OffRamp_CCIPReceiveConfirm = {
    PREFIX: 0x28f4166f,

    create(args: {
        queryId?: uint64
        execId: ReceiveExecutionID
        receiver: c.Address
    }): OffRamp_CCIPReceiveConfirm {
        return {
            $: 'OffRamp_CCIPReceiveConfirm',
            ...args,
            queryId: args.queryId ?? 0n
        }
    },
    fromSlice(s: c.Slice): OffRamp_CCIPReceiveConfirm {
        loadAndCheckPrefix32(s, 0x28f4166f, 'OffRamp_CCIPReceiveConfirm');
        return {
            $: 'OffRamp_CCIPReceiveConfirm',
            queryId: s.loadUintBig(64),
            execId: ReceiveExecutionID.fromSlice(s),
            receiver: s.loadAddress(),
        }
    },
    store(self: OffRamp_CCIPReceiveConfirm, b: c.Builder): void {
        b.storeUint(0x28f4166f, 32);
        b.storeUint(self.queryId, 64);
        ReceiveExecutionID.store(self.execId, b);
        b.storeAddress(self.receiver);
    },
    toCell(self: OffRamp_CCIPReceiveConfirm): c.Cell {
        return makeCellFrom<OffRamp_CCIPReceiveConfirm>(self, OffRamp_CCIPReceiveConfirm.store);
    }
}

/**
 > struct (0x2dcf2a43) OffRamp_CCIPReceiveBounced {
 >     execId: ReceiveExecutionID
 >     receiver: address
 > }
 */
export interface OffRamp_CCIPReceiveBounced {
    readonly $: 'OffRamp_CCIPReceiveBounced'
    execId: ReceiveExecutionID
    receiver: c.Address
}

export const OffRamp_CCIPReceiveBounced = {
    PREFIX: 0x2dcf2a43,

    create(args: {
        execId: ReceiveExecutionID
        receiver: c.Address
    }): OffRamp_CCIPReceiveBounced {
        return {
            $: 'OffRamp_CCIPReceiveBounced',
            ...args
        }
    },
    fromSlice(s: c.Slice): OffRamp_CCIPReceiveBounced {
        loadAndCheckPrefix32(s, 0x2dcf2a43, 'OffRamp_CCIPReceiveBounced');
        return {
            $: 'OffRamp_CCIPReceiveBounced',
            execId: ReceiveExecutionID.fromSlice(s),
            receiver: s.loadAddress(),
        }
    },
    store(self: OffRamp_CCIPReceiveBounced, b: c.Builder): void {
        b.storeUint(0x2dcf2a43, 32);
        ReceiveExecutionID.store(self.execId, b);
        b.storeAddress(self.receiver);
    },
    toCell(self: OffRamp_CCIPReceiveBounced): c.Cell {
        return makeCellFrom<OffRamp_CCIPReceiveBounced>(self, OffRamp_CCIPReceiveBounced.store);
    }
}

/**
 > struct (0x4ca1bcb3) OffRamp_UpdateCursedSubjects {
 >     cursedSubjects: CursedSubjects
 > }
 */
export interface OffRamp_UpdateCursedSubjects {
    readonly $: 'OffRamp_UpdateCursedSubjects'
    cursedSubjects: CursedSubjects
}

export const OffRamp_UpdateCursedSubjects = {
    PREFIX: 0x4ca1bcb3,

    create(args: {
        cursedSubjects: CursedSubjects
    }): OffRamp_UpdateCursedSubjects {
        return {
            $: 'OffRamp_UpdateCursedSubjects',
            ...args
        }
    },
    fromSlice(s: c.Slice): OffRamp_UpdateCursedSubjects {
        loadAndCheckPrefix32(s, 0x4ca1bcb3, 'OffRamp_UpdateCursedSubjects');
        return {
            $: 'OffRamp_UpdateCursedSubjects',
            cursedSubjects: CursedSubjects.fromSlice(s),
        }
    },
    store(self: OffRamp_UpdateCursedSubjects, b: c.Builder): void {
        b.storeUint(0x4ca1bcb3, 32);
        CursedSubjects.store(self.cursedSubjects, b);
    },
    toCell(self: OffRamp_UpdateCursedSubjects): c.Cell {
        return makeCellFrom<OffRamp_UpdateCursedSubjects>(self, OffRamp_UpdateCursedSubjects.store);
    }
}

/**
 > struct (0x5397c75e) OffRamp_ReturnExcessToExecutor {
 >     queryId: uint64
 >     execId: ReceiveExecutionID
 > }
 */
export interface OffRamp_ReturnExcessToExecutor {
    readonly $: 'OffRamp_ReturnExcessToExecutor'
    queryId: uint64
    execId: ReceiveExecutionID
}

export const OffRamp_ReturnExcessToExecutor = {
    PREFIX: 0x5397c75e,

    create(args: {
        queryId?: uint64
        execId: ReceiveExecutionID
    }): OffRamp_ReturnExcessToExecutor {
        return {
            $: 'OffRamp_ReturnExcessToExecutor',
            ...args,
            queryId: args.queryId ?? 0n
        }
    },
    fromSlice(s: c.Slice): OffRamp_ReturnExcessToExecutor {
        loadAndCheckPrefix32(s, 0x5397c75e, 'OffRamp_ReturnExcessToExecutor');
        return {
            $: 'OffRamp_ReturnExcessToExecutor',
            queryId: s.loadUintBig(64),
            execId: ReceiveExecutionID.fromSlice(s),
        }
    },
    store(self: OffRamp_ReturnExcessToExecutor, b: c.Builder): void {
        b.storeUint(0x5397c75e, 32);
        b.storeUint(self.queryId, 64);
        ReceiveExecutionID.store(self.execId, b);
    },
    toCell(self: OffRamp_ReturnExcessToExecutor): c.Cell {
        return makeCellFrom<OffRamp_ReturnExcessToExecutor>(self, OffRamp_ReturnExcessToExecutor.store);
    }
}

/**
 > struct CursePolicy {
 >     admin: Ownable2Step
 >     rbac: Cell<AccessControl_Data>
 >     cursedSubjects: CursedSubjects
 > }
 */
export interface CursePolicy {
    readonly $: 'CursePolicy'
    admin: Ownable2Step
    rbac: AccessControl_Data
    cursedSubjects: CursedSubjects
}

export const CursePolicy = {
    create(args: {
        admin: Ownable2Step
        rbac: AccessControl_Data
        cursedSubjects: CursedSubjects
    }): CursePolicy {
        return {
            $: 'CursePolicy',
            ...args
        }
    },
    fromSlice(s: c.Slice): CursePolicy {
        return {
            $: 'CursePolicy',
            admin: Ownable2Step.fromSlice(s),
            rbac: loadCellRef<AccessControl_Data>(s, AccessControl_Data.fromSlice),
            cursedSubjects: CursedSubjects.fromSlice(s),
        }
    },
    store(self: CursePolicy, b: c.Builder): void {
        Ownable2Step.store(self.admin, b);
        storeCellRef<AccessControl_Data>(self.rbac, b, AccessControl_Data.store);
        CursedSubjects.store(self.cursedSubjects, b);
    },
    toCell(self: CursePolicy): c.Cell {
        return makeCellFrom<CursePolicy>(self, CursePolicy.store);
    }
}

/**
 > struct CursedSubjects {
 >     data: map<uint128, ()>
 > }
 */
export interface CursedSubjects {
    readonly $: 'CursedSubjects'
    data: Set<uint128> /* = [] as map<uint128, ()> */
}

export const CursedSubjects = {
    create(args: {
        data: Set<uint128> /* = [] as map<uint128, ()> */
    }): CursedSubjects {
        return {
            $: 'CursedSubjects',
            ...args
        }
    },
    fromSlice(s: c.Slice): CursedSubjects {
        return {
            $: 'CursedSubjects',
            data: dictToSet(c.Dictionary.load<uint128, []>(c.Dictionary.Keys.BigUint(128), createDictionaryValue<[]>(
                            (s) => [],
                            (v,b) => { {} }
                        ), s)),
        }
    },
    store(self: CursedSubjects, b: c.Builder): void {
        b.storeDict<uint128, []>(setToDict(self.data, c.Dictionary.Keys.BigUint(128), createDictionaryValue<[]>(
                        (s) => [],
                        (v,b) => { {} }
                    )), c.Dictionary.Keys.BigUint(128), createDictionaryValue<[]>(
            (s) => [],
            (v,b) => { {} }
        ));
    },
    toCell(self: CursedSubjects): c.Cell {
        return makeCellFrom<CursedSubjects>(self, CursedSubjects.store);
    }
}

/**
 > struct Cursed {
 >     subject: uint128
 > }
 */
export interface Cursed {
    readonly $: 'Cursed'
    subject: uint128
}

export const Cursed = {
    create(args: {
        subject: uint128
    }): Cursed {
        return {
            $: 'Cursed',
            ...args
        }
    },
    fromSlice(s: c.Slice): Cursed {
        return {
            $: 'Cursed',
            subject: s.loadUintBig(128),
        }
    },
    store(self: Cursed, b: c.Builder): void {
        b.storeUint(self.subject, 128);
    },
    toCell(self: Cursed): c.Cell {
        return makeCellFrom<Cursed>(self, Cursed.store);
    }
}

/**
 > struct Uncursed {
 >     subject: uint128
 > }
 */
export interface Uncursed {
    readonly $: 'Uncursed'
    subject: uint128
}

export const Uncursed = {
    create(args: {
        subject: uint128
    }): Uncursed {
        return {
            $: 'Uncursed',
            ...args
        }
    },
    fromSlice(s: c.Slice): Uncursed {
        return {
            $: 'Uncursed',
            subject: s.loadUintBig(128),
        }
    },
    store(self: Uncursed, b: c.Builder): void {
        b.storeUint(self.subject, 128);
    },
    toCell(self: Uncursed): c.Cell {
        return makeCellFrom<Uncursed>(self, Uncursed.store);
    }
}

/**
 > enum RMNRemote_Topic { 2 variants }
 */
export type RMNRemote_Topic = bigint

export const RMNRemote_Topic = {
    Cursed: 3437769315n,
    Uncursed: 3656090501n,

    fromSlice(s: c.Slice): RMNRemote_Topic {
        return s.loadUintBig(32);
    },
    store(self: RMNRemote_Topic, b: c.Builder): void {
        b.storeUint(self, 32);
    },
    toCell(self: RMNRemote_Topic): c.Cell {
        return makeCellFrom<RMNRemote_Topic>(self, RMNRemote_Topic.store);
    }
}

/**
 > struct (0xfa7da444) TokenPool_LockOrBurn {
 >     queryId: uint64
 >     request: Cell<TokenPool_LockOrBurnInV1>
 >     requestedFinalityConfig: uint32
 >     tokenArgs: cell?
 >     replyTo: address
 >     finalizationValue: coins
 >     onRampNamespaces: map<uint32, ()>
 >     extra: Cell<TokenPool_LockOrBurnExtra>?
 > }
 */
export interface TokenPool_LockOrBurn {
    readonly $: 'TokenPool_LockOrBurn'
    queryId: uint64
    request: TokenPool_LockOrBurnInV1
    requestedFinalityConfig: uint32
    tokenArgs: c.Cell | null
    replyTo: c.Address
    finalizationValue: coins
    onRampNamespaces: Set<uint32> /* = [] as map<uint32, ()> */
    extra: TokenPool_LockOrBurnExtra | null /* = null */
}

export const TokenPool_LockOrBurn = {
    PREFIX: 0xfa7da444,

    create(args: {
        queryId?: uint64
        request: TokenPool_LockOrBurnInV1
        requestedFinalityConfig: uint32
        tokenArgs: c.Cell | null
        replyTo: c.Address
        finalizationValue: coins
        onRampNamespaces: Set<uint32> /* = [] as map<uint32, ()> */
        extra?: TokenPool_LockOrBurnExtra | null /* = null */
    }): TokenPool_LockOrBurn {
        return {
            $: 'TokenPool_LockOrBurn',
            extra: null,
            ...args,
            queryId: args.queryId ?? 0n
        }
    },
    fromSlice(s: c.Slice): TokenPool_LockOrBurn {
        loadAndCheckPrefix32(s, 0xfa7da444, 'TokenPool_LockOrBurn');
        return {
            $: 'TokenPool_LockOrBurn',
            queryId: s.loadUintBig(64),
            request: loadCellRef<TokenPool_LockOrBurnInV1>(s, TokenPool_LockOrBurnInV1.fromSlice),
            requestedFinalityConfig: s.loadUintBig(32),
            tokenArgs: s.loadBoolean() ? s.loadRef() : null,
            replyTo: s.loadAddress(),
            finalizationValue: s.loadCoins(),
            onRampNamespaces: dictToSet(c.Dictionary.load<uint32, []>(c.Dictionary.Keys.BigUint(32), createDictionaryValue<[]>(
                            (s) => [],
                            (v,b) => { {} }
                        ), s)),
            extra: s.loadBoolean() ? loadCellRef<TokenPool_LockOrBurnExtra>(s, TokenPool_LockOrBurnExtra.fromSlice) : null,
        }
    },
    store(self: TokenPool_LockOrBurn, b: c.Builder): void {
        b.storeUint(0xfa7da444, 32);
        b.storeUint(self.queryId, 64);
        storeCellRef<TokenPool_LockOrBurnInV1>(self.request, b, TokenPool_LockOrBurnInV1.store);
        b.storeUint(self.requestedFinalityConfig, 32);
        storeTolkNullable<c.Cell>(self.tokenArgs, b,
            (v,b) => b.storeRef(v)
        );
        b.storeAddress(self.replyTo);
        b.storeCoins(self.finalizationValue);
        b.storeDict<uint32, []>(setToDict(self.onRampNamespaces, c.Dictionary.Keys.BigUint(32), createDictionaryValue<[]>(
                        (s) => [],
                        (v,b) => { {} }
                    )), c.Dictionary.Keys.BigUint(32), createDictionaryValue<[]>(
            (s) => [],
            (v,b) => { {} }
        ));
        storeTolkNullable<TokenPool_LockOrBurnExtra>(self.extra, b,
            (v,b) => storeCellRef<TokenPool_LockOrBurnExtra>(v, b, TokenPool_LockOrBurnExtra.store)
        );
    },
    toCell(self: TokenPool_LockOrBurn): c.Cell {
        return makeCellFrom<TokenPool_LockOrBurn>(self, TokenPool_LockOrBurn.store);
    }
}

/**
 > struct TokenPool_LockOrBurnExtra {
 >     sendExcessesTo: address?
 >     returnTo: address?
 > }
 */
export interface TokenPool_LockOrBurnExtra {
    readonly $: 'TokenPool_LockOrBurnExtra'
    sendExcessesTo: c.Address | null /* = null */
    returnTo: c.Address | null /* = null */
}

export const TokenPool_LockOrBurnExtra = {
    create(args: {
        sendExcessesTo?: c.Address | null /* = null */
        returnTo?: c.Address | null /* = null */
    }): TokenPool_LockOrBurnExtra {
        return {
            $: 'TokenPool_LockOrBurnExtra',
            sendExcessesTo: null,
            returnTo: null,
            ...args
        }
    },
    fromSlice(s: c.Slice): TokenPool_LockOrBurnExtra {
        return {
            $: 'TokenPool_LockOrBurnExtra',
            sendExcessesTo: s.loadMaybeAddress(),
            returnTo: s.loadMaybeAddress(),
        }
    },
    store(self: TokenPool_LockOrBurnExtra, b: c.Builder): void {
        b.storeAddress(self.sendExcessesTo);
        b.storeAddress(self.returnTo);
    },
    toCell(self: TokenPool_LockOrBurnExtra): c.Cell {
        return makeCellFrom<TokenPool_LockOrBurnExtra>(self, TokenPool_LockOrBurnExtra.store);
    }
}

/**
 > struct TokenPool_LockOrBurnForwardPayload {
 >     initiator: address
 >     requestMsg: Cell<TokenPool_LockOrBurn>
 >     prepared: Cell<TokenPool_LockOrBurnPrepared>
 > }
 */
export interface TokenPool_LockOrBurnForwardPayload {
    readonly $: 'TokenPool_LockOrBurnForwardPayload'
    initiator: c.Address
    requestMsg: TokenPool_LockOrBurn
    prepared: TokenPool_LockOrBurnPrepared
}

export const TokenPool_LockOrBurnForwardPayload = {
    create(args: {
        initiator: c.Address
        requestMsg: TokenPool_LockOrBurn
        prepared: TokenPool_LockOrBurnPrepared
    }): TokenPool_LockOrBurnForwardPayload {
        return {
            $: 'TokenPool_LockOrBurnForwardPayload',
            ...args
        }
    },
    fromSlice(s: c.Slice): TokenPool_LockOrBurnForwardPayload {
        return {
            $: 'TokenPool_LockOrBurnForwardPayload',
            initiator: s.loadAddress(),
            requestMsg: loadCellRef<TokenPool_LockOrBurn>(s, TokenPool_LockOrBurn.fromSlice),
            prepared: loadCellRef<TokenPool_LockOrBurnPrepared>(s, TokenPool_LockOrBurnPrepared.fromSlice),
        }
    },
    store(self: TokenPool_LockOrBurnForwardPayload, b: c.Builder): void {
        b.storeAddress(self.initiator);
        storeCellRef<TokenPool_LockOrBurn>(self.requestMsg, b, TokenPool_LockOrBurn.store);
        storeCellRef<TokenPool_LockOrBurnPrepared>(self.prepared, b, TokenPool_LockOrBurnPrepared.store);
    },
    toCell(self: TokenPool_LockOrBurnForwardPayload): c.Cell {
        return makeCellFrom<TokenPool_LockOrBurnForwardPayload>(self, TokenPool_LockOrBurnForwardPayload.store);
    }
}

/**
 > struct (0x351f77e3) TokenPool_ReleaseOrMint {
 >     queryId: uint64
 >     request: Cell<TokenPool_ReleaseOrMintInV1>
 >     requestedFinalityConfig: uint32
 >     replyTo: address
 >     delivery: Cell<TokenPool_ReleaseOrMintDelivery>
 >     sendExcessesTo: address?
 > }
 */
export interface TokenPool_ReleaseOrMint {
    readonly $: 'TokenPool_ReleaseOrMint'
    queryId: uint64
    request: TokenPool_ReleaseOrMintInV1
    requestedFinalityConfig: uint32
    replyTo: c.Address
    delivery: TokenPool_ReleaseOrMintDelivery
    sendExcessesTo: c.Address | null /* = null */
}

export const TokenPool_ReleaseOrMint = {
    PREFIX: 0x351f77e3,

    create(args: {
        queryId?: uint64
        request: TokenPool_ReleaseOrMintInV1
        requestedFinalityConfig: uint32
        replyTo: c.Address
        delivery: TokenPool_ReleaseOrMintDelivery
        sendExcessesTo?: c.Address | null /* = null */
    }): TokenPool_ReleaseOrMint {
        return {
            $: 'TokenPool_ReleaseOrMint',
            sendExcessesTo: null,
            ...args,
            queryId: args.queryId ?? 0n
        }
    },
    fromSlice(s: c.Slice): TokenPool_ReleaseOrMint {
        loadAndCheckPrefix32(s, 0x351f77e3, 'TokenPool_ReleaseOrMint');
        return {
            $: 'TokenPool_ReleaseOrMint',
            queryId: s.loadUintBig(64),
            request: loadCellRef<TokenPool_ReleaseOrMintInV1>(s, TokenPool_ReleaseOrMintInV1.fromSlice),
            requestedFinalityConfig: s.loadUintBig(32),
            replyTo: s.loadAddress(),
            delivery: loadCellRef<TokenPool_ReleaseOrMintDelivery>(s, TokenPool_ReleaseOrMintDelivery.fromSlice),
            sendExcessesTo: s.loadMaybeAddress(),
        }
    },
    store(self: TokenPool_ReleaseOrMint, b: c.Builder): void {
        b.storeUint(0x351f77e3, 32);
        b.storeUint(self.queryId, 64);
        storeCellRef<TokenPool_ReleaseOrMintInV1>(self.request, b, TokenPool_ReleaseOrMintInV1.store);
        b.storeUint(self.requestedFinalityConfig, 32);
        b.storeAddress(self.replyTo);
        storeCellRef<TokenPool_ReleaseOrMintDelivery>(self.delivery, b, TokenPool_ReleaseOrMintDelivery.store);
        b.storeAddress(self.sendExcessesTo);
    },
    toCell(self: TokenPool_ReleaseOrMint): c.Cell {
        return makeCellFrom<TokenPool_ReleaseOrMint>(self, TokenPool_ReleaseOrMint.store);
    }
}

/**
 > struct TokenPool_ReleaseOrMintDelivery {
 >     recipient: address
 >     forwardTonAmount: coins
 >     forwardPayload: cell?
 > }
 */
export interface TokenPool_ReleaseOrMintDelivery {
    readonly $: 'TokenPool_ReleaseOrMintDelivery'
    recipient: c.Address
    forwardTonAmount: coins
    forwardPayload: c.Cell | null
}

export const TokenPool_ReleaseOrMintDelivery = {
    create(args: {
        recipient: c.Address
        forwardTonAmount: coins
        forwardPayload: c.Cell | null
    }): TokenPool_ReleaseOrMintDelivery {
        return {
            $: 'TokenPool_ReleaseOrMintDelivery',
            ...args
        }
    },
    fromSlice(s: c.Slice): TokenPool_ReleaseOrMintDelivery {
        return {
            $: 'TokenPool_ReleaseOrMintDelivery',
            recipient: s.loadAddress(),
            forwardTonAmount: s.loadCoins(),
            forwardPayload: s.loadBoolean() ? s.loadRef() : null,
        }
    },
    store(self: TokenPool_ReleaseOrMintDelivery, b: c.Builder): void {
        b.storeAddress(self.recipient);
        b.storeCoins(self.forwardTonAmount);
        storeTolkNullable<c.Cell>(self.forwardPayload, b,
            (v,b) => b.storeRef(v)
        );
    },
    toCell(self: TokenPool_ReleaseOrMintDelivery): c.Cell {
        return makeCellFrom<TokenPool_ReleaseOrMintDelivery>(self, TokenPool_ReleaseOrMintDelivery.store);
    }
}

/**
 > struct (0x81d45b24) TokenPool_ReleaseOrMintDelivered {
 >     queryId: uint64
 >     replyTo: address
 >     transfer: Cell<TokenPool_DeliveredTransfer>
 > }
 */
export interface TokenPool_ReleaseOrMintDelivered {
    readonly $: 'TokenPool_ReleaseOrMintDelivered'
    queryId: uint64
    replyTo: c.Address
    transfer: TokenPool_DeliveredTransfer
}

export const TokenPool_ReleaseOrMintDelivered = {
    PREFIX: 0x81d45b24,

    create(args: {
        queryId?: uint64
        replyTo: c.Address
        transfer: TokenPool_DeliveredTransfer
    }): TokenPool_ReleaseOrMintDelivered {
        return {
            $: 'TokenPool_ReleaseOrMintDelivered',
            ...args,
            queryId: args.queryId ?? 0n
        }
    },
    fromSlice(s: c.Slice): TokenPool_ReleaseOrMintDelivered {
        loadAndCheckPrefix32(s, 0x81d45b24, 'TokenPool_ReleaseOrMintDelivered');
        return {
            $: 'TokenPool_ReleaseOrMintDelivered',
            queryId: s.loadUintBig(64),
            replyTo: s.loadAddress(),
            transfer: loadCellRef<TokenPool_DeliveredTransfer>(s, TokenPool_DeliveredTransfer.fromSlice),
        }
    },
    store(self: TokenPool_ReleaseOrMintDelivered, b: c.Builder): void {
        b.storeUint(0x81d45b24, 32);
        b.storeUint(self.queryId, 64);
        b.storeAddress(self.replyTo);
        storeCellRef<TokenPool_DeliveredTransfer>(self.transfer, b, TokenPool_DeliveredTransfer.store);
    },
    toCell(self: TokenPool_ReleaseOrMintDelivered): c.Cell {
        return makeCellFrom<TokenPool_ReleaseOrMintDelivered>(self, TokenPool_ReleaseOrMintDelivered.store);
    }
}

/**
 > struct TokenPool_DeliveredTransfer {
 >     remoteChainSelector: uint64
 >     localToken: address
 >     receiver: address
 >     amount: coins
 > }
 */
export interface TokenPool_DeliveredTransfer {
    readonly $: 'TokenPool_DeliveredTransfer'
    remoteChainSelector: uint64
    localToken: c.Address
    receiver: c.Address
    amount: coins
}

export const TokenPool_DeliveredTransfer = {
    create(args: {
        remoteChainSelector: uint64
        localToken: c.Address
        receiver: c.Address
        amount: coins
    }): TokenPool_DeliveredTransfer {
        return {
            $: 'TokenPool_DeliveredTransfer',
            ...args
        }
    },
    fromSlice(s: c.Slice): TokenPool_DeliveredTransfer {
        return {
            $: 'TokenPool_DeliveredTransfer',
            remoteChainSelector: s.loadUintBig(64),
            localToken: s.loadAddress(),
            receiver: s.loadAddress(),
            amount: s.loadCoins(),
        }
    },
    store(self: TokenPool_DeliveredTransfer, b: c.Builder): void {
        b.storeUint(self.remoteChainSelector, 64);
        b.storeAddress(self.localToken);
        b.storeAddress(self.receiver);
        b.storeCoins(self.amount);
    },
    toCell(self: TokenPool_DeliveredTransfer): c.Cell {
        return makeCellFrom<TokenPool_DeliveredTransfer>(self, TokenPool_DeliveredTransfer.store);
    }
}

/**
 > struct (0x9643c08d) TokenPool_LockOrBurnWithdrawFailed {
 >     queryId: uint64
 >     forwardPayload: Cell<TokenPool_LockOrBurnForwardPayload>
 >     errorCode: int32
 > }
 */
export interface TokenPool_LockOrBurnWithdrawFailed {
    readonly $: 'TokenPool_LockOrBurnWithdrawFailed'
    queryId: uint64
    forwardPayload: TokenPool_LockOrBurnForwardPayload
    errorCode: int32
}

export const TokenPool_LockOrBurnWithdrawFailed = {
    PREFIX: 0x9643c08d,

    create(args: {
        queryId?: uint64
        forwardPayload: TokenPool_LockOrBurnForwardPayload
        errorCode: int32
    }): TokenPool_LockOrBurnWithdrawFailed {
        return {
            $: 'TokenPool_LockOrBurnWithdrawFailed',
            ...args,
            queryId: args.queryId ?? 0n
        }
    },
    fromSlice(s: c.Slice): TokenPool_LockOrBurnWithdrawFailed {
        loadAndCheckPrefix32(s, 0x9643c08d, 'TokenPool_LockOrBurnWithdrawFailed');
        return {
            $: 'TokenPool_LockOrBurnWithdrawFailed',
            queryId: s.loadUintBig(64),
            forwardPayload: loadCellRef<TokenPool_LockOrBurnForwardPayload>(s, TokenPool_LockOrBurnForwardPayload.fromSlice),
            errorCode: s.loadIntBig(32),
        }
    },
    store(self: TokenPool_LockOrBurnWithdrawFailed, b: c.Builder): void {
        b.storeUint(0x9643c08d, 32);
        b.storeUint(self.queryId, 64);
        storeCellRef<TokenPool_LockOrBurnForwardPayload>(self.forwardPayload, b, TokenPool_LockOrBurnForwardPayload.store);
        b.storeInt(self.errorCode, 32);
    },
    toCell(self: TokenPool_LockOrBurnWithdrawFailed): c.Cell {
        return makeCellFrom<TokenPool_LockOrBurnWithdrawFailed>(self, TokenPool_LockOrBurnWithdrawFailed.store);
    }
}

/**
 > struct TokenPool_LockOrBurnPrepared {
 >     feeAmount: coins
 >     destTokenAmount: coins
 >     out: TokenPool_LockOrBurnOutV1
 >     fastFinalityConsumed: bool
 > }
 */
export interface TokenPool_LockOrBurnPrepared {
    readonly $: 'TokenPool_LockOrBurnPrepared'
    feeAmount: coins
    destTokenAmount: coins
    out: TokenPool_LockOrBurnOutV1
    fastFinalityConsumed: boolean /* = false */
}

export const TokenPool_LockOrBurnPrepared = {
    create(args: {
        feeAmount: coins
        destTokenAmount: coins
        out: TokenPool_LockOrBurnOutV1
        fastFinalityConsumed?: boolean /* = false */
    }): TokenPool_LockOrBurnPrepared {
        return {
            $: 'TokenPool_LockOrBurnPrepared',
            fastFinalityConsumed: false,
            ...args
        }
    },
    fromSlice(s: c.Slice): TokenPool_LockOrBurnPrepared {
        return {
            $: 'TokenPool_LockOrBurnPrepared',
            feeAmount: s.loadCoins(),
            destTokenAmount: s.loadCoins(),
            out: TokenPool_LockOrBurnOutV1.fromSlice(s),
            fastFinalityConsumed: s.loadBoolean(),
        }
    },
    store(self: TokenPool_LockOrBurnPrepared, b: c.Builder): void {
        b.storeCoins(self.feeAmount);
        b.storeCoins(self.destTokenAmount);
        TokenPool_LockOrBurnOutV1.store(self.out, b);
        b.storeBit(self.fastFinalityConsumed);
    },
    toCell(self: TokenPool_LockOrBurnPrepared): c.Cell {
        return makeCellFrom<TokenPool_LockOrBurnPrepared>(self, TokenPool_LockOrBurnPrepared.store);
    }
}

/**
 > struct TokenPool_Transfer<S, R, C> {
 >     details: Cell<TokenPool_TransferDetails<S, R, C>>
 > }
 */
export interface TokenPool_Transfer<S, R, C> {
    readonly $: 'TokenPool_Transfer'
    details: TokenPool_TransferDetails<S, R, C>
}

export const TokenPool_Transfer = {
    create<S, R, C>(args: {
        details: TokenPool_TransferDetails<S, R, C>
    }): TokenPool_Transfer<S, R, C> {
        return {
            $: 'TokenPool_Transfer',
            ...args
        }
    },
}

/**
 > struct TokenPool_TransferDetails<S, R, C> {
 >     receiver: R
 >     remoteChainSelector: uint64
 >     originalSender: S
 >     amount: C
 >     localToken: address
 > }
 */
export interface TokenPool_TransferDetails<S, R, C> {
    readonly $: 'TokenPool_TransferDetails'
    receiver: R
    remoteChainSelector: uint64
    originalSender: S
    amount: C
    localToken: c.Address
}

export const TokenPool_TransferDetails = {
    create<S, R, C>(args: {
        receiver: R
        remoteChainSelector: uint64
        originalSender: S
        amount: C
        localToken: c.Address
    }): TokenPool_TransferDetails<S, R, C> {
        return {
            $: 'TokenPool_TransferDetails',
            ...args
        }
    },
}

/**
 > type TokenPool_LockOrBurnTransfer = TokenPool_Transfer<address, Cell<CrossChainAddress>, coins>
 */
export type TokenPool_LockOrBurnTransfer = TokenPool_Transfer<c.Address, CrossChainAddress, coins>

export const TokenPool_LockOrBurnTransfer = {
    fromSlice(s: c.Slice): TokenPool_LockOrBurnTransfer {
        return (() => {
            return {
                $: 'TokenPool_Transfer',
                details: loadCellRef<TokenPool_TransferDetails<c.Address, CrossChainAddress, coins>>(s,
                    (s) => (() => {
                        return {
                            $: 'TokenPool_TransferDetails',
                            receiver: loadCellRef<CrossChainAddress>(s, CrossChainAddress.fromSlice),
                            remoteChainSelector: s.loadUintBig(64),
                            originalSender: s.loadAddress(),
                            amount: s.loadCoins(),
                            localToken: s.loadAddress(),
                        }
                    })()
                ),
            }
        })();
    },
    store(self: TokenPool_LockOrBurnTransfer, b: c.Builder): void {
        storeCellRef<TokenPool_TransferDetails<c.Address, CrossChainAddress, coins>>(self.details, b,
            (v,b) => { storeCellRef<CrossChainAddress>(v.receiver, b, CrossChainAddress.store);
            b.storeUint(v.remoteChainSelector, 64);
            b.storeAddress(v.originalSender);
            b.storeCoins(v.amount);
            b.storeAddress(v.localToken); }
        );
    },
    toCell(self: TokenPool_LockOrBurnTransfer): c.Cell {
        return makeCellFrom<TokenPool_LockOrBurnTransfer>(self, TokenPool_LockOrBurnTransfer.store);
    }
}

/**
 > type TokenPool_ReleaseOrMintTransfer = TokenPool_Transfer<Cell<CrossChainAddress>, address, uint256>
 */
export type TokenPool_ReleaseOrMintTransfer = TokenPool_Transfer<CrossChainAddress, c.Address, uint256>

export const TokenPool_ReleaseOrMintTransfer = {
    fromSlice(s: c.Slice): TokenPool_ReleaseOrMintTransfer {
        return (() => {
            return {
                $: 'TokenPool_Transfer',
                details: loadCellRef<TokenPool_TransferDetails<CrossChainAddress, c.Address, uint256>>(s,
                    (s) => (() => {
                        return {
                            $: 'TokenPool_TransferDetails',
                            receiver: s.loadAddress(),
                            remoteChainSelector: s.loadUintBig(64),
                            originalSender: loadCellRef<CrossChainAddress>(s, CrossChainAddress.fromSlice),
                            amount: s.loadUintBig(256),
                            localToken: s.loadAddress(),
                        }
                    })()
                ),
            }
        })();
    },
    store(self: TokenPool_ReleaseOrMintTransfer, b: c.Builder): void {
        storeCellRef<TokenPool_TransferDetails<CrossChainAddress, c.Address, uint256>>(self.details, b,
            (v,b) => { b.storeAddress(v.receiver);
            b.storeUint(v.remoteChainSelector, 64);
            storeCellRef<CrossChainAddress>(v.originalSender, b, CrossChainAddress.store);
            b.storeUint(v.amount, 256);
            b.storeAddress(v.localToken); }
        );
    },
    toCell(self: TokenPool_ReleaseOrMintTransfer): c.Cell {
        return makeCellFrom<TokenPool_ReleaseOrMintTransfer>(self, TokenPool_ReleaseOrMintTransfer.store);
    }
}

/**
 > struct TokenPool_LockOrBurnInV1 {
 >     transfer: TokenPool_LockOrBurnTransfer
 > }
 */
export interface TokenPool_LockOrBurnInV1 {
    readonly $: 'TokenPool_LockOrBurnInV1'
    transfer: TokenPool_LockOrBurnTransfer
}

export const TokenPool_LockOrBurnInV1 = {
    create(args: {
        transfer: TokenPool_LockOrBurnTransfer
    }): TokenPool_LockOrBurnInV1 {
        return {
            $: 'TokenPool_LockOrBurnInV1',
            ...args
        }
    },
    fromSlice(s: c.Slice): TokenPool_LockOrBurnInV1 {
        return {
            $: 'TokenPool_LockOrBurnInV1',
            transfer: TokenPool_LockOrBurnTransfer.fromSlice(s),
        }
    },
    store(self: TokenPool_LockOrBurnInV1, b: c.Builder): void {
        TokenPool_LockOrBurnTransfer.store(self.transfer, b);
    },
    toCell(self: TokenPool_LockOrBurnInV1): c.Cell {
        return makeCellFrom<TokenPool_LockOrBurnInV1>(self, TokenPool_LockOrBurnInV1.store);
    }
}

/**
 > struct TokenPool_LockOrBurnOutV1 {
 >     destTokenAddress: Cell<CrossChainAddress>
 >     destPoolData: cell
 > }
 */
export interface TokenPool_LockOrBurnOutV1 {
    readonly $: 'TokenPool_LockOrBurnOutV1'
    destTokenAddress: CrossChainAddress
    destPoolData: c.Cell
}

export const TokenPool_LockOrBurnOutV1 = {
    create(args: {
        destTokenAddress: CrossChainAddress
        destPoolData: c.Cell
    }): TokenPool_LockOrBurnOutV1 {
        return {
            $: 'TokenPool_LockOrBurnOutV1',
            ...args
        }
    },
    fromSlice(s: c.Slice): TokenPool_LockOrBurnOutV1 {
        return {
            $: 'TokenPool_LockOrBurnOutV1',
            destTokenAddress: loadCellRef<CrossChainAddress>(s, CrossChainAddress.fromSlice),
            destPoolData: s.loadRef(),
        }
    },
    store(self: TokenPool_LockOrBurnOutV1, b: c.Builder): void {
        storeCellRef<CrossChainAddress>(self.destTokenAddress, b, CrossChainAddress.store);
        b.storeRef(self.destPoolData);
    },
    toCell(self: TokenPool_LockOrBurnOutV1): c.Cell {
        return makeCellFrom<TokenPool_LockOrBurnOutV1>(self, TokenPool_LockOrBurnOutV1.store);
    }
}

/**
 > struct TokenPool_ReleaseOrMintInV1 {
 >     transfer: TokenPool_ReleaseOrMintTransfer
 >     sourcePoolAddress: Cell<CrossChainAddress>
 >     sourcePoolData: cell?
 >     offchainTokenData: cell?
 > }
 */
export interface TokenPool_ReleaseOrMintInV1 {
    readonly $: 'TokenPool_ReleaseOrMintInV1'
    transfer: TokenPool_ReleaseOrMintTransfer
    sourcePoolAddress: CrossChainAddress
    sourcePoolData: c.Cell | null
    offchainTokenData: c.Cell | null
}

export const TokenPool_ReleaseOrMintInV1 = {
    create(args: {
        transfer: TokenPool_ReleaseOrMintTransfer
        sourcePoolAddress: CrossChainAddress
        sourcePoolData: c.Cell | null
        offchainTokenData: c.Cell | null
    }): TokenPool_ReleaseOrMintInV1 {
        return {
            $: 'TokenPool_ReleaseOrMintInV1',
            ...args
        }
    },
    fromSlice(s: c.Slice): TokenPool_ReleaseOrMintInV1 {
        return {
            $: 'TokenPool_ReleaseOrMintInV1',
            transfer: TokenPool_ReleaseOrMintTransfer.fromSlice(s),
            sourcePoolAddress: loadCellRef<CrossChainAddress>(s, CrossChainAddress.fromSlice),
            sourcePoolData: s.loadBoolean() ? s.loadRef() : null,
            offchainTokenData: s.loadBoolean() ? s.loadRef() : null,
        }
    },
    store(self: TokenPool_ReleaseOrMintInV1, b: c.Builder): void {
        TokenPool_ReleaseOrMintTransfer.store(self.transfer, b);
        storeCellRef<CrossChainAddress>(self.sourcePoolAddress, b, CrossChainAddress.store);
        storeTolkNullable<c.Cell>(self.sourcePoolData, b,
            (v,b) => b.storeRef(v)
        );
        storeTolkNullable<c.Cell>(self.offchainTokenData, b,
            (v,b) => b.storeRef(v)
        );
    },
    toCell(self: TokenPool_ReleaseOrMintInV1): c.Cell {
        return makeCellFrom<TokenPool_ReleaseOrMintInV1>(self, TokenPool_ReleaseOrMintInV1.store);
    }
}

/**
 > struct OnRamps {
 >     destChainSelectors: SnakedCell<uint64>
 >     onRamp: address?
 > }
 */
export interface OnRamps {
    readonly $: 'OnRamps'
    destChainSelectors: SnakedCell<uint64>
    onRamp: c.Address | null
}

export const OnRamps = {
    create(args: {
        destChainSelectors: SnakedCell<uint64>
        onRamp: c.Address | null
    }): OnRamps {
        return {
            $: 'OnRamps',
            ...args
        }
    },
    fromSlice(s: c.Slice): OnRamps {
        return {
            $: 'OnRamps',
            destChainSelectors: loadSnakedCellOf(s, (s) => s.loadUintBig(64)),
            onRamp: s.loadMaybeAddress(),
        }
    },
    store(self: OnRamps, b: c.Builder): void {
        storeSnakedCellOf(self.destChainSelectors, b, (v, b) => b.storeUint(v, 64));
        b.storeAddress(self.onRamp);
    },
    toCell(self: OnRamps): c.Cell {
        return makeCellFrom<OnRamps>(self, OnRamps.store);
    }
}

/**
 > struct OffRamps {
 >     sourceChainSelectors: SnakedCell<uint64>
 >     offRamp: address
 > }
 */
export interface OffRamps {
    readonly $: 'OffRamps'
    sourceChainSelectors: SnakedCell<uint64>
    offRamp: c.Address
}

export const OffRamps = {
    create(args: {
        sourceChainSelectors: SnakedCell<uint64>
        offRamp: c.Address
    }): OffRamps {
        return {
            $: 'OffRamps',
            ...args
        }
    },
    fromSlice(s: c.Slice): OffRamps {
        return {
            $: 'OffRamps',
            sourceChainSelectors: loadSnakedCellOf(s, (s) => s.loadUintBig(64)),
            offRamp: s.loadAddress(),
        }
    },
    store(self: OffRamps, b: c.Builder): void {
        storeSnakedCellOf(self.sourceChainSelectors, b, (v, b) => b.storeUint(v, 64));
        b.storeAddress(self.offRamp);
    },
    toCell(self: OffRamps): c.Cell {
        return makeCellFrom<OffRamps>(self, OffRamps.store);
    }
}

/**
 > struct Router_DepositAccountID {
 >     user: address
 >     token: address
 > }
 */
export interface Router_DepositAccountID {
    readonly $: 'Router_DepositAccountID'
    user: c.Address
    token: c.Address
}

export const Router_DepositAccountID = {
    create(args: {
        user: c.Address
        token: c.Address
    }): Router_DepositAccountID {
        return {
            $: 'Router_DepositAccountID',
            ...args
        }
    },
    fromSlice(s: c.Slice): Router_DepositAccountID {
        return {
            $: 'Router_DepositAccountID',
            user: s.loadAddress(),
            token: s.loadAddress(),
        }
    },
    store(self: Router_DepositAccountID, b: c.Builder): void {
        b.storeAddress(self.user);
        b.storeAddress(self.token);
    },
    toCell(self: Router_DepositAccountID): c.Cell {
        return makeCellFrom<Router_DepositAccountID>(self, Router_DepositAccountID.store);
    }
}

/**
 > struct Router_FeeTokens {
 >     native: address
 > }
 */
export interface Router_FeeTokens {
    readonly $: 'Router_FeeTokens'
    native: c.Address /* = address('0:0000000000000000000000000000000000000000000000000000000000000001') */
}

export const Router_FeeTokens = {
    create(args: {
        native?: c.Address /* = address('0:0000000000000000000000000000000000000000000000000000000000000001') */
    }): Router_FeeTokens {
        return {
            $: 'Router_FeeTokens',
            native: c.Address.parse('0:0000000000000000000000000000000000000000000000000000000000000001'),
            ...args
        }
    },
    fromSlice(s: c.Slice): Router_FeeTokens {
        return {
            $: 'Router_FeeTokens',
            native: s.loadAddress(),
        }
    },
    store(self: Router_FeeTokens, b: c.Builder): void {
        b.storeAddress(self.native);
    },
    toCell(self: Router_FeeTokens): c.Cell {
        return makeCellFrom<Router_FeeTokens>(self, Router_FeeTokens.store);
    }
}

/**
 > struct (0x7db6745d) Router_ApplyRampUpdates {
 >     queryId: uint64
 >     onRampUpdates: OnRamps?
 >     offRampAdds: OffRamps?
 >     offRampRemoves: OffRamps?
 > }
 */
export interface Router_ApplyRampUpdates {
    readonly $: 'Router_ApplyRampUpdates'
    queryId: uint64
    onRampUpdates: OnRamps | null /* = null */
    offRampAdds: OffRamps | null /* = null */
    offRampRemoves: OffRamps | null /* = null */
}

export const Router_ApplyRampUpdates = {
    PREFIX: 0x7db6745d,

    create(args: {
        queryId?: uint64
        onRampUpdates?: OnRamps | null /* = null */
        offRampAdds?: OffRamps | null /* = null */
        offRampRemoves?: OffRamps | null /* = null */
    }): Router_ApplyRampUpdates {
        return {
            $: 'Router_ApplyRampUpdates',
            onRampUpdates: null,
            offRampAdds: null,
            offRampRemoves: null,
            ...args,
            queryId: args.queryId ?? 0n
        }
    },
    fromSlice(s: c.Slice): Router_ApplyRampUpdates {
        loadAndCheckPrefix32(s, 0x7db6745d, 'Router_ApplyRampUpdates');
        return {
            $: 'Router_ApplyRampUpdates',
            queryId: s.loadUintBig(64),
            onRampUpdates: s.loadBoolean() ? OnRamps.fromSlice(s) : null,
            offRampAdds: s.loadBoolean() ? OffRamps.fromSlice(s) : null,
            offRampRemoves: s.loadBoolean() ? OffRamps.fromSlice(s) : null,
        }
    },
    store(self: Router_ApplyRampUpdates, b: c.Builder): void {
        b.storeUint(0x7db6745d, 32);
        b.storeUint(self.queryId, 64);
        storeTolkNullable<OnRamps>(self.onRampUpdates, b, OnRamps.store);
        storeTolkNullable<OffRamps>(self.offRampAdds, b, OffRamps.store);
        storeTolkNullable<OffRamps>(self.offRampRemoves, b, OffRamps.store);
    },
    toCell(self: Router_ApplyRampUpdates): c.Cell {
        return makeCellFrom<Router_ApplyRampUpdates>(self, Router_ApplyRampUpdates.store);
    }
}

/**
 > struct (0xfe1f013c) Router_CCIPReceiveConfirmRejectedByExecutor {
 >     queryId: uint64
 >     sourceChainSelector: uint64
 >     receiver: address
 > }
 */
export interface Router_CCIPReceiveConfirmRejectedByExecutor {
    readonly $: 'Router_CCIPReceiveConfirmRejectedByExecutor'
    queryId: uint64
    sourceChainSelector: uint64
    receiver: c.Address
}

export const Router_CCIPReceiveConfirmRejectedByExecutor = {
    PREFIX: 0xfe1f013c,

    create(args: {
        queryId?: uint64
        sourceChainSelector: uint64
        receiver: c.Address
    }): Router_CCIPReceiveConfirmRejectedByExecutor {
        return {
            $: 'Router_CCIPReceiveConfirmRejectedByExecutor',
            ...args,
            queryId: args.queryId ?? 0n
        }
    },
    fromSlice(s: c.Slice): Router_CCIPReceiveConfirmRejectedByExecutor {
        loadAndCheckPrefix32(s, 0xfe1f013c, 'Router_CCIPReceiveConfirmRejectedByExecutor');
        return {
            $: 'Router_CCIPReceiveConfirmRejectedByExecutor',
            queryId: s.loadUintBig(64),
            sourceChainSelector: s.loadUintBig(64),
            receiver: s.loadAddress(),
        }
    },
    store(self: Router_CCIPReceiveConfirmRejectedByExecutor, b: c.Builder): void {
        b.storeUint(0xfe1f013c, 32);
        b.storeUint(self.queryId, 64);
        b.storeUint(self.sourceChainSelector, 64);
        b.storeAddress(self.receiver);
    },
    toCell(self: Router_CCIPReceiveConfirmRejectedByExecutor): c.Cell {
        return makeCellFrom<Router_CCIPReceiveConfirmRejectedByExecutor>(self, Router_CCIPReceiveConfirmRejectedByExecutor.store);
    }
}

/**
 > struct (0xe3c98863) Router_CCIPReceiveConfirmRejected {
 >     queryId: uint64
 > }
 */
export interface Router_CCIPReceiveConfirmRejected {
    readonly $: 'Router_CCIPReceiveConfirmRejected'
    queryId: uint64
}

export const Router_CCIPReceiveConfirmRejected = {
    PREFIX: 0xe3c98863,

    create(args: {
        queryId?: uint64
    }): Router_CCIPReceiveConfirmRejected {
        return {
            $: 'Router_CCIPReceiveConfirmRejected',
            ...args,
            queryId: args.queryId ?? 0n
        }
    },
    fromSlice(s: c.Slice): Router_CCIPReceiveConfirmRejected {
        loadAndCheckPrefix32(s, 0xe3c98863, 'Router_CCIPReceiveConfirmRejected');
        return {
            $: 'Router_CCIPReceiveConfirmRejected',
            queryId: s.loadUintBig(64),
        }
    },
    store(self: Router_CCIPReceiveConfirmRejected, b: c.Builder): void {
        b.storeUint(0xe3c98863, 32);
        b.storeUint(self.queryId, 64);
    },
    toCell(self: Router_CCIPReceiveConfirmRejected): c.Cell {
        return makeCellFrom<Router_CCIPReceiveConfirmRejected>(self, Router_CCIPReceiveConfirmRejected.store);
    }
}

/**
 > struct (0xfc69c50b) Router_RouteMessage {
 >     queryId: uint64
 >     message: Cell<Any2TVMMessage>
 >     execId: ReceiveExecutionID
 >     receiver: address
 >     gasLimit: coins
 > }
 */
export interface Router_RouteMessage {
    readonly $: 'Router_RouteMessage'
    queryId: uint64
    message: Any2TVMMessage
    execId: ReceiveExecutionID
    receiver: c.Address
    gasLimit: coins
}

export const Router_RouteMessage = {
    PREFIX: 0xfc69c50b,

    create(args: {
        queryId?: uint64
        message: Any2TVMMessage
        execId: ReceiveExecutionID
        receiver: c.Address
        gasLimit: coins
    }): Router_RouteMessage {
        return {
            $: 'Router_RouteMessage',
            ...args,
            queryId: args.queryId ?? 0n
        }
    },
    fromSlice(s: c.Slice): Router_RouteMessage {
        loadAndCheckPrefix32(s, 0xfc69c50b, 'Router_RouteMessage');
        return {
            $: 'Router_RouteMessage',
            queryId: s.loadUintBig(64),
            message: loadCellRef<Any2TVMMessage>(s, Any2TVMMessage.fromSlice),
            execId: ReceiveExecutionID.fromSlice(s),
            receiver: s.loadAddress(),
            gasLimit: s.loadCoins(),
        }
    },
    store(self: Router_RouteMessage, b: c.Builder): void {
        b.storeUint(0xfc69c50b, 32);
        b.storeUint(self.queryId, 64);
        storeCellRef<Any2TVMMessage>(self.message, b, Any2TVMMessage.store);
        ReceiveExecutionID.store(self.execId, b);
        b.storeAddress(self.receiver);
        b.storeCoins(self.gasLimit);
    },
    toCell(self: Router_RouteMessage): c.Cell {
        return makeCellFrom<Router_RouteMessage>(self, Router_RouteMessage.store);
    }
}

/**
 > struct (0x19f0098f) Router_WithdrawToTokenPool {
 >     queryId: uint64
 >     destChainSelector: uint64
 >     executor: address
 >     withdrawRequest: Cell<Router_WithdrawRequest>
 > }
 */
export interface Router_WithdrawToTokenPool {
    readonly $: 'Router_WithdrawToTokenPool'
    queryId: uint64
    destChainSelector: uint64
    executor: c.Address
    withdrawRequest: Router_WithdrawRequest
}

export const Router_WithdrawToTokenPool = {
    PREFIX: 0x19f0098f,

    create(args: {
        queryId?: uint64
        destChainSelector: uint64
        executor: c.Address
        withdrawRequest: Router_WithdrawRequest
    }): Router_WithdrawToTokenPool {
        return {
            $: 'Router_WithdrawToTokenPool',
            ...args,
            queryId: args.queryId ?? 0n
        }
    },
    fromSlice(s: c.Slice): Router_WithdrawToTokenPool {
        loadAndCheckPrefix32(s, 0x19f0098f, 'Router_WithdrawToTokenPool');
        return {
            $: 'Router_WithdrawToTokenPool',
            queryId: s.loadUintBig(64),
            destChainSelector: s.loadUintBig(64),
            executor: s.loadAddress(),
            withdrawRequest: loadCellRef<Router_WithdrawRequest>(s, Router_WithdrawRequest.fromSlice),
        }
    },
    store(self: Router_WithdrawToTokenPool, b: c.Builder): void {
        b.storeUint(0x19f0098f, 32);
        b.storeUint(self.queryId, 64);
        b.storeUint(self.destChainSelector, 64);
        b.storeAddress(self.executor);
        storeCellRef<Router_WithdrawRequest>(self.withdrawRequest, b, Router_WithdrawRequest.store);
    },
    toCell(self: Router_WithdrawToTokenPool): c.Cell {
        return makeCellFrom<Router_WithdrawToTokenPool>(self, Router_WithdrawToTokenPool.store);
    }
}

/**
 > struct Router_WithdrawRequest {
 >     senderAccount: Cell<Router_DepositAccountID>
 >     amount: coins
 >     tokenPool: address
 >     forwardTonAmount: coins
 >     forwardPayload: Cell<TokenPool_LockOrBurnForwardPayload>
 > }
 */
export interface Router_WithdrawRequest {
    readonly $: 'Router_WithdrawRequest'
    senderAccount: Router_DepositAccountID
    amount: coins
    tokenPool: c.Address
    forwardTonAmount: coins
    forwardPayload: TokenPool_LockOrBurnForwardPayload
}

export const Router_WithdrawRequest = {
    create(args: {
        senderAccount: Router_DepositAccountID
        amount: coins
        tokenPool: c.Address
        forwardTonAmount: coins
        forwardPayload: TokenPool_LockOrBurnForwardPayload
    }): Router_WithdrawRequest {
        return {
            $: 'Router_WithdrawRequest',
            ...args
        }
    },
    fromSlice(s: c.Slice): Router_WithdrawRequest {
        return {
            $: 'Router_WithdrawRequest',
            senderAccount: loadCellRef<Router_DepositAccountID>(s, Router_DepositAccountID.fromSlice),
            amount: s.loadCoins(),
            tokenPool: s.loadAddress(),
            forwardTonAmount: s.loadCoins(),
            forwardPayload: loadCellRef<TokenPool_LockOrBurnForwardPayload>(s, TokenPool_LockOrBurnForwardPayload.fromSlice),
        }
    },
    store(self: Router_WithdrawRequest, b: c.Builder): void {
        storeCellRef<Router_DepositAccountID>(self.senderAccount, b, Router_DepositAccountID.store);
        b.storeCoins(self.amount);
        b.storeAddress(self.tokenPool);
        b.storeCoins(self.forwardTonAmount);
        storeCellRef<TokenPool_LockOrBurnForwardPayload>(self.forwardPayload, b, TokenPool_LockOrBurnForwardPayload.store);
    },
    toCell(self: Router_WithdrawRequest): c.Cell {
        return makeCellFrom<Router_WithdrawRequest>(self, Router_WithdrawRequest.store);
    }
}

/**
 > struct (0x6cafd96f) Router_GetSenderAccount {
 >     queryId: uint64
 >     token: address
 >     context: cell?
 > }
 */
export interface Router_GetSenderAccount {
    readonly $: 'Router_GetSenderAccount'
    queryId: uint64
    token: c.Address
    context: c.Cell | null /* = null */
}

export const Router_GetSenderAccount = {
    PREFIX: 0x6cafd96f,

    create(args: {
        queryId?: uint64
        token: c.Address
        context?: c.Cell | null /* = null */
    }): Router_GetSenderAccount {
        return {
            $: 'Router_GetSenderAccount',
            context: null,
            ...args,
            queryId: args.queryId ?? 0n
        }
    },
    fromSlice(s: c.Slice): Router_GetSenderAccount {
        loadAndCheckPrefix32(s, 0x6cafd96f, 'Router_GetSenderAccount');
        return {
            $: 'Router_GetSenderAccount',
            queryId: s.loadUintBig(64),
            token: s.loadAddress(),
            context: s.loadBoolean() ? s.loadRef() : null,
        }
    },
    store(self: Router_GetSenderAccount, b: c.Builder): void {
        b.storeUint(0x6cafd96f, 32);
        b.storeUint(self.queryId, 64);
        b.storeAddress(self.token);
        storeTolkNullable<c.Cell>(self.context, b,
            (v,b) => b.storeRef(v)
        );
    },
    toCell(self: Router_GetSenderAccount): c.Cell {
        return makeCellFrom<Router_GetSenderAccount>(self, Router_GetSenderAccount.store);
    }
}

/**
 > struct (0x900d5435) Router_UseSenderAccount {
 >     queryId: uint64
 >     account: address
 >     token: address
 >     context: cell?
 > }
 */
export interface Router_UseSenderAccount {
    readonly $: 'Router_UseSenderAccount'
    queryId: uint64
    account: c.Address
    token: c.Address
    context: c.Cell | null
}

export const Router_UseSenderAccount = {
    PREFIX: 0x900d5435,

    create(args: {
        queryId?: uint64
        account: c.Address
        token: c.Address
        context: c.Cell | null
    }): Router_UseSenderAccount {
        return {
            $: 'Router_UseSenderAccount',
            ...args,
            queryId: args.queryId ?? 0n
        }
    },
    fromSlice(s: c.Slice): Router_UseSenderAccount {
        loadAndCheckPrefix32(s, 0x900d5435, 'Router_UseSenderAccount');
        return {
            $: 'Router_UseSenderAccount',
            queryId: s.loadUintBig(64),
            account: s.loadAddress(),
            token: s.loadAddress(),
            context: s.loadBoolean() ? s.loadRef() : null,
        }
    },
    store(self: Router_UseSenderAccount, b: c.Builder): void {
        b.storeUint(0x900d5435, 32);
        b.storeUint(self.queryId, 64);
        b.storeAddress(self.account);
        b.storeAddress(self.token);
        storeTolkNullable<c.Cell>(self.context, b,
            (v,b) => b.storeRef(v)
        );
    },
    toCell(self: Router_UseSenderAccount): c.Cell {
        return makeCellFrom<Router_UseSenderAccount>(self, Router_UseSenderAccount.store);
    }
}

/**
 > struct (0xda7b0350) Router_SenderAccountFailed {
 >     queryId: uint64
 >     errorCode: int32
 >     context: cell?
 > }
 */
export interface Router_SenderAccountFailed {
    readonly $: 'Router_SenderAccountFailed'
    queryId: uint64
    errorCode: int32
    context: c.Cell | null
}

export const Router_SenderAccountFailed = {
    PREFIX: 0xda7b0350,

    create(args: {
        queryId?: uint64
        errorCode: int32
        context: c.Cell | null
    }): Router_SenderAccountFailed {
        return {
            $: 'Router_SenderAccountFailed',
            ...args,
            queryId: args.queryId ?? 0n
        }
    },
    fromSlice(s: c.Slice): Router_SenderAccountFailed {
        loadAndCheckPrefix32(s, 0xda7b0350, 'Router_SenderAccountFailed');
        return {
            $: 'Router_SenderAccountFailed',
            queryId: s.loadUintBig(64),
            errorCode: s.loadIntBig(32),
            context: s.loadBoolean() ? s.loadRef() : null,
        }
    },
    store(self: Router_SenderAccountFailed, b: c.Builder): void {
        b.storeUint(0xda7b0350, 32);
        b.storeUint(self.queryId, 64);
        b.storeInt(self.errorCode, 32);
        storeTolkNullable<c.Cell>(self.context, b,
            (v,b) => b.storeRef(v)
        );
    },
    toCell(self: Router_SenderAccountFailed): c.Cell {
        return makeCellFrom<Router_SenderAccountFailed>(self, Router_SenderAccountFailed.store);
    }
}

/**
 > struct (0x0d5421b4) Router_GetReceiverAccountAddress {
 >     queryId: uint64
 >     token: address
 >     context: cell?
 > }
 */
export interface Router_GetReceiverAccountAddress {
    readonly $: 'Router_GetReceiverAccountAddress'
    queryId: uint64
    token: c.Address
    context: c.Cell | null /* = null */
}

export const Router_GetReceiverAccountAddress = {
    PREFIX: 0x0d5421b4,

    create(args: {
        queryId?: uint64
        token: c.Address
        context?: c.Cell | null /* = null */
    }): Router_GetReceiverAccountAddress {
        return {
            $: 'Router_GetReceiverAccountAddress',
            context: null,
            ...args,
            queryId: args.queryId ?? 0n
        }
    },
    fromSlice(s: c.Slice): Router_GetReceiverAccountAddress {
        loadAndCheckPrefix32(s, 0x0d5421b4, 'Router_GetReceiverAccountAddress');
        return {
            $: 'Router_GetReceiverAccountAddress',
            queryId: s.loadUintBig(64),
            token: s.loadAddress(),
            context: s.loadBoolean() ? s.loadRef() : null,
        }
    },
    store(self: Router_GetReceiverAccountAddress, b: c.Builder): void {
        b.storeUint(0x0d5421b4, 32);
        b.storeUint(self.queryId, 64);
        b.storeAddress(self.token);
        storeTolkNullable<c.Cell>(self.context, b,
            (v,b) => b.storeRef(v)
        );
    },
    toCell(self: Router_GetReceiverAccountAddress): c.Cell {
        return makeCellFrom<Router_GetReceiverAccountAddress>(self, Router_GetReceiverAccountAddress.store);
    }
}

/**
 > struct (0xf540f227) Router_ReceiverAccountAddress {
 >     queryId: uint64
 >     account: address
 >     token: address
 >     context: cell?
 > }
 */
export interface Router_ReceiverAccountAddress {
    readonly $: 'Router_ReceiverAccountAddress'
    queryId: uint64
    account: c.Address
    token: c.Address
    context: c.Cell | null
}

export const Router_ReceiverAccountAddress = {
    PREFIX: 0xf540f227,

    create(args: {
        queryId?: uint64
        account: c.Address
        token: c.Address
        context: c.Cell | null
    }): Router_ReceiverAccountAddress {
        return {
            $: 'Router_ReceiverAccountAddress',
            ...args,
            queryId: args.queryId ?? 0n
        }
    },
    fromSlice(s: c.Slice): Router_ReceiverAccountAddress {
        loadAndCheckPrefix32(s, 0xf540f227, 'Router_ReceiverAccountAddress');
        return {
            $: 'Router_ReceiverAccountAddress',
            queryId: s.loadUintBig(64),
            account: s.loadAddress(),
            token: s.loadAddress(),
            context: s.loadBoolean() ? s.loadRef() : null,
        }
    },
    store(self: Router_ReceiverAccountAddress, b: c.Builder): void {
        b.storeUint(0xf540f227, 32);
        b.storeUint(self.queryId, 64);
        b.storeAddress(self.account);
        b.storeAddress(self.token);
        storeTolkNullable<c.Cell>(self.context, b,
            (v,b) => b.storeRef(v)
        );
    },
    toCell(self: Router_ReceiverAccountAddress): c.Cell {
        return makeCellFrom<Router_ReceiverAccountAddress>(self, Router_ReceiverAccountAddress.store);
    }
}

/**
 > struct (0xf3388046) Router_RMNRemoteCurse {
 >     queryId: uint64
 >     subjects: SnakedCell<uint128>
 > }
 */
export interface Router_RMNRemoteCurse {
    readonly $: 'Router_RMNRemoteCurse'
    queryId: uint64
    subjects: SnakedCell<uint128>
}

export const Router_RMNRemoteCurse = {
    PREFIX: 0xf3388046,

    create(args: {
        queryId?: uint64
        subjects: SnakedCell<uint128>
    }): Router_RMNRemoteCurse {
        return {
            $: 'Router_RMNRemoteCurse',
            ...args,
            queryId: args.queryId ?? 0n
        }
    },
    fromSlice(s: c.Slice): Router_RMNRemoteCurse {
        loadAndCheckPrefix32(s, 0xf3388046, 'Router_RMNRemoteCurse');
        return {
            $: 'Router_RMNRemoteCurse',
            queryId: s.loadUintBig(64),
            subjects: loadSnakedCellOf(s, (s) => s.loadUintBig(128)),
        }
    },
    store(self: Router_RMNRemoteCurse, b: c.Builder): void {
        b.storeUint(0xf3388046, 32);
        b.storeUint(self.queryId, 64);
        storeSnakedCellOf(self.subjects, b, (v, b) => b.storeUint(v, 128));
    },
    toCell(self: Router_RMNRemoteCurse): c.Cell {
        return makeCellFrom<Router_RMNRemoteCurse>(self, Router_RMNRemoteCurse.store);
    }
}

/**
 > struct (0x3f153a31) Router_RMNRemoteUncurse {
 >     queryId: uint64
 >     subjects: SnakedCell<uint128>
 > }
 */
export interface Router_RMNRemoteUncurse {
    readonly $: 'Router_RMNRemoteUncurse'
    queryId: uint64
    subjects: SnakedCell<uint128>
}

export const Router_RMNRemoteUncurse = {
    PREFIX: 0x3f153a31,

    create(args: {
        queryId?: uint64
        subjects: SnakedCell<uint128>
    }): Router_RMNRemoteUncurse {
        return {
            $: 'Router_RMNRemoteUncurse',
            ...args,
            queryId: args.queryId ?? 0n
        }
    },
    fromSlice(s: c.Slice): Router_RMNRemoteUncurse {
        loadAndCheckPrefix32(s, 0x3f153a31, 'Router_RMNRemoteUncurse');
        return {
            $: 'Router_RMNRemoteUncurse',
            queryId: s.loadUintBig(64),
            subjects: loadSnakedCellOf(s, (s) => s.loadUintBig(128)),
        }
    },
    store(self: Router_RMNRemoteUncurse, b: c.Builder): void {
        b.storeUint(0x3f153a31, 32);
        b.storeUint(self.queryId, 64);
        storeSnakedCellOf(self.subjects, b, (v, b) => b.storeUint(v, 128));
    },
    toCell(self: Router_RMNRemoteUncurse): c.Cell {
        return makeCellFrom<Router_RMNRemoteUncurse>(self, Router_RMNRemoteUncurse.store);
    }
}

/**
 > struct (0x0b95aa4e) Router_RMNRemoteVerifyNotCursed {
 >     queryId: uint64
 >     subject: uint128
 > }
 */
export interface Router_RMNRemoteVerifyNotCursed {
    readonly $: 'Router_RMNRemoteVerifyNotCursed'
    queryId: uint64
    subject: uint128
}

export const Router_RMNRemoteVerifyNotCursed = {
    PREFIX: 0x0b95aa4e,

    create(args: {
        queryId?: uint64
        subject: uint128
    }): Router_RMNRemoteVerifyNotCursed {
        return {
            $: 'Router_RMNRemoteVerifyNotCursed',
            ...args,
            queryId: args.queryId ?? 0n
        }
    },
    fromSlice(s: c.Slice): Router_RMNRemoteVerifyNotCursed {
        loadAndCheckPrefix32(s, 0x0b95aa4e, 'Router_RMNRemoteVerifyNotCursed');
        return {
            $: 'Router_RMNRemoteVerifyNotCursed',
            queryId: s.loadUintBig(64),
            subject: s.loadUintBig(128),
        }
    },
    store(self: Router_RMNRemoteVerifyNotCursed, b: c.Builder): void {
        b.storeUint(0x0b95aa4e, 32);
        b.storeUint(self.queryId, 64);
        b.storeUint(self.subject, 128);
    },
    toCell(self: Router_RMNRemoteVerifyNotCursed): c.Cell {
        return makeCellFrom<Router_RMNRemoteVerifyNotCursed>(self, Router_RMNRemoteVerifyNotCursed.store);
    }
}

/**
 > struct (0x22ba83b3) Router_RMNRemoteVerifyNotCursedResponse {
 >     queryId: uint64
 >     result: bool
 > }
 */
export interface Router_RMNRemoteVerifyNotCursedResponse {
    readonly $: 'Router_RMNRemoteVerifyNotCursedResponse'
    queryId: uint64
    result: boolean
}

export const Router_RMNRemoteVerifyNotCursedResponse = {
    PREFIX: 0x22ba83b3,

    create(args: {
        queryId?: uint64
        result: boolean
    }): Router_RMNRemoteVerifyNotCursedResponse {
        return {
            $: 'Router_RMNRemoteVerifyNotCursedResponse',
            ...args,
            queryId: args.queryId ?? 0n
        }
    },
    fromSlice(s: c.Slice): Router_RMNRemoteVerifyNotCursedResponse {
        loadAndCheckPrefix32(s, 0x22ba83b3, 'Router_RMNRemoteVerifyNotCursedResponse');
        return {
            $: 'Router_RMNRemoteVerifyNotCursedResponse',
            queryId: s.loadUintBig(64),
            result: s.loadBoolean(),
        }
    },
    store(self: Router_RMNRemoteVerifyNotCursedResponse, b: c.Builder): void {
        b.storeUint(0x22ba83b3, 32);
        b.storeUint(self.queryId, 64);
        b.storeBit(self.result);
    },
    toCell(self: Router_RMNRemoteVerifyNotCursedResponse): c.Cell {
        return makeCellFrom<Router_RMNRemoteVerifyNotCursedResponse>(self, Router_RMNRemoteVerifyNotCursedResponse.store);
    }
}

/**
 > struct (0x0fdd7b0f) Router_RMNRemoteSyncOffRamps {
 >     queryId: uint64
 > }
 */
export interface Router_RMNRemoteSyncOffRamps {
    readonly $: 'Router_RMNRemoteSyncOffRamps'
    queryId: uint64
}

export const Router_RMNRemoteSyncOffRamps = {
    PREFIX: 0x0fdd7b0f,

    create(args: {
        queryId?: uint64
    }): Router_RMNRemoteSyncOffRamps {
        return {
            $: 'Router_RMNRemoteSyncOffRamps',
            ...args,
            queryId: args.queryId ?? 0n
        }
    },
    fromSlice(s: c.Slice): Router_RMNRemoteSyncOffRamps {
        loadAndCheckPrefix32(s, 0x0fdd7b0f, 'Router_RMNRemoteSyncOffRamps');
        return {
            $: 'Router_RMNRemoteSyncOffRamps',
            queryId: s.loadUintBig(64),
        }
    },
    store(self: Router_RMNRemoteSyncOffRamps, b: c.Builder): void {
        b.storeUint(0x0fdd7b0f, 32);
        b.storeUint(self.queryId, 64);
    },
    toCell(self: Router_RMNRemoteSyncOffRamps): c.Cell {
        return makeCellFrom<Router_RMNRemoteSyncOffRamps>(self, Router_RMNRemoteSyncOffRamps.store);
    }
}

/**
 > struct (0x6513f8e1) Router_MessageSent {
 >     queryId: uint64
 >     messageId: uint256
 >     destChainSelector: uint64
 >     sender: address
 > }
 */
export interface Router_MessageSent {
    readonly $: 'Router_MessageSent'
    queryId: uint64
    messageId: uint256
    destChainSelector: uint64
    sender: c.Address
}

export const Router_MessageSent = {
    PREFIX: 0x6513f8e1,

    create(args: {
        queryId?: uint64
        messageId: uint256
        destChainSelector: uint64
        sender: c.Address
    }): Router_MessageSent {
        return {
            $: 'Router_MessageSent',
            ...args,
            queryId: args.queryId ?? 0n
        }
    },
    fromSlice(s: c.Slice): Router_MessageSent {
        loadAndCheckPrefix32(s, 0x6513f8e1, 'Router_MessageSent');
        return {
            $: 'Router_MessageSent',
            queryId: s.loadUintBig(64),
            messageId: s.loadUintBig(256),
            destChainSelector: s.loadUintBig(64),
            sender: s.loadAddress(),
        }
    },
    store(self: Router_MessageSent, b: c.Builder): void {
        b.storeUint(0x6513f8e1, 32);
        b.storeUint(self.queryId, 64);
        b.storeUint(self.messageId, 256);
        b.storeUint(self.destChainSelector, 64);
        b.storeAddress(self.sender);
    },
    toCell(self: Router_MessageSent): c.Cell {
        return makeCellFrom<Router_MessageSent>(self, Router_MessageSent.store);
    }
}

/**
 > struct (0x8ae25114) Router_MessageRejected {
 >     queryId: uint64
 >     destChainSelector: uint64
 >     sender: address
 >     errorCode: int32
 > }
 */
export interface Router_MessageRejected {
    readonly $: 'Router_MessageRejected'
    queryId: uint64
    destChainSelector: uint64
    sender: c.Address
    errorCode: int32
}

export const Router_MessageRejected = {
    PREFIX: 0x8ae25114,

    create(args: {
        queryId?: uint64
        destChainSelector: uint64
        sender: c.Address
        errorCode: int32
    }): Router_MessageRejected {
        return {
            $: 'Router_MessageRejected',
            ...args,
            queryId: args.queryId ?? 0n
        }
    },
    fromSlice(s: c.Slice): Router_MessageRejected {
        loadAndCheckPrefix32(s, 0x8ae25114, 'Router_MessageRejected');
        return {
            $: 'Router_MessageRejected',
            queryId: s.loadUintBig(64),
            destChainSelector: s.loadUintBig(64),
            sender: s.loadAddress(),
            errorCode: s.loadIntBig(32),
        }
    },
    store(self: Router_MessageRejected, b: c.Builder): void {
        b.storeUint(0x8ae25114, 32);
        b.storeUint(self.queryId, 64);
        b.storeUint(self.destChainSelector, 64);
        b.storeAddress(self.sender);
        b.storeInt(self.errorCode, 32);
    },
    toCell(self: Router_MessageRejected): c.Cell {
        return makeCellFrom<Router_MessageRejected>(self, Router_MessageRejected.store);
    }
}

/**
 > struct (0xaf7a9ac6) Router_RMNOwnableMessage {
 >     content: RemainingBitsAndRefs
 > }
 */
export interface Router_RMNOwnableMessage {
    readonly $: 'Router_RMNOwnableMessage'
    content: RemainingBitsAndRefs
}

export const Router_RMNOwnableMessage = {
    PREFIX: 0xaf7a9ac6,

    create(args: {
        content: RemainingBitsAndRefs
    }): Router_RMNOwnableMessage {
        return {
            $: 'Router_RMNOwnableMessage',
            ...args
        }
    },
    fromSlice(s: c.Slice): Router_RMNOwnableMessage {
        loadAndCheckPrefix32(s, 0xaf7a9ac6, 'Router_RMNOwnableMessage');
        return {
            $: 'Router_RMNOwnableMessage',
            content: loadTolkRemaining(s),
        }
    },
    store(self: Router_RMNOwnableMessage, b: c.Builder): void {
        b.storeUint(0xaf7a9ac6, 32);
        storeTolkRemaining(self.content, b);
    },
    toCell(self: Router_RMNOwnableMessage): c.Cell {
        return makeCellFrom<Router_RMNOwnableMessage>(self, Router_RMNOwnableMessage.store);
    }
}

/**
 > struct (0xf9123a10) Router_RMNAccessControlMessage {
 >     content: Cell<AccessControl_InMessage>
 > }
 */
export interface Router_RMNAccessControlMessage {
    readonly $: 'Router_RMNAccessControlMessage'
    content: AccessControl_InMessage
}

export const Router_RMNAccessControlMessage = {
    PREFIX: 0xf9123a10,

    create(args: {
        content: AccessControl_InMessage
    }): Router_RMNAccessControlMessage {
        return {
            $: 'Router_RMNAccessControlMessage',
            ...args
        }
    },
    fromSlice(s: c.Slice): Router_RMNAccessControlMessage {
        loadAndCheckPrefix32(s, 0xf9123a10, 'Router_RMNAccessControlMessage');
        return {
            $: 'Router_RMNAccessControlMessage',
            content: loadCellRef<AccessControl_InMessage>(s, AccessControl_InMessage.fromSlice),
        }
    },
    store(self: Router_RMNAccessControlMessage, b: c.Builder): void {
        b.storeUint(0xf9123a10, 32);
        storeCellRef<AccessControl_InMessage>(self.content, b, AccessControl_InMessage.store);
    },
    toCell(self: Router_RMNAccessControlMessage): c.Cell {
        return makeCellFrom<Router_RMNAccessControlMessage>(self, Router_RMNAccessControlMessage.store);
    }
}

/**
 > struct (0x4dd6aa82) Router_GetValidatedFee_V1 {
 >     ccipSend: Cell<Router_CCIPSend>
 >     context: RemainingBitsAndRefs
 > }
 */
export interface Router_GetValidatedFee_V1 {
    readonly $: 'Router_GetValidatedFee_V1'
    ccipSend: Router_CCIPSend
    context: RemainingBitsAndRefs
}

export const Router_GetValidatedFee_V1 = {
    PREFIX: 0x4dd6aa82,

    create(args: {
        ccipSend: Router_CCIPSend
        context: RemainingBitsAndRefs
    }): Router_GetValidatedFee_V1 {
        return {
            $: 'Router_GetValidatedFee_V1',
            ...args
        }
    },
    fromSlice(s: c.Slice): Router_GetValidatedFee_V1 {
        loadAndCheckPrefix32(s, 0x4dd6aa82, 'Router_GetValidatedFee_V1');
        return {
            $: 'Router_GetValidatedFee_V1',
            ccipSend: loadCellRef<Router_CCIPSend>(s, Router_CCIPSend.fromSlice),
            context: loadTolkRemaining(s),
        }
    },
    store(self: Router_GetValidatedFee_V1, b: c.Builder): void {
        b.storeUint(0x4dd6aa82, 32);
        storeCellRef<Router_CCIPSend>(self.ccipSend, b, Router_CCIPSend.store);
        storeTolkRemaining(self.context, b);
    },
    toCell(self: Router_GetValidatedFee_V1): c.Cell {
        return makeCellFrom<Router_GetValidatedFee_V1>(self, Router_GetValidatedFee_V1.store);
    }
}

/**
 > struct (0x657ef7ec) Router_GetValidatedFee {
 >     queryId: uint64
 >     ccipSend: Cell<Router_CCIPSend>
 >     context: cell?
 > }
 */
export interface Router_GetValidatedFee {
    readonly $: 'Router_GetValidatedFee'
    queryId: uint64
    ccipSend: Router_CCIPSend
    context: c.Cell | null /* = null */
}

export const Router_GetValidatedFee = {
    PREFIX: 0x657ef7ec,

    create(args: {
        queryId?: uint64
        ccipSend: Router_CCIPSend
        context?: c.Cell | null /* = null */
    }): Router_GetValidatedFee {
        return {
            $: 'Router_GetValidatedFee',
            context: null,
            ...args,
            queryId: args.queryId ?? 0n
        }
    },
    fromSlice(s: c.Slice): Router_GetValidatedFee {
        loadAndCheckPrefix32(s, 0x657ef7ec, 'Router_GetValidatedFee');
        return {
            $: 'Router_GetValidatedFee',
            queryId: s.loadUintBig(64),
            ccipSend: loadCellRef<Router_CCIPSend>(s, Router_CCIPSend.fromSlice),
            context: s.loadBoolean() ? s.loadRef() : null,
        }
    },
    store(self: Router_GetValidatedFee, b: c.Builder): void {
        b.storeUint(0x657ef7ec, 32);
        b.storeUint(self.queryId, 64);
        storeCellRef<Router_CCIPSend>(self.ccipSend, b, Router_CCIPSend.store);
        storeTolkNullable<c.Cell>(self.context, b,
            (v,b) => b.storeRef(v)
        );
    },
    toCell(self: Router_GetValidatedFee): c.Cell {
        return makeCellFrom<Router_GetValidatedFee>(self, Router_GetValidatedFee.store);
    }
}

/**
 > struct (0x6f2d00df) Router_LockOrBurn {
 >     queryId: uint64
 >     tokenPool: address
 >     request: Cell<TokenPool_LockOrBurnInV1>
 >     executorAddress: address
 >     finalizationValue: coins
 > }
 */
export interface Router_LockOrBurn {
    readonly $: 'Router_LockOrBurn'
    queryId: uint64
    tokenPool: c.Address
    request: TokenPool_LockOrBurnInV1
    executorAddress: c.Address
    finalizationValue: coins
}

export const Router_LockOrBurn = {
    PREFIX: 0x6f2d00df,

    create(args: {
        queryId?: uint64
        tokenPool: c.Address
        request: TokenPool_LockOrBurnInV1
        executorAddress: c.Address
        finalizationValue: coins
    }): Router_LockOrBurn {
        return {
            $: 'Router_LockOrBurn',
            ...args,
            queryId: args.queryId ?? 0n
        }
    },
    fromSlice(s: c.Slice): Router_LockOrBurn {
        loadAndCheckPrefix32(s, 0x6f2d00df, 'Router_LockOrBurn');
        return {
            $: 'Router_LockOrBurn',
            queryId: s.loadUintBig(64),
            tokenPool: s.loadAddress(),
            request: loadCellRef<TokenPool_LockOrBurnInV1>(s, TokenPool_LockOrBurnInV1.fromSlice),
            executorAddress: s.loadAddress(),
            finalizationValue: s.loadCoins(),
        }
    },
    store(self: Router_LockOrBurn, b: c.Builder): void {
        b.storeUint(0x6f2d00df, 32);
        b.storeUint(self.queryId, 64);
        b.storeAddress(self.tokenPool);
        storeCellRef<TokenPool_LockOrBurnInV1>(self.request, b, TokenPool_LockOrBurnInV1.store);
        b.storeAddress(self.executorAddress);
        b.storeCoins(self.finalizationValue);
    },
    toCell(self: Router_LockOrBurn): c.Cell {
        return makeCellFrom<Router_LockOrBurn>(self, Router_LockOrBurn.store);
    }
}

/**
 > struct (0xb19862a3) Router_RelayReleaseOrMint {
 >     queryId: uint64
 >     sourceChainSelector: uint64
 >     tokenPool: address
 >     request: Cell<TokenPool_ReleaseOrMintInV1>
 >     requestedFinalityConfig: uint32
 >     replyTo: address
 >     sendExcessesTo: address
 > }
 */
export interface Router_RelayReleaseOrMint {
    readonly $: 'Router_RelayReleaseOrMint'
    queryId: uint64
    sourceChainSelector: uint64
    tokenPool: c.Address
    request: TokenPool_ReleaseOrMintInV1
    requestedFinalityConfig: uint32
    replyTo: c.Address
    sendExcessesTo: c.Address
}

export const Router_RelayReleaseOrMint = {
    PREFIX: 0xb19862a3,

    create(args: {
        queryId?: uint64
        sourceChainSelector: uint64
        tokenPool: c.Address
        request: TokenPool_ReleaseOrMintInV1
        requestedFinalityConfig: uint32
        replyTo: c.Address
        sendExcessesTo: c.Address
    }): Router_RelayReleaseOrMint {
        return {
            $: 'Router_RelayReleaseOrMint',
            ...args,
            queryId: args.queryId ?? 0n
        }
    },
    fromSlice(s: c.Slice): Router_RelayReleaseOrMint {
        loadAndCheckPrefix32(s, 0xb19862a3, 'Router_RelayReleaseOrMint');
        return {
            $: 'Router_RelayReleaseOrMint',
            queryId: s.loadUintBig(64),
            sourceChainSelector: s.loadUintBig(64),
            tokenPool: s.loadAddress(),
            request: loadCellRef<TokenPool_ReleaseOrMintInV1>(s, TokenPool_ReleaseOrMintInV1.fromSlice),
            requestedFinalityConfig: s.loadUintBig(32),
            replyTo: s.loadAddress(),
            sendExcessesTo: s.loadAddress(),
        }
    },
    store(self: Router_RelayReleaseOrMint, b: c.Builder): void {
        b.storeUint(0xb19862a3, 32);
        b.storeUint(self.queryId, 64);
        b.storeUint(self.sourceChainSelector, 64);
        b.storeAddress(self.tokenPool);
        storeCellRef<TokenPool_ReleaseOrMintInV1>(self.request, b, TokenPool_ReleaseOrMintInV1.store);
        b.storeUint(self.requestedFinalityConfig, 32);
        b.storeAddress(self.replyTo);
        b.storeAddress(self.sendExcessesTo);
    },
    toCell(self: Router_RelayReleaseOrMint): c.Cell {
        return makeCellFrom<Router_RelayReleaseOrMint>(self, Router_RelayReleaseOrMint.store);
    }
}

/**
 > struct (0xddfdefa8) Router_TokenTransferDelivered {
 >     queryId: uint64
 >     tokenPool: address
 >     replyTo: address
 >     transfer: Cell<TokenPool_DeliveredTransfer>
 > }
 */
export interface Router_TokenTransferDelivered {
    readonly $: 'Router_TokenTransferDelivered'
    queryId: uint64
    tokenPool: c.Address
    replyTo: c.Address
    transfer: TokenPool_DeliveredTransfer
}

export const Router_TokenTransferDelivered = {
    PREFIX: 0xddfdefa8,

    create(args: {
        queryId?: uint64
        tokenPool: c.Address
        replyTo: c.Address
        transfer: TokenPool_DeliveredTransfer
    }): Router_TokenTransferDelivered {
        return {
            $: 'Router_TokenTransferDelivered',
            ...args,
            queryId: args.queryId ?? 0n
        }
    },
    fromSlice(s: c.Slice): Router_TokenTransferDelivered {
        loadAndCheckPrefix32(s, 0xddfdefa8, 'Router_TokenTransferDelivered');
        return {
            $: 'Router_TokenTransferDelivered',
            queryId: s.loadUintBig(64),
            tokenPool: s.loadAddress(),
            replyTo: s.loadAddress(),
            transfer: loadCellRef<TokenPool_DeliveredTransfer>(s, TokenPool_DeliveredTransfer.fromSlice),
        }
    },
    store(self: Router_TokenTransferDelivered, b: c.Builder): void {
        b.storeUint(0xddfdefa8, 32);
        b.storeUint(self.queryId, 64);
        b.storeAddress(self.tokenPool);
        b.storeAddress(self.replyTo);
        storeCellRef<TokenPool_DeliveredTransfer>(self.transfer, b, TokenPool_DeliveredTransfer.store);
    },
    toCell(self: Router_TokenTransferDelivered): c.Cell {
        return makeCellFrom<Router_TokenTransferDelivered>(self, Router_TokenTransferDelivered.store);
    }
}

/**
 > struct Router_GetValidatedFeeContext {
 >     queryId: uint64
 >     routerContext: address
 >     oldContextVersion: bool
 >     userContext: cell?
 > }
 */
export interface Router_GetValidatedFeeContext {
    readonly $: 'Router_GetValidatedFeeContext'
    queryId: uint64
    routerContext: c.Address
    oldContextVersion: boolean
    userContext: c.Cell | null
}

export const Router_GetValidatedFeeContext = {
    create(args: {
        queryId?: uint64
        routerContext: c.Address
        oldContextVersion: boolean
        userContext: c.Cell | null
    }): Router_GetValidatedFeeContext {
        return {
            $: 'Router_GetValidatedFeeContext',
            ...args,
            queryId: args.queryId ?? 0n
        }
    },
    fromSlice(s: c.Slice): Router_GetValidatedFeeContext {
        return {
            $: 'Router_GetValidatedFeeContext',
            queryId: s.loadUintBig(64),
            routerContext: s.loadAddress(),
            oldContextVersion: s.loadBoolean(),
            userContext: s.loadBoolean() ? s.loadRef() : null,
        }
    },
    store(self: Router_GetValidatedFeeContext, b: c.Builder): void {
        b.storeUint(self.queryId, 64);
        b.storeAddress(self.routerContext);
        b.storeBit(self.oldContextVersion);
        storeTolkNullable<c.Cell>(self.userContext, b,
            (v,b) => b.storeRef(v)
        );
    },
    toCell(self: Router_GetValidatedFeeContext): c.Cell {
        return makeCellFrom<Router_GetValidatedFeeContext>(self, Router_GetValidatedFeeContext.store);
    }
}

/**
 > struct (0x9e2155ec) Router_MessageValidated_V1 {
 >     fee: coins
 >     msg: Cell<Router_CCIPSend>
 >     context: RemainingBitsAndRefs
 > }
 */
export interface Router_MessageValidated_V1 {
    readonly $: 'Router_MessageValidated_V1'
    fee: coins
    msg: Router_CCIPSend
    context: RemainingBitsAndRefs
}

export const Router_MessageValidated_V1 = {
    PREFIX: 0x9e2155ec,

    create(args: {
        fee: coins
        msg: Router_CCIPSend
        context: RemainingBitsAndRefs
    }): Router_MessageValidated_V1 {
        return {
            $: 'Router_MessageValidated_V1',
            ...args
        }
    },
    fromSlice(s: c.Slice): Router_MessageValidated_V1 {
        loadAndCheckPrefix32(s, 0x9e2155ec, 'Router_MessageValidated_V1');
        return {
            $: 'Router_MessageValidated_V1',
            fee: s.loadCoins(),
            msg: loadCellRef<Router_CCIPSend>(s, Router_CCIPSend.fromSlice),
            context: loadTolkRemaining(s),
        }
    },
    store(self: Router_MessageValidated_V1, b: c.Builder): void {
        b.storeUint(0x9e2155ec, 32);
        b.storeCoins(self.fee);
        storeCellRef<Router_CCIPSend>(self.msg, b, Router_CCIPSend.store);
        storeTolkRemaining(self.context, b);
    },
    toCell(self: Router_MessageValidated_V1): c.Cell {
        return makeCellFrom<Router_MessageValidated_V1>(self, Router_MessageValidated_V1.store);
    }
}

/**
 > struct (0xec23c562) Router_MessageValidationFailed_V1 {
 >     errorCode: uint256
 >     msg: Cell<Router_CCIPSend>
 >     context: RemainingBitsAndRefs
 > }
 */
export interface Router_MessageValidationFailed_V1 {
    readonly $: 'Router_MessageValidationFailed_V1'
    errorCode: uint256
    msg: Router_CCIPSend
    context: RemainingBitsAndRefs
}

export const Router_MessageValidationFailed_V1 = {
    PREFIX: 0xec23c562,

    create(args: {
        errorCode: uint256
        msg: Router_CCIPSend
        context: RemainingBitsAndRefs
    }): Router_MessageValidationFailed_V1 {
        return {
            $: 'Router_MessageValidationFailed_V1',
            ...args
        }
    },
    fromSlice(s: c.Slice): Router_MessageValidationFailed_V1 {
        loadAndCheckPrefix32(s, 0xec23c562, 'Router_MessageValidationFailed_V1');
        return {
            $: 'Router_MessageValidationFailed_V1',
            errorCode: s.loadUintBig(256),
            msg: loadCellRef<Router_CCIPSend>(s, Router_CCIPSend.fromSlice),
            context: loadTolkRemaining(s),
        }
    },
    store(self: Router_MessageValidationFailed_V1, b: c.Builder): void {
        b.storeUint(0xec23c562, 32);
        b.storeUint(self.errorCode, 256);
        storeCellRef<Router_CCIPSend>(self.msg, b, Router_CCIPSend.store);
        storeTolkRemaining(self.context, b);
    },
    toCell(self: Router_MessageValidationFailed_V1): c.Cell {
        return makeCellFrom<Router_MessageValidationFailed_V1>(self, Router_MessageValidationFailed_V1.store);
    }
}

/**
 > struct (0x97ca8bd8) Router_MessageValidated {
 >     queryId: uint64
 >     fee: coins
 >     msg: Cell<Router_CCIPSend>
 >     context: cell?
 > }
 */
export interface Router_MessageValidated {
    readonly $: 'Router_MessageValidated'
    queryId: uint64
    fee: coins
    msg: Router_CCIPSend
    context: c.Cell | null
}

export const Router_MessageValidated = {
    PREFIX: 0x97ca8bd8,

    create(args: {
        queryId?: uint64
        fee: coins
        msg: Router_CCIPSend
        context: c.Cell | null
    }): Router_MessageValidated {
        return {
            $: 'Router_MessageValidated',
            ...args,
            queryId: args.queryId ?? 0n
        }
    },
    fromSlice(s: c.Slice): Router_MessageValidated {
        loadAndCheckPrefix32(s, 0x97ca8bd8, 'Router_MessageValidated');
        return {
            $: 'Router_MessageValidated',
            queryId: s.loadUintBig(64),
            fee: s.loadCoins(),
            msg: loadCellRef<Router_CCIPSend>(s, Router_CCIPSend.fromSlice),
            context: s.loadBoolean() ? s.loadRef() : null,
        }
    },
    store(self: Router_MessageValidated, b: c.Builder): void {
        b.storeUint(0x97ca8bd8, 32);
        b.storeUint(self.queryId, 64);
        b.storeCoins(self.fee);
        storeCellRef<Router_CCIPSend>(self.msg, b, Router_CCIPSend.store);
        storeTolkNullable<c.Cell>(self.context, b,
            (v,b) => b.storeRef(v)
        );
    },
    toCell(self: Router_MessageValidated): c.Cell {
        return makeCellFrom<Router_MessageValidated>(self, Router_MessageValidated.store);
    }
}

/**
 > struct (0xe32e5616) Router_MessageValidationFailed {
 >     queryId: uint64
 >     errorCode: int32
 >     msg: Cell<Router_CCIPSend>
 >     context: cell?
 > }
 */
export interface Router_MessageValidationFailed {
    readonly $: 'Router_MessageValidationFailed'
    queryId: uint64
    errorCode: int32
    msg: Router_CCIPSend
    context: c.Cell | null
}

export const Router_MessageValidationFailed = {
    PREFIX: 0xe32e5616,

    create(args: {
        queryId?: uint64
        errorCode: int32
        msg: Router_CCIPSend
        context: c.Cell | null
    }): Router_MessageValidationFailed {
        return {
            $: 'Router_MessageValidationFailed',
            ...args,
            queryId: args.queryId ?? 0n
        }
    },
    fromSlice(s: c.Slice): Router_MessageValidationFailed {
        loadAndCheckPrefix32(s, 0xe32e5616, 'Router_MessageValidationFailed');
        return {
            $: 'Router_MessageValidationFailed',
            queryId: s.loadUintBig(64),
            errorCode: s.loadIntBig(32),
            msg: loadCellRef<Router_CCIPSend>(s, Router_CCIPSend.fromSlice),
            context: s.loadBoolean() ? s.loadRef() : null,
        }
    },
    store(self: Router_MessageValidationFailed, b: c.Builder): void {
        b.storeUint(0xe32e5616, 32);
        b.storeUint(self.queryId, 64);
        b.storeInt(self.errorCode, 32);
        storeCellRef<Router_CCIPSend>(self.msg, b, Router_CCIPSend.store);
        storeTolkNullable<c.Cell>(self.context, b,
            (v,b) => b.storeRef(v)
        );
    },
    toCell(self: Router_MessageValidationFailed): c.Cell {
        return makeCellFrom<Router_MessageValidationFailed>(self, Router_MessageValidationFailed.store);
    }
}

/**
 > struct (0x6b9cf345) Router_LockOrBurnFailed {
 >     queryId: uint64
 >     tokenPool: address
 >     errorCode: int32
 > }
 */
export interface Router_LockOrBurnFailed {
    readonly $: 'Router_LockOrBurnFailed'
    queryId: uint64
    tokenPool: c.Address
    errorCode: int32
}

export const Router_LockOrBurnFailed = {
    PREFIX: 0x6b9cf345,

    create(args: {
        queryId?: uint64
        tokenPool: c.Address
        errorCode: int32
    }): Router_LockOrBurnFailed {
        return {
            $: 'Router_LockOrBurnFailed',
            ...args,
            queryId: args.queryId ?? 0n
        }
    },
    fromSlice(s: c.Slice): Router_LockOrBurnFailed {
        loadAndCheckPrefix32(s, 0x6b9cf345, 'Router_LockOrBurnFailed');
        return {
            $: 'Router_LockOrBurnFailed',
            queryId: s.loadUintBig(64),
            tokenPool: s.loadAddress(),
            errorCode: s.loadIntBig(32),
        }
    },
    store(self: Router_LockOrBurnFailed, b: c.Builder): void {
        b.storeUint(0x6b9cf345, 32);
        b.storeUint(self.queryId, 64);
        b.storeAddress(self.tokenPool);
        b.storeInt(self.errorCode, 32);
    },
    toCell(self: Router_LockOrBurnFailed): c.Cell {
        return makeCellFrom<Router_LockOrBurnFailed>(self, Router_LockOrBurnFailed.store);
    }
}

/**
 > struct (0x7b2c2b80) Router_LockOrBurnWithdrawFailed {
 >     queryId: uint64
 >     tokenPool: address
 >     errorCode: int32
 > }
 */
export interface Router_LockOrBurnWithdrawFailed {
    readonly $: 'Router_LockOrBurnWithdrawFailed'
    queryId: uint64
    tokenPool: c.Address
    errorCode: int32
}

export const Router_LockOrBurnWithdrawFailed = {
    PREFIX: 0x7b2c2b80,

    create(args: {
        queryId?: uint64
        tokenPool: c.Address
        errorCode: int32
    }): Router_LockOrBurnWithdrawFailed {
        return {
            $: 'Router_LockOrBurnWithdrawFailed',
            ...args,
            queryId: args.queryId ?? 0n
        }
    },
    fromSlice(s: c.Slice): Router_LockOrBurnWithdrawFailed {
        loadAndCheckPrefix32(s, 0x7b2c2b80, 'Router_LockOrBurnWithdrawFailed');
        return {
            $: 'Router_LockOrBurnWithdrawFailed',
            queryId: s.loadUintBig(64),
            tokenPool: s.loadAddress(),
            errorCode: s.loadIntBig(32),
        }
    },
    store(self: Router_LockOrBurnWithdrawFailed, b: c.Builder): void {
        b.storeUint(0x7b2c2b80, 32);
        b.storeUint(self.queryId, 64);
        b.storeAddress(self.tokenPool);
        b.storeInt(self.errorCode, 32);
    },
    toCell(self: Router_LockOrBurnWithdrawFailed): c.Cell {
        return makeCellFrom<Router_LockOrBurnWithdrawFailed>(self, Router_LockOrBurnWithdrawFailed.store);
    }
}

/**
 > struct (0x1b2d6c58) Router_LockOrBurnWithdrawFailedForwardTP {
 >     queryId: uint64
 >     destChainSelector: uint64
 >     tokenPool: address
 >     forwardPayload: Cell<TokenPool_LockOrBurnForwardPayload>
 > }
 */
export interface Router_LockOrBurnWithdrawFailedForwardTP {
    readonly $: 'Router_LockOrBurnWithdrawFailedForwardTP'
    queryId: uint64
    destChainSelector: uint64
    tokenPool: c.Address
    forwardPayload: TokenPool_LockOrBurnForwardPayload
}

export const Router_LockOrBurnWithdrawFailedForwardTP = {
    PREFIX: 0x1b2d6c58,

    create(args: {
        queryId?: uint64
        destChainSelector: uint64
        tokenPool: c.Address
        forwardPayload: TokenPool_LockOrBurnForwardPayload
    }): Router_LockOrBurnWithdrawFailedForwardTP {
        return {
            $: 'Router_LockOrBurnWithdrawFailedForwardTP',
            ...args,
            queryId: args.queryId ?? 0n
        }
    },
    fromSlice(s: c.Slice): Router_LockOrBurnWithdrawFailedForwardTP {
        loadAndCheckPrefix32(s, 0x1b2d6c58, 'Router_LockOrBurnWithdrawFailedForwardTP');
        return {
            $: 'Router_LockOrBurnWithdrawFailedForwardTP',
            queryId: s.loadUintBig(64),
            destChainSelector: s.loadUintBig(64),
            tokenPool: s.loadAddress(),
            forwardPayload: loadCellRef<TokenPool_LockOrBurnForwardPayload>(s, TokenPool_LockOrBurnForwardPayload.fromSlice),
        }
    },
    store(self: Router_LockOrBurnWithdrawFailedForwardTP, b: c.Builder): void {
        b.storeUint(0x1b2d6c58, 32);
        b.storeUint(self.queryId, 64);
        b.storeUint(self.destChainSelector, 64);
        b.storeAddress(self.tokenPool);
        storeCellRef<TokenPool_LockOrBurnForwardPayload>(self.forwardPayload, b, TokenPool_LockOrBurnForwardPayload.store);
    },
    toCell(self: Router_LockOrBurnWithdrawFailedForwardTP): c.Cell {
        return makeCellFrom<Router_LockOrBurnWithdrawFailedForwardTP>(self, Router_LockOrBurnWithdrawFailedForwardTP.store);
    }
}

/**
 > struct (0xb980cb4e) Router_TokenPoolReleaseOrMintFailed {
 >     queryId: uint64
 >     sourceChainSelector: uint64
 >     replyTo: address
 >     tokenPool: address
 >     errorCode: int32
 > }
 */
export interface Router_TokenPoolReleaseOrMintFailed {
    readonly $: 'Router_TokenPoolReleaseOrMintFailed'
    queryId: uint64
    sourceChainSelector: uint64
    replyTo: c.Address
    tokenPool: c.Address
    errorCode: int32
}

export const Router_TokenPoolReleaseOrMintFailed = {
    PREFIX: 0xb980cb4e,

    create(args: {
        queryId?: uint64
        sourceChainSelector: uint64
        replyTo: c.Address
        tokenPool: c.Address
        errorCode: int32
    }): Router_TokenPoolReleaseOrMintFailed {
        return {
            $: 'Router_TokenPoolReleaseOrMintFailed',
            ...args,
            queryId: args.queryId ?? 0n
        }
    },
    fromSlice(s: c.Slice): Router_TokenPoolReleaseOrMintFailed {
        loadAndCheckPrefix32(s, 0xb980cb4e, 'Router_TokenPoolReleaseOrMintFailed');
        return {
            $: 'Router_TokenPoolReleaseOrMintFailed',
            queryId: s.loadUintBig(64),
            sourceChainSelector: s.loadUintBig(64),
            replyTo: s.loadAddress(),
            tokenPool: s.loadAddress(),
            errorCode: s.loadIntBig(32),
        }
    },
    store(self: Router_TokenPoolReleaseOrMintFailed, b: c.Builder): void {
        b.storeUint(0xb980cb4e, 32);
        b.storeUint(self.queryId, 64);
        b.storeUint(self.sourceChainSelector, 64);
        b.storeAddress(self.replyTo);
        b.storeAddress(self.tokenPool);
        b.storeInt(self.errorCode, 32);
    },
    toCell(self: Router_TokenPoolReleaseOrMintFailed): c.Cell {
        return makeCellFrom<Router_TokenPoolReleaseOrMintFailed>(self, Router_TokenPoolReleaseOrMintFailed.store);
    }
}

/**
 > struct RMNRemote {
 >     policy: CursePolicy
 >     forwardUpdates: map<address, ()>
 > }
 */
export interface RMNRemote {
    readonly $: 'RMNRemote'
    policy: CursePolicy
    forwardUpdates: Set<c.Address> /* = [] as map<address, ()> */
}

export const RMNRemote = {
    create(args: {
        policy: CursePolicy
        forwardUpdates: Set<c.Address> /* = [] as map<address, ()> */
    }): RMNRemote {
        return {
            $: 'RMNRemote',
            ...args
        }
    },
    fromSlice(s: c.Slice): RMNRemote {
        return {
            $: 'RMNRemote',
            policy: CursePolicy.fromSlice(s),
            forwardUpdates: dictToSet(c.Dictionary.load<c.Address, []>(c.Dictionary.Keys.Address(), createDictionaryValue<[]>(
                            (s) => [],
                            (v,b) => { {} }
                        ), s)),
        }
    },
    store(self: RMNRemote, b: c.Builder): void {
        CursePolicy.store(self.policy, b);
        b.storeDict<c.Address, []>(setToDict(self.forwardUpdates, c.Dictionary.Keys.Address(), createDictionaryValue<[]>(
                        (s) => [],
                        (v,b) => { {} }
                    )), c.Dictionary.Keys.Address(), createDictionaryValue<[]>(
            (s) => [],
            (v,b) => { {} }
        ));
    },
    toCell(self: RMNRemote): c.Cell {
        return makeCellFrom<RMNRemote>(self, RMNRemote.store);
    }
}

/**
 > struct Storage {
 >     id: uint32
 >     ownable: Ownable2Step
 >     onRamps: map<uint64, address>
 >     offRamps: map<uint64, address>
 >     rmnRemote: Cell<RMNRemote>
 > }
 */
export interface Storage {
    readonly $: 'Storage'
    id: uint32
    ownable: Ownable2Step
    onRamps: Map<uint64, c.Address> /* = [] as map<uint64, address> */
    offRamps: Map<uint64, c.Address> /* = [] as map<uint64, address> */
    rmnRemote: RMNRemote
}

export const Storage = {
    create(args: {
        id: uint32
        ownable: Ownable2Step
        onRamps: Map<uint64, c.Address> /* = [] as map<uint64, address> */
        offRamps: Map<uint64, c.Address> /* = [] as map<uint64, address> */
        rmnRemote: RMNRemote
    }): Storage {
        return {
            $: 'Storage',
            ...args
        }
    },
    fromSlice(s: c.Slice): Storage {
        return {
            $: 'Storage',
            id: s.loadUintBig(32),
            ownable: Ownable2Step.fromSlice(s),
            onRamps: dictToMap(c.Dictionary.load<uint64, c.Address>(c.Dictionary.Keys.BigUint(64), createDictionaryValue<c.Address>(
                            (s) => s.loadAddress(),
                            (v,b) => b.storeAddress(v)
                        ), s)),
            offRamps: dictToMap(c.Dictionary.load<uint64, c.Address>(c.Dictionary.Keys.BigUint(64), createDictionaryValue<c.Address>(
                            (s) => s.loadAddress(),
                            (v,b) => b.storeAddress(v)
                        ), s)),
            rmnRemote: loadCellRef<RMNRemote>(s, RMNRemote.fromSlice),
        }
    },
    store(self: Storage, b: c.Builder): void {
        b.storeUint(self.id, 32);
        Ownable2Step.store(self.ownable, b);
        b.storeDict<uint64, c.Address>(mapToDict(self.onRamps, c.Dictionary.Keys.BigUint(64), createDictionaryValue<c.Address>(
                        (s) => s.loadAddress(),
                        (v,b) => b.storeAddress(v)
                    )), c.Dictionary.Keys.BigUint(64), createDictionaryValue<c.Address>(
            (s) => s.loadAddress(),
            (v,b) => b.storeAddress(v)
        ));
        b.storeDict<uint64, c.Address>(mapToDict(self.offRamps, c.Dictionary.Keys.BigUint(64), createDictionaryValue<c.Address>(
                        (s) => s.loadAddress(),
                        (v,b) => b.storeAddress(v)
                    )), c.Dictionary.Keys.BigUint(64), createDictionaryValue<c.Address>(
            (s) => s.loadAddress(),
            (v,b) => b.storeAddress(v)
        ));
        storeCellRef<RMNRemote>(self.rmnRemote, b, RMNRemote.store);
    },
    toCell(self: Storage): c.Cell {
        return makeCellFrom<Storage>(self, Storage.store);
    }
}

/**
 > enum Router_Error { 20 variants }
 */
export type Router_Error = bigint

export const Router_Error = {
    DestChainNotEnabled: 57100n,
    SourceChainNotEnabled: 57101n,
    SenderIsNotOffRamp: 57102n,
    OffRampNotSetForSelector: 57103n,
    OffRampAddressMismatch: 57104n,
    SubjectCursed: 57105n,
    NotOnRamp: 57106n,
    MissingTokenAmounts: 57107n,
    NoMultiTokenTransfers: 57108n,
    InsufficientFee: 57109n,
    TokenAmountMismatch: 57110n,
    ForwardPayloadIsNotCCIPSend: 57111n,
    SourceChainSelectorMismatch: 57112n,
    SenderIsNotDepositAccount: 57113n,
    SenderIsNotSenderAccount: 57114n,
    DepositAccountWalletUnavailable: 57115n,
    WithdrawExecutorMismatch: 57116n,
    SenderAccountWithdrawFailed: 57117n,
    FeePaymentsWithJettonsNotSupported: 57118n,
    UnhandledLegacyBounce: 57119n,

    fromSlice(s: c.Slice): Router_Error {
        return s.loadUintBig(16);
    },
    store(self: Router_Error, b: c.Builder): void {
        b.storeUint(self, 16);
    },
    toCell(self: Router_Error): c.Cell {
        return makeCellFrom<Router_Error>(self, Router_Error.store);
    }
}

/**
 > struct OnRampSet {
 >     destChainSelectors: SnakedCell<uint64>
 >     onRamp: address?
 > }
 */
export interface OnRampSet {
    readonly $: 'OnRampSet'
    destChainSelectors: SnakedCell<uint64>
    onRamp: c.Address | null
}

export const OnRampSet = {
    create(args: {
        destChainSelectors: SnakedCell<uint64>
        onRamp: c.Address | null
    }): OnRampSet {
        return {
            $: 'OnRampSet',
            ...args
        }
    },
    fromSlice(s: c.Slice): OnRampSet {
        return {
            $: 'OnRampSet',
            destChainSelectors: loadSnakedCellOf(s, (s) => s.loadUintBig(64)),
            onRamp: s.loadMaybeAddress(),
        }
    },
    store(self: OnRampSet, b: c.Builder): void {
        storeSnakedCellOf(self.destChainSelectors, b, (v, b) => b.storeUint(v, 64));
        b.storeAddress(self.onRamp);
    },
    toCell(self: OnRampSet): c.Cell {
        return makeCellFrom<OnRampSet>(self, OnRampSet.store);
    }
}

/**
 > struct OffRampAdded {
 >     sourceChainSelectors: SnakedCell<uint64>
 >     offRampAdded: address
 > }
 */
export interface OffRampAdded {
    readonly $: 'OffRampAdded'
    sourceChainSelectors: SnakedCell<uint64>
    offRampAdded: c.Address
}

export const OffRampAdded = {
    create(args: {
        sourceChainSelectors: SnakedCell<uint64>
        offRampAdded: c.Address
    }): OffRampAdded {
        return {
            $: 'OffRampAdded',
            ...args
        }
    },
    fromSlice(s: c.Slice): OffRampAdded {
        return {
            $: 'OffRampAdded',
            sourceChainSelectors: loadSnakedCellOf(s, (s) => s.loadUintBig(64)),
            offRampAdded: s.loadAddress(),
        }
    },
    store(self: OffRampAdded, b: c.Builder): void {
        storeSnakedCellOf(self.sourceChainSelectors, b, (v, b) => b.storeUint(v, 64));
        b.storeAddress(self.offRampAdded);
    },
    toCell(self: OffRampAdded): c.Cell {
        return makeCellFrom<OffRampAdded>(self, OffRampAdded.store);
    }
}

/**
 > struct OffRampRemoved {
 >     sourceChainSelectors: SnakedCell<uint64>
 >     offRampRemoved: address
 > }
 */
export interface OffRampRemoved {
    readonly $: 'OffRampRemoved'
    sourceChainSelectors: SnakedCell<uint64>
    offRampRemoved: c.Address
}

export const OffRampRemoved = {
    create(args: {
        sourceChainSelectors: SnakedCell<uint64>
        offRampRemoved: c.Address
    }): OffRampRemoved {
        return {
            $: 'OffRampRemoved',
            ...args
        }
    },
    fromSlice(s: c.Slice): OffRampRemoved {
        return {
            $: 'OffRampRemoved',
            sourceChainSelectors: loadSnakedCellOf(s, (s) => s.loadUintBig(64)),
            offRampRemoved: s.loadAddress(),
        }
    },
    store(self: OffRampRemoved, b: c.Builder): void {
        storeSnakedCellOf(self.sourceChainSelectors, b, (v, b) => b.storeUint(v, 64));
        b.storeAddress(self.offRampRemoved);
    },
    toCell(self: OffRampRemoved): c.Cell {
        return makeCellFrom<OffRampRemoved>(self, OffRampRemoved.store);
    }
}

/**
 > struct MessageToOffRampBounced {
 >     offRamp: address
 >     execId: uint192
 > }
 */
export interface MessageToOffRampBounced {
    readonly $: 'MessageToOffRampBounced'
    offRamp: c.Address
    execId: uint192
}

export const MessageToOffRampBounced = {
    create(args: {
        offRamp: c.Address
        execId: uint192
    }): MessageToOffRampBounced {
        return {
            $: 'MessageToOffRampBounced',
            ...args
        }
    },
    fromSlice(s: c.Slice): MessageToOffRampBounced {
        return {
            $: 'MessageToOffRampBounced',
            offRamp: s.loadAddress(),
            execId: s.loadUintBig(192),
        }
    },
    store(self: MessageToOffRampBounced, b: c.Builder): void {
        b.storeAddress(self.offRamp);
        b.storeUint(self.execId, 192);
    },
    toCell(self: MessageToOffRampBounced): c.Cell {
        return makeCellFrom<MessageToOffRampBounced>(self, MessageToOffRampBounced.store);
    }
}

/**
 > enum Router_Topic { 4 variants }
 */
export type Router_Topic = bigint

export const Router_Topic = {
    OnRampSet: 2116347870n,
    OffRampAdded: 809527137n,
    OffRampRemoved: 1557731068n,
    MessageToOffRampBounced: 1491400292n,

    fromSlice(s: c.Slice): Router_Topic {
        return s.loadUintBig(32);
    },
    store(self: Router_Topic, b: c.Builder): void {
        b.storeUint(self, 32);
    },
    toCell(self: Router_Topic): c.Cell {
        return makeCellFrom<Router_Topic>(self, Router_Topic.store);
    }
}

/**
 > type CrossChainAddress = slice
 */
export type CrossChainAddress = c.Slice

export const CrossChainAddress = {
    fromSlice(s: c.Slice): CrossChainAddress {
        return invokeCustomUnpackFromSlice<CrossChainAddress>('CrossChainAddress', s);
    },
    store(self: CrossChainAddress, b: c.Builder): void {
        invokeCustomPackToBuilder<CrossChainAddress>('CrossChainAddress', self, b);
    },
    toCell(self: CrossChainAddress): c.Cell {
        return makeCellFrom<CrossChainAddress>(self, CrossChainAddress.store);
    }
}

/**
 > struct TokenAmount {
 >     amount: coins
 >     token: address
 > }
 */
export interface TokenAmount {
    readonly $: 'TokenAmount'
    amount: coins
    token: c.Address
}

export const TokenAmount = {
    create(args: {
        amount: coins
        token: c.Address
    }): TokenAmount {
        return {
            $: 'TokenAmount',
            ...args
        }
    },
    fromSlice(s: c.Slice): TokenAmount {
        return {
            $: 'TokenAmount',
            amount: s.loadCoins(),
            token: s.loadAddress(),
        }
    },
    store(self: TokenAmount, b: c.Builder): void {
        b.storeCoins(self.amount);
        b.storeAddress(self.token);
    },
    toCell(self: TokenAmount): c.Cell {
        return makeCellFrom<TokenAmount>(self, TokenAmount.store);
    }
}

/**
 > type ExtraArgs = GenericExtraArgsV2 | SVMExtraArgsV1 | SuiExtraArgsV1
 */
export type ExtraArgs =
    | GenericExtraArgsV2
    | SVMExtraArgsV1
    | SuiExtraArgsV1

export const ExtraArgs = {
    fromSlice(s: c.Slice): ExtraArgs {
        return lookupPrefix(s, 0x181dcf10, 32) ? GenericExtraArgsV2.fromSlice(s) :
            lookupPrefix(s, 0x1f3b3aba, 32) ? SVMExtraArgsV1.fromSlice(s) :
            lookupPrefix(s, 0x21ea4ca9, 32) ? SuiExtraArgsV1.fromSlice(s) :
            throwNonePrefixMatch('ExtraArgs');
    },
    store(self: ExtraArgs, b: c.Builder): void {
        switch (self.$) {
            case 'GenericExtraArgsV2':
                GenericExtraArgsV2.store(self, b);
                break;
            case 'SVMExtraArgsV1':
                SVMExtraArgsV1.store(self, b);
                break;
            case 'SuiExtraArgsV1':
                SuiExtraArgsV1.store(self, b);
                break;
        }
    },
    toCell(self: ExtraArgs): c.Cell {
        return makeCellFrom<ExtraArgs>(self, ExtraArgs.store);
    }
}

/**
 > struct (0x181dcf10) GenericExtraArgsV2 {
 >     gasLimit: uint256?
 >     allowOutOfOrderExecution: bool
 > }
 */
export interface GenericExtraArgsV2 {
    readonly $: 'GenericExtraArgsV2'
    gasLimit: uint256 | null
    allowOutOfOrderExecution: boolean
}

export const GenericExtraArgsV2 = {
    PREFIX: 0x181dcf10,

    create(args: {
        gasLimit: uint256 | null
        allowOutOfOrderExecution: boolean
    }): GenericExtraArgsV2 {
        return {
            $: 'GenericExtraArgsV2',
            ...args
        }
    },
    fromSlice(s: c.Slice): GenericExtraArgsV2 {
        loadAndCheckPrefix32(s, 0x181dcf10, 'GenericExtraArgsV2');
        return {
            $: 'GenericExtraArgsV2',
            gasLimit: s.loadBoolean() ? s.loadUintBig(256) : null,
            allowOutOfOrderExecution: s.loadBoolean(),
        }
    },
    store(self: GenericExtraArgsV2, b: c.Builder): void {
        b.storeUint(0x181dcf10, 32);
        storeTolkNullable<uint256>(self.gasLimit, b,
            (v,b) => b.storeUint(v, 256)
        );
        b.storeBit(self.allowOutOfOrderExecution);
    },
    toCell(self: GenericExtraArgsV2): c.Cell {
        return makeCellFrom<GenericExtraArgsV2>(self, GenericExtraArgsV2.store);
    }
}

/**
 > struct (0x1f3b3aba) SVMExtraArgsV1 {
 >     computeUnits: uint32
 >     accountIsWritableBitmap: uint64
 >     allowOutOfOrderExecution: bool
 >     tokenReceiver: uint256
 >     accounts: SnakedCell<uint256>
 > }
 */
export interface SVMExtraArgsV1 {
    readonly $: 'SVMExtraArgsV1'
    computeUnits: uint32
    accountIsWritableBitmap: uint64
    allowOutOfOrderExecution: boolean
    tokenReceiver: uint256
    accounts: SnakedCell<uint256>
}

export const SVMExtraArgsV1 = {
    PREFIX: 0x1f3b3aba,

    create(args: {
        computeUnits: uint32
        accountIsWritableBitmap: uint64
        allowOutOfOrderExecution: boolean
        tokenReceiver: uint256
        accounts: SnakedCell<uint256>
    }): SVMExtraArgsV1 {
        return {
            $: 'SVMExtraArgsV1',
            ...args
        }
    },
    fromSlice(s: c.Slice): SVMExtraArgsV1 {
        loadAndCheckPrefix32(s, 0x1f3b3aba, 'SVMExtraArgsV1');
        return {
            $: 'SVMExtraArgsV1',
            computeUnits: s.loadUintBig(32),
            accountIsWritableBitmap: s.loadUintBig(64),
            allowOutOfOrderExecution: s.loadBoolean(),
            tokenReceiver: s.loadUintBig(256),
            accounts: loadSnakedCellOf(s, (s) => s.loadUintBig(256)),
        }
    },
    store(self: SVMExtraArgsV1, b: c.Builder): void {
        b.storeUint(0x1f3b3aba, 32);
        b.storeUint(self.computeUnits, 32);
        b.storeUint(self.accountIsWritableBitmap, 64);
        b.storeBit(self.allowOutOfOrderExecution);
        b.storeUint(self.tokenReceiver, 256);
        storeSnakedCellOf(self.accounts, b, (v, b) => b.storeUint(v, 256));
    },
    toCell(self: SVMExtraArgsV1): c.Cell {
        return makeCellFrom<SVMExtraArgsV1>(self, SVMExtraArgsV1.store);
    }
}

/**
 > struct (0x21ea4ca9) SuiExtraArgsV1 {
 >     gasLimit: uint256
 >     allowOutOfOrderExecution: bool
 >     tokenReceiver: uint256
 >     receiverObjectIds: SnakedCell<uint256>
 > }
 */
export interface SuiExtraArgsV1 {
    readonly $: 'SuiExtraArgsV1'
    gasLimit: uint256
    allowOutOfOrderExecution: boolean
    tokenReceiver: uint256
    receiverObjectIds: SnakedCell<uint256>
}

export const SuiExtraArgsV1 = {
    PREFIX: 0x21ea4ca9,

    create(args: {
        gasLimit: uint256
        allowOutOfOrderExecution: boolean
        tokenReceiver: uint256
        receiverObjectIds: SnakedCell<uint256>
    }): SuiExtraArgsV1 {
        return {
            $: 'SuiExtraArgsV1',
            ...args
        }
    },
    fromSlice(s: c.Slice): SuiExtraArgsV1 {
        loadAndCheckPrefix32(s, 0x21ea4ca9, 'SuiExtraArgsV1');
        return {
            $: 'SuiExtraArgsV1',
            gasLimit: s.loadUintBig(256),
            allowOutOfOrderExecution: s.loadBoolean(),
            tokenReceiver: s.loadUintBig(256),
            receiverObjectIds: loadSnakedCellOf(s, (s) => s.loadUintBig(256)),
        }
    },
    store(self: SuiExtraArgsV1, b: c.Builder): void {
        b.storeUint(0x21ea4ca9, 32);
        b.storeUint(self.gasLimit, 256);
        b.storeBit(self.allowOutOfOrderExecution);
        b.storeUint(self.tokenReceiver, 256);
        storeSnakedCellOf(self.receiverObjectIds, b, (v, b) => b.storeUint(v, 256));
    },
    toCell(self: SuiExtraArgsV1): c.Cell {
        return makeCellFrom<SuiExtraArgsV1>(self, SuiExtraArgsV1.store);
    }
}

// ————————————————————————————————————————————
//    class Router
//

interface ExtraSendOptions {
    bounce?: boolean                    // default: false
    sendMode?: SendMode                 // default: SendMode.PAY_GAS_SEPARATELY
    extraCurrencies?: c.ExtraCurrency   // default: empty dict
}

interface DeployedAddrOptions {
    workchain?: number                  // default: 0 (basechain)
    toShard?: { fixedPrefixLength: number; closeTo: c.Address }
    overrideContractCode?: c.Cell
}

function calculateDeployedAddress(code: c.Cell, data: c.Cell, options: DeployedAddrOptions): c.Address {
    const stateInitCell = beginCell().store(c.storeStateInit({
        code,
        data,
        splitDepth: options.toShard?.fixedPrefixLength,
        special: null,
        libraries: null,
    })).endCell();

    let addrHash = stateInitCell.hash();
    if (options.toShard) {
        const shardDepth = options.toShard.fixedPrefixLength;
        addrHash = beginCell()
            .storeBits(new c.BitString(options.toShard.closeTo.hash, 0, shardDepth))
            .storeBits(new c.BitString(stateInitCell.hash(), shardDepth, 256 - shardDepth))
            .endCell()
            .beginParse().loadBuffer(32);
    }

    return new c.Address(options.workchain ?? 0, addrHash);
}

export class Router implements c.Contract {
    static Errors = {
        'Router_Error.DestChainNotEnabled': 57100,
        'Router_Error.SourceChainNotEnabled': 57101,
        'Router_Error.SenderIsNotOffRamp': 57102,
        'Router_Error.OffRampNotSetForSelector': 57103,
        'Router_Error.OffRampAddressMismatch': 57104,
        'Router_Error.SubjectCursed': 57105,
        'Router_Error.NotOnRamp': 57106,
        'Router_Error.MissingTokenAmounts': 57107,
        'Router_Error.NoMultiTokenTransfers': 57108,
        'Router_Error.InsufficientFee': 57109,
        'Router_Error.TokenAmountMismatch': 57110,
        'Router_Error.ForwardPayloadIsNotCCIPSend': 57111,
        'Router_Error.SourceChainSelectorMismatch': 57112,
        'Router_Error.SenderIsNotDepositAccount': 57113,
        'Router_Error.SenderIsNotSenderAccount': 57114,
        'Router_Error.DepositAccountWalletUnavailable': 57115,
        'Router_Error.WithdrawExecutorMismatch': 57116,
        'Router_Error.SenderAccountWithdrawFailed': 57117,
        'Router_Error.FeePaymentsWithJettonsNotSupported': 57118,
        'Router_Error.UnhandledLegacyBounce': 57119,
    }

    readonly address: c.Address
    readonly init: { code: c.Cell, data: c.Cell } | undefined

    protected constructor(address: c.Address, init?: { code: c.Cell, data: c.Cell }) {
        this.address = address;
        this.init = init;
    }

    static registerCustomPackUnpack<T>(
        typeName: string,
        packToBuilderFn: CustomPackToBuilderFn<T> | null,
        unpackFromSliceFn: CustomUnpackFromSliceFn<T> | null,
    ) {
        if (customSerializersRegistry.has(typeName)) {
            throw new Error(`Custom pack/unpack for 'Router.${typeName}' already registered`);
        }
        customSerializersRegistry.set(typeName, [packToBuilderFn, unpackFromSliceFn]);
    }

    static fromAddress(address: c.Address) {
        return new Router(address);
    }

    static fromStorage(emptyStorage: {
        id: uint32
        ownable: Ownable2Step
        onRamps: Map<uint64, c.Address> /* = [] as map<uint64, address> */
        offRamps: Map<uint64, c.Address> /* = [] as map<uint64, address> */
        rmnRemote: RMNRemote
    }, deployedOptions?: DeployedAddrOptions) {
        if (!deployedOptions?.overrideContractCode) {
            throw new Error('Router.fromStorage requires deployedOptions.overrideContractCode');
        }
        const initialState = {
            code: deployedOptions.overrideContractCode,
            data: Storage.toCell(Storage.create(emptyStorage)),
        };
        const address = calculateDeployedAddress(initialState.code, initialState.data, deployedOptions ?? {});
        return new Router(address, initialState);
    }

    static createCellOfRouterCCIPSend(body: {
        queryId?: uint64
        destChainSelector: uint64
        receiver: CrossChainAddress
        data: SnakedCell<byte>
        tokenAmounts: SnakedCell<TokenAmount>
        feeToken: c.Address | null
        extraArgs: ExtraArgs
    }) {
        return Router_CCIPSend.toCell(Router_CCIPSend.create(body));
    }

    static createCellOfRouterApplyRampUpdates(body: {
        queryId?: uint64
        onRampUpdates?: OnRamps | null /* = null */
        offRampAdds?: OffRamps | null /* = null */
        offRampRemoves?: OffRamps | null /* = null */
    }) {
        return Router_ApplyRampUpdates.toCell(Router_ApplyRampUpdates.create(body));
    }

    static createCellOfRouterGetValidatedFeeV1(body: {
        ccipSend: Router_CCIPSend
        context: RemainingBitsAndRefs
    }) {
        return Router_GetValidatedFee_V1.toCell(Router_GetValidatedFee_V1.create(body));
    }

    static createCellOfRouterGetValidatedFee(body: {
        queryId?: uint64
        ccipSend: Router_CCIPSend
        context?: c.Cell | null /* = null */
    }) {
        return Router_GetValidatedFee.toCell(Router_GetValidatedFee.create(body));
    }

    static createCellOfOnRampMessageValidated(body: {
        fee: coins
        msg: Router_CCIPSend
        context: c.Cell | null
    }) {
        return OnRamp_MessageValidated.toCell(OnRamp_MessageValidated.create(body));
    }

    static createCellOfOnRampMessageValidationFailed(body: {
        errorCode: int32
        msg: Router_CCIPSend
        context: c.Cell | null
    }) {
        return OnRamp_MessageValidationFailed.toCell(OnRamp_MessageValidationFailed.create(body));
    }

    static createCellOfRouterRouteMessage(body: {
        queryId?: uint64
        message: Any2TVMMessage
        execId: ReceiveExecutionID
        receiver: c.Address
        gasLimit: coins
    }) {
        return Router_RouteMessage.toCell(Router_RouteMessage.create(body));
    }

    static createCellOfRouterWithdrawToTokenPool(body: {
        queryId?: uint64
        destChainSelector: uint64
        executor: c.Address
        withdrawRequest: Router_WithdrawRequest
    }) {
        return Router_WithdrawToTokenPool.toCell(Router_WithdrawToTokenPool.create(body));
    }

    static createCellOfRouterLockOrBurnWithdrawFailedForwardTP(body: {
        queryId?: uint64
        destChainSelector: uint64
        tokenPool: c.Address
        forwardPayload: TokenPool_LockOrBurnForwardPayload
    }) {
        return Router_LockOrBurnWithdrawFailedForwardTP.toCell(Router_LockOrBurnWithdrawFailedForwardTP.create(body));
    }

    static createCellOfRouterCCIPReceiveConfirm(body: {
        queryId?: uint64
        execId: ReceiveExecutionID
    }) {
        return Router_CCIPReceiveConfirm.toCell(Router_CCIPReceiveConfirm.create(body));
    }

    static createCellOfRouterCCIPReceiveConfirmRejectedByExecutor(body: {
        queryId?: uint64
        sourceChainSelector: uint64
        receiver: c.Address
    }) {
        return Router_CCIPReceiveConfirmRejectedByExecutor.toCell(Router_CCIPReceiveConfirmRejectedByExecutor.create(body));
    }

    static createCellOfUpgradeableUpgrade(body: {
        queryId?: uint64
        code: c.Cell
    }) {
        return Upgradeable_Upgrade.toCell(Upgradeable_Upgrade.create(body));
    }

    static createCellOfWithdrawableWithdraw(body: {
        queryId?: uint64
        destination: c.Address
        amount: coins
        reserve: coins | null
        drainAllAvailable: boolean
    }) {
        return Withdrawable_Withdraw.toCell(Withdrawable_Withdraw.create(body));
    }

    static createCellOfJettonWithdrawableWithdraw(body: {
        queryId?: uint64
        transfers: array<JettonWithdrawable_WithdrawFeeTransfer>
    }) {
        return JettonWithdrawable_Withdraw.toCell(JettonWithdrawable_Withdraw.create(body));
    }

    static createCellOfRouterRMNRemoteCurse(body: {
        queryId?: uint64
        subjects: SnakedCell<uint128>
    }) {
        return Router_RMNRemoteCurse.toCell(Router_RMNRemoteCurse.create(body));
    }

    static createCellOfRouterRMNRemoteUncurse(body: {
        queryId?: uint64
        subjects: SnakedCell<uint128>
    }) {
        return Router_RMNRemoteUncurse.toCell(Router_RMNRemoteUncurse.create(body));
    }

    static createCellOfRouterRMNAccessControlMessage(body: {
        content: AccessControl_InMessage
    }) {
        return Router_RMNAccessControlMessage.toCell(Router_RMNAccessControlMessage.create(body));
    }

    static createCellOfRouterRMNRemoteVerifyNotCursed(body: {
        queryId?: uint64
        subject: uint128
    }) {
        return Router_RMNRemoteVerifyNotCursed.toCell(Router_RMNRemoteVerifyNotCursed.create(body));
    }

    static createCellOfRouterRMNRemoteSyncOffRamps(body: {
        queryId?: uint64
    }) {
        return Router_RMNRemoteSyncOffRamps.toCell(Router_RMNRemoteSyncOffRamps.create(body));
    }

    static createCellOfRouterMessageSent(body: {
        queryId?: uint64
        messageId: uint256
        destChainSelector: uint64
        sender: c.Address
    }) {
        return Router_MessageSent.toCell(Router_MessageSent.create(body));
    }

    static createCellOfRouterMessageRejected(body: {
        queryId?: uint64
        destChainSelector: uint64
        sender: c.Address
        errorCode: int32
    }) {
        return Router_MessageRejected.toCell(Router_MessageRejected.create(body));
    }

    static createCellOfRouterLockOrBurn(body: {
        queryId?: uint64
        tokenPool: c.Address
        request: TokenPool_LockOrBurnInV1
        executorAddress: c.Address
        finalizationValue: coins
    }) {
        return Router_LockOrBurn.toCell(Router_LockOrBurn.create(body));
    }

    static createCellOfRouterRelayReleaseOrMint(body: {
        queryId?: uint64
        sourceChainSelector: uint64
        tokenPool: c.Address
        request: TokenPool_ReleaseOrMintInV1
        requestedFinalityConfig: uint32
        replyTo: c.Address
        sendExcessesTo: c.Address
    }) {
        return Router_RelayReleaseOrMint.toCell(Router_RelayReleaseOrMint.create(body));
    }

    static createCellOfRouterRMNOwnableMessage(body: {
        content: RemainingBitsAndRefs
    }) {
        return Router_RMNOwnableMessage.toCell(Router_RMNOwnableMessage.create(body));
    }

    static createCellOfRouterTokenTransferDelivered(body: {
        queryId?: uint64
        tokenPool: c.Address
        replyTo: c.Address
        transfer: TokenPool_DeliveredTransfer
    }) {
        return Router_TokenTransferDelivered.toCell(Router_TokenTransferDelivered.create(body));
    }

    static createCellOfRouterGetSenderAccount(body: {
        queryId?: uint64
        token: c.Address
        context?: c.Cell | null /* = null */
    }) {
        return Router_GetSenderAccount.toCell(Router_GetSenderAccount.create(body));
    }

    static createCellOfRouterGetReceiverAccountAddress(body: {
        queryId?: uint64
        token: c.Address
        context?: c.Cell | null /* = null */
    }) {
        return Router_GetReceiverAccountAddress.toCell(Router_GetReceiverAccountAddress.create(body));
    }

    static createCellOfDepositAccountInitialized(body: {
        queryId?: uint64
        context: c.Cell | null
    }) {
        return DepositAccount_Initialized.toCell(DepositAccount_Initialized.create(body));
    }

    static createCellOfDepositAccountWalletUnavailable(body: {
        queryId?: uint64
        context: c.Cell | null
    }) {
        return DepositAccount_WalletUnavailable.toCell(DepositAccount_WalletUnavailable.create(body));
    }

    static createCellOfDepositAccountWithdrawFailed(body: {
        queryId?: uint64
        user: c.Address
        token: c.Address
        walletAddress: c.Address
        request: DepositAccount_Withdraw
    }) {
        return DepositAccount_WithdrawFailed.toCell(DepositAccount_WithdrawFailed.create(body));
    }

    static createCellOfTransferNotificationForRecipient(body: {
        queryId?: uint64
        jettonAmount: coins
        transferInitiator: c.Address | null
        forwardPayload: ForwardPayloadRemainder
    }) {
        return TransferNotificationForRecipient.toCell(TransferNotificationForRecipient.create(body));
    }

    static createCellOfReturnExcessesBack(body: {
        queryId?: uint64
    }) {
        return ReturnExcessesBack.toCell(ReturnExcessesBack.create(body));
    }

    static createCellOfOwnable2StepTransferOwnership(body: {
        queryId?: uint64
        newOwner: c.Address
    }) {
        return Ownable2Step_TransferOwnership.toCell(Ownable2Step_TransferOwnership.create(body));
    }

    static createCellOfOwnable2StepAcceptOwnership(body: {
        queryId?: uint64
    }) {
        return Ownable2Step_AcceptOwnership.toCell(Ownable2Step_AcceptOwnership.create(body));
    }

    async sendDeploy(provider: ContractProvider, via: Sender, msgValue: coins, extraOptions?: ExtraSendOptions) {
        return provider.internal(via, {
            value: msgValue,
            body: c.Cell.EMPTY,
            ...extraOptions
        });
    }

    send(provider: ContractProvider, via: Sender, msgValue: coins, body: c.Cell, extraOptions?: ExtraSendOptions): Promise<void> {
        return provider.internal(via, {
            value: msgValue,
            body,
            ...extraOptions
        });
    }

    async sendRouterCCIPSend(provider: ContractProvider, via: Sender, msgValue: coins, body: {
        queryId?: uint64
        destChainSelector: uint64
        receiver: CrossChainAddress
        data: SnakedCell<byte>
        tokenAmounts: SnakedCell<TokenAmount>
        feeToken: c.Address | null
        extraArgs: ExtraArgs
    }, extraOptions?: ExtraSendOptions) {
        return provider.internal(via, {
            value: msgValue,
            body: Router_CCIPSend.toCell(Router_CCIPSend.create(body)),
            ...extraOptions
        });
    }

    async sendRouterApplyRampUpdates(provider: ContractProvider, via: Sender, msgValue: coins, body: {
        queryId?: uint64
        onRampUpdates?: OnRamps | null /* = null */
        offRampAdds?: OffRamps | null /* = null */
        offRampRemoves?: OffRamps | null /* = null */
    }, extraOptions?: ExtraSendOptions) {
        return provider.internal(via, {
            value: msgValue,
            body: Router_ApplyRampUpdates.toCell(Router_ApplyRampUpdates.create(body)),
            ...extraOptions
        });
    }

    async sendRouterGetValidatedFeeV1(provider: ContractProvider, via: Sender, msgValue: coins, body: {
        ccipSend: Router_CCIPSend
        context: RemainingBitsAndRefs
    }, extraOptions?: ExtraSendOptions) {
        return provider.internal(via, {
            value: msgValue,
            body: Router_GetValidatedFee_V1.toCell(Router_GetValidatedFee_V1.create(body)),
            ...extraOptions
        });
    }

    async sendRouterGetValidatedFee(provider: ContractProvider, via: Sender, msgValue: coins, body: {
        queryId?: uint64
        ccipSend: Router_CCIPSend
        context?: c.Cell | null /* = null */
    }, extraOptions?: ExtraSendOptions) {
        return provider.internal(via, {
            value: msgValue,
            body: Router_GetValidatedFee.toCell(Router_GetValidatedFee.create(body)),
            ...extraOptions
        });
    }

    async sendOnRampMessageValidated(provider: ContractProvider, via: Sender, msgValue: coins, body: {
        fee: coins
        msg: Router_CCIPSend
        context: c.Cell | null
    }, extraOptions?: ExtraSendOptions) {
        return provider.internal(via, {
            value: msgValue,
            body: OnRamp_MessageValidated.toCell(OnRamp_MessageValidated.create(body)),
            ...extraOptions
        });
    }

    async sendOnRampMessageValidationFailed(provider: ContractProvider, via: Sender, msgValue: coins, body: {
        errorCode: int32
        msg: Router_CCIPSend
        context: c.Cell | null
    }, extraOptions?: ExtraSendOptions) {
        return provider.internal(via, {
            value: msgValue,
            body: OnRamp_MessageValidationFailed.toCell(OnRamp_MessageValidationFailed.create(body)),
            ...extraOptions
        });
    }

    async sendRouterRouteMessage(provider: ContractProvider, via: Sender, msgValue: coins, body: {
        queryId?: uint64
        message: Any2TVMMessage
        execId: ReceiveExecutionID
        receiver: c.Address
        gasLimit: coins
    }, extraOptions?: ExtraSendOptions) {
        return provider.internal(via, {
            value: msgValue,
            body: Router_RouteMessage.toCell(Router_RouteMessage.create(body)),
            ...extraOptions
        });
    }

    async sendRouterWithdrawToTokenPool(provider: ContractProvider, via: Sender, msgValue: coins, body: {
        queryId?: uint64
        destChainSelector: uint64
        executor: c.Address
        withdrawRequest: Router_WithdrawRequest
    }, extraOptions?: ExtraSendOptions) {
        return provider.internal(via, {
            value: msgValue,
            body: Router_WithdrawToTokenPool.toCell(Router_WithdrawToTokenPool.create(body)),
            ...extraOptions
        });
    }

    async sendRouterLockOrBurnWithdrawFailedForwardTP(provider: ContractProvider, via: Sender, msgValue: coins, body: {
        queryId?: uint64
        destChainSelector: uint64
        tokenPool: c.Address
        forwardPayload: TokenPool_LockOrBurnForwardPayload
    }, extraOptions?: ExtraSendOptions) {
        return provider.internal(via, {
            value: msgValue,
            body: Router_LockOrBurnWithdrawFailedForwardTP.toCell(Router_LockOrBurnWithdrawFailedForwardTP.create(body)),
            ...extraOptions
        });
    }

    async sendRouterCCIPReceiveConfirm(provider: ContractProvider, via: Sender, msgValue: coins, body: {
        queryId?: uint64
        execId: ReceiveExecutionID
    }, extraOptions?: ExtraSendOptions) {
        return provider.internal(via, {
            value: msgValue,
            body: Router_CCIPReceiveConfirm.toCell(Router_CCIPReceiveConfirm.create(body)),
            ...extraOptions
        });
    }

    async sendRouterCCIPReceiveConfirmRejectedByExecutor(provider: ContractProvider, via: Sender, msgValue: coins, body: {
        queryId?: uint64
        sourceChainSelector: uint64
        receiver: c.Address
    }, extraOptions?: ExtraSendOptions) {
        return provider.internal(via, {
            value: msgValue,
            body: Router_CCIPReceiveConfirmRejectedByExecutor.toCell(Router_CCIPReceiveConfirmRejectedByExecutor.create(body)),
            ...extraOptions
        });
    }

    async sendUpgradeableUpgrade(provider: ContractProvider, via: Sender, msgValue: coins, body: {
        queryId?: uint64
        code: c.Cell
    }, extraOptions?: ExtraSendOptions) {
        return provider.internal(via, {
            value: msgValue,
            body: Upgradeable_Upgrade.toCell(Upgradeable_Upgrade.create(body)),
            ...extraOptions
        });
    }

    async sendWithdrawableWithdraw(provider: ContractProvider, via: Sender, msgValue: coins, body: {
        queryId?: uint64
        destination: c.Address
        amount: coins
        reserve: coins | null
        drainAllAvailable: boolean
    }, extraOptions?: ExtraSendOptions) {
        return provider.internal(via, {
            value: msgValue,
            body: Withdrawable_Withdraw.toCell(Withdrawable_Withdraw.create(body)),
            ...extraOptions
        });
    }

    async sendJettonWithdrawableWithdraw(provider: ContractProvider, via: Sender, msgValue: coins, body: {
        queryId?: uint64
        transfers: array<JettonWithdrawable_WithdrawFeeTransfer>
    }, extraOptions?: ExtraSendOptions) {
        return provider.internal(via, {
            value: msgValue,
            body: JettonWithdrawable_Withdraw.toCell(JettonWithdrawable_Withdraw.create(body)),
            ...extraOptions
        });
    }

    async sendRouterRMNRemoteCurse(provider: ContractProvider, via: Sender, msgValue: coins, body: {
        queryId?: uint64
        subjects: SnakedCell<uint128>
    }, extraOptions?: ExtraSendOptions) {
        return provider.internal(via, {
            value: msgValue,
            body: Router_RMNRemoteCurse.toCell(Router_RMNRemoteCurse.create(body)),
            ...extraOptions
        });
    }

    async sendRouterRMNRemoteUncurse(provider: ContractProvider, via: Sender, msgValue: coins, body: {
        queryId?: uint64
        subjects: SnakedCell<uint128>
    }, extraOptions?: ExtraSendOptions) {
        return provider.internal(via, {
            value: msgValue,
            body: Router_RMNRemoteUncurse.toCell(Router_RMNRemoteUncurse.create(body)),
            ...extraOptions
        });
    }

    async sendRouterRMNAccessControlMessage(provider: ContractProvider, via: Sender, msgValue: coins, body: {
        content: AccessControl_InMessage
    }, extraOptions?: ExtraSendOptions) {
        return provider.internal(via, {
            value: msgValue,
            body: Router_RMNAccessControlMessage.toCell(Router_RMNAccessControlMessage.create(body)),
            ...extraOptions
        });
    }

    async sendRouterRMNRemoteVerifyNotCursed(provider: ContractProvider, via: Sender, msgValue: coins, body: {
        queryId?: uint64
        subject: uint128
    }, extraOptions?: ExtraSendOptions) {
        return provider.internal(via, {
            value: msgValue,
            body: Router_RMNRemoteVerifyNotCursed.toCell(Router_RMNRemoteVerifyNotCursed.create(body)),
            ...extraOptions
        });
    }

    async sendRouterRMNRemoteSyncOffRamps(provider: ContractProvider, via: Sender, msgValue: coins, body: {
        queryId?: uint64
    }, extraOptions?: ExtraSendOptions) {
        return provider.internal(via, {
            value: msgValue,
            body: Router_RMNRemoteSyncOffRamps.toCell(Router_RMNRemoteSyncOffRamps.create(body)),
            ...extraOptions
        });
    }

    async sendRouterMessageSent(provider: ContractProvider, via: Sender, msgValue: coins, body: {
        queryId?: uint64
        messageId: uint256
        destChainSelector: uint64
        sender: c.Address
    }, extraOptions?: ExtraSendOptions) {
        return provider.internal(via, {
            value: msgValue,
            body: Router_MessageSent.toCell(Router_MessageSent.create(body)),
            ...extraOptions
        });
    }

    async sendRouterMessageRejected(provider: ContractProvider, via: Sender, msgValue: coins, body: {
        queryId?: uint64
        destChainSelector: uint64
        sender: c.Address
        errorCode: int32
    }, extraOptions?: ExtraSendOptions) {
        return provider.internal(via, {
            value: msgValue,
            body: Router_MessageRejected.toCell(Router_MessageRejected.create(body)),
            ...extraOptions
        });
    }

    async sendRouterLockOrBurn(provider: ContractProvider, via: Sender, msgValue: coins, body: {
        queryId?: uint64
        tokenPool: c.Address
        request: TokenPool_LockOrBurnInV1
        executorAddress: c.Address
        finalizationValue: coins
    }, extraOptions?: ExtraSendOptions) {
        return provider.internal(via, {
            value: msgValue,
            body: Router_LockOrBurn.toCell(Router_LockOrBurn.create(body)),
            ...extraOptions
        });
    }

    async sendRouterRelayReleaseOrMint(provider: ContractProvider, via: Sender, msgValue: coins, body: {
        queryId?: uint64
        sourceChainSelector: uint64
        tokenPool: c.Address
        request: TokenPool_ReleaseOrMintInV1
        requestedFinalityConfig: uint32
        replyTo: c.Address
        sendExcessesTo: c.Address
    }, extraOptions?: ExtraSendOptions) {
        return provider.internal(via, {
            value: msgValue,
            body: Router_RelayReleaseOrMint.toCell(Router_RelayReleaseOrMint.create(body)),
            ...extraOptions
        });
    }

    async sendRouterRMNOwnableMessage(provider: ContractProvider, via: Sender, msgValue: coins, body: {
        content: RemainingBitsAndRefs
    }, extraOptions?: ExtraSendOptions) {
        return provider.internal(via, {
            value: msgValue,
            body: Router_RMNOwnableMessage.toCell(Router_RMNOwnableMessage.create(body)),
            ...extraOptions
        });
    }

    async sendRouterTokenTransferDelivered(provider: ContractProvider, via: Sender, msgValue: coins, body: {
        queryId?: uint64
        tokenPool: c.Address
        replyTo: c.Address
        transfer: TokenPool_DeliveredTransfer
    }, extraOptions?: ExtraSendOptions) {
        return provider.internal(via, {
            value: msgValue,
            body: Router_TokenTransferDelivered.toCell(Router_TokenTransferDelivered.create(body)),
            ...extraOptions
        });
    }

    async sendRouterGetSenderAccount(provider: ContractProvider, via: Sender, msgValue: coins, body: {
        queryId?: uint64
        token: c.Address
        context?: c.Cell | null /* = null */
    }, extraOptions?: ExtraSendOptions) {
        return provider.internal(via, {
            value: msgValue,
            body: Router_GetSenderAccount.toCell(Router_GetSenderAccount.create(body)),
            ...extraOptions
        });
    }

    async sendRouterGetReceiverAccountAddress(provider: ContractProvider, via: Sender, msgValue: coins, body: {
        queryId?: uint64
        token: c.Address
        context?: c.Cell | null /* = null */
    }, extraOptions?: ExtraSendOptions) {
        return provider.internal(via, {
            value: msgValue,
            body: Router_GetReceiverAccountAddress.toCell(Router_GetReceiverAccountAddress.create(body)),
            ...extraOptions
        });
    }

    async sendDepositAccountInitialized(provider: ContractProvider, via: Sender, msgValue: coins, body: {
        queryId?: uint64
        context: c.Cell | null
    }, extraOptions?: ExtraSendOptions) {
        return provider.internal(via, {
            value: msgValue,
            body: DepositAccount_Initialized.toCell(DepositAccount_Initialized.create(body)),
            ...extraOptions
        });
    }

    async sendDepositAccountWalletUnavailable(provider: ContractProvider, via: Sender, msgValue: coins, body: {
        queryId?: uint64
        context: c.Cell | null
    }, extraOptions?: ExtraSendOptions) {
        return provider.internal(via, {
            value: msgValue,
            body: DepositAccount_WalletUnavailable.toCell(DepositAccount_WalletUnavailable.create(body)),
            ...extraOptions
        });
    }

    async sendDepositAccountWithdrawFailed(provider: ContractProvider, via: Sender, msgValue: coins, body: {
        queryId?: uint64
        user: c.Address
        token: c.Address
        walletAddress: c.Address
        request: DepositAccount_Withdraw
    }, extraOptions?: ExtraSendOptions) {
        return provider.internal(via, {
            value: msgValue,
            body: DepositAccount_WithdrawFailed.toCell(DepositAccount_WithdrawFailed.create(body)),
            ...extraOptions
        });
    }

    async sendTransferNotificationForRecipient(provider: ContractProvider, via: Sender, msgValue: coins, body: {
        queryId?: uint64
        jettonAmount: coins
        transferInitiator: c.Address | null
        forwardPayload: ForwardPayloadRemainder
    }, extraOptions?: ExtraSendOptions) {
        return provider.internal(via, {
            value: msgValue,
            body: TransferNotificationForRecipient.toCell(TransferNotificationForRecipient.create(body)),
            ...extraOptions
        });
    }

    async sendReturnExcessesBack(provider: ContractProvider, via: Sender, msgValue: coins, body: {
        queryId?: uint64
    }, extraOptions?: ExtraSendOptions) {
        return provider.internal(via, {
            value: msgValue,
            body: ReturnExcessesBack.toCell(ReturnExcessesBack.create(body)),
            ...extraOptions
        });
    }

    async sendOwnable2StepTransferOwnership(provider: ContractProvider, via: Sender, msgValue: coins, body: {
        queryId?: uint64
        newOwner: c.Address
    }, extraOptions?: ExtraSendOptions) {
        return provider.internal(via, {
            value: msgValue,
            body: Ownable2Step_TransferOwnership.toCell(Ownable2Step_TransferOwnership.create(body)),
            ...extraOptions
        });
    }

    async sendOwnable2StepAcceptOwnership(provider: ContractProvider, via: Sender, msgValue: coins, body: {
        queryId?: uint64
    }, extraOptions?: ExtraSendOptions) {
        return provider.internal(via, {
            value: msgValue,
            body: Ownable2Step_AcceptOwnership.toCell(Ownable2Step_AcceptOwnership.create(body)),
            ...extraOptions
        });
    }

    async getSenderAccountAddress(provider: ContractProvider, user: c.Address, token: c.Address): Promise<c.Address> {
        const r = StackReader.fromGetMethod(1, await provider.get('senderAccountAddress', [
            { type: 'slice', cell: makeCellFrom<c.Address>(user,
                (v,b) => b.storeAddress(v)
            ) },
            { type: 'slice', cell: makeCellFrom<c.Address>(token,
                (v,b) => b.storeAddress(v)
            ) },
        ]));
        return r.readSlice().loadAddress();
    }

    async getVerifyNotCursed(provider: ContractProvider, subject: uint128): Promise<boolean> {
        const r = StackReader.fromGetMethod(1, await provider.get('verifyNotCursed', [
            { type: 'int', value: subject },
        ]));
        return r.readBoolean();
    }

    async getCursedSubjects(provider: ContractProvider): Promise<lisp_list<uint128>> {
        const r = StackReader.fromGetMethod(1, await provider.get('cursedSubjects', []));
        return r.readLispListOf<uint128>(
            (r) => r.readBigInt()
        );
    }

    async getRmnUpdateCursedSubjectsFee(provider: ContractProvider): Promise<coins> {
        const r = StackReader.fromGetMethod(1, await provider.get('rmn_updateCursedSubjectsFee', []));
        return r.readBigInt();
    }

    async getOwner(provider: ContractProvider): Promise<c.Address> {
        const r = StackReader.fromGetMethod(1, await provider.get('owner', []));
        return r.readSlice().loadAddress();
    }

    async getPendingOwner(provider: ContractProvider): Promise<c.Address | null> {
        const r = StackReader.fromGetMethod(1, await provider.get('pendingOwner', []));
        return r.readNullable<c.Address>(
            (r) => r.readSlice().loadAddress()
        );
    }

    async getRmnOwner(provider: ContractProvider): Promise<c.Address> {
        const r = StackReader.fromGetMethod(1, await provider.get('rmn_owner', []));
        return r.readSlice().loadAddress();
    }

    async getRmnPendingOwner(provider: ContractProvider): Promise<c.Address | null> {
        const r = StackReader.fromGetMethod(1, await provider.get('rmn_pendingOwner', []));
        return r.readNullable<c.Address>(
            (r) => r.readSlice().loadAddress()
        );
    }

    async getRmnHasRole(provider: ContractProvider, role: uint256, account: c.Address): Promise<boolean> {
        const r = StackReader.fromGetMethod(1, await provider.get('rmn_hasRole', [
            { type: 'int', value: role },
            { type: 'slice', cell: makeCellFrom<c.Address>(account,
                (v,b) => b.storeAddress(v)
            ) },
        ]));
        return r.readBoolean();
    }

    async getRmnGetRoleAdmin(provider: ContractProvider, role: uint256): Promise<uint256> {
        const r = StackReader.fromGetMethod(1, await provider.get('rmn_getRoleAdmin', [
            { type: 'int', value: role },
        ]));
        return r.readBigInt();
    }

    async getRmnCanCurse(provider: ContractProvider, account: c.Address): Promise<boolean> {
        const r = StackReader.fromGetMethod(1, await provider.get('rmn_canCurse', [
            { type: 'slice', cell: makeCellFrom<c.Address>(account,
                (v,b) => b.storeAddress(v)
            ) },
        ]));
        return r.readBoolean();
    }

    async getRmnCanUncurse(provider: ContractProvider, account: c.Address): Promise<boolean> {
        const r = StackReader.fromGetMethod(1, await provider.get('rmn_canUncurse', [
            { type: 'slice', cell: makeCellFrom<c.Address>(account,
                (v,b) => b.storeAddress(v)
            ) },
        ]));
        return r.readBoolean();
    }

    async getTypeAndVersion(provider: ContractProvider): Promise<[
        c.Slice,
        c.Slice,
    ]> {
        const r = StackReader.fromGetMethod(2, await provider.get('typeAndVersion', []));
        return [
            r.readSlice(),
            r.readSlice(),
        ];
    }

    async getFacilityId(provider: ContractProvider): Promise<uint16> {
        const r = StackReader.fromGetMethod(1, await provider.get('facilityId', []));
        return r.readBigInt();
    }

    async getErrorCode(provider: ContractProvider, local: uint16): Promise<uint16> {
        const r = StackReader.fromGetMethod(1, await provider.get('errorCode', [
            { type: 'int', value: local },
        ]));
        return r.readBigInt();
    }

    async getOnRamp(provider: ContractProvider, destChainSelector: uint64): Promise<c.Address> {
        const r = StackReader.fromGetMethod(1, await provider.get('onRamp', [
            { type: 'int', value: destChainSelector },
        ]));
        return r.readSlice().loadAddress();
    }

    async getOffRamp(provider: ContractProvider, sourceChainSelector: uint64): Promise<c.Address> {
        const r = StackReader.fromGetMethod(1, await provider.get('offRamp', [
            { type: 'int', value: sourceChainSelector },
        ]));
        return r.readSlice().loadAddress();
    }

    async getOnRamps(provider: ContractProvider): Promise<lisp_list<Ramp>> {
        const r = StackReader.fromGetMethod(1, await provider.get('onRamps', []));
        return r.readLispListOf<Ramp>(
            (r) => r.readTuple<Ramp>(2,
                (r) => ({
                    $: 'Ramp',
                    chainSelector: r.readBigInt(),
                    ramp: r.readSlice().loadAddress(),
                })
            )
        );
    }

    async getOffRamps(provider: ContractProvider): Promise<lisp_list<Ramp>> {
        const r = StackReader.fromGetMethod(1, await provider.get('offRamps', []));
        return r.readLispListOf<Ramp>(
            (r) => r.readTuple<Ramp>(2,
                (r) => ({
                    $: 'Ramp',
                    chainSelector: r.readBigInt(),
                    ramp: r.readSlice().loadAddress(),
                })
            )
        );
    }

    async getDestChainSelectors(provider: ContractProvider): Promise<lisp_list<uint64>> {
        const r = StackReader.fromGetMethod(1, await provider.get('destChainSelectors', []));
        return r.readLispListOf<uint64>(
            (r) => r.readBigInt()
        );
    }

    async getReceiverAccountAddress(provider: ContractProvider, receiver: c.Address, token: c.Address): Promise<c.Address> {
        const r = StackReader.fromGetMethod(1, await provider.get('receiverAccountAddress', [
            { type: 'slice', cell: makeCellFrom<c.Address>(receiver,
                (v,b) => b.storeAddress(v)
            ) },
            { type: 'slice', cell: makeCellFrom<c.Address>(token,
                (v,b) => b.storeAddress(v)
            ) },
        ]));
        return r.readSlice().loadAddress();
    }

    async getReserve(provider: ContractProvider): Promise<coins> {
        const r = StackReader.fromGetMethod(1, await provider.get('reserve', []));
        return r.readBigInt();
    }
}
