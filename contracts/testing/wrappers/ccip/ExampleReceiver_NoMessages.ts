// AUTO-GENERATED, do not edit
// It's a TypeScript wrapper for a ExampleReceiverNoMessages contract in Tolk.
/* eslint-disable */

import * as c from '@ton/core';
import { beginCell, ContractProvider, Sender, SendMode } from '@ton/core';

// ————————————————————————————————————————————
//   predefined types and functions
//

type array<T> = T[]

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
        throw new Error(`Custom packToBuilder/unpackFromSlice was not registered for type 'ExampleReceiverNoMessages.${typeName}'.\n(in Tolk code, they have custom logic \`fun ${typeName}__packToBuilder\`)\nSteps to fix:\n1) in your code, create and implement\n > function ${typeName}__packToBuilder(self: ${typeName}, b: Builder): void { ... }\n > function ${typeName}__unpackFromSlice(s: Slice): ${typeName} { ... }\n2) register them in advance by calling\n > ExampleReceiverNoMessages.registerCustomPackUnpack('${typeName}', ${typeName}__packToBuilder, ${typeName}__unpackFromSlice);`);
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
type uint192 = bigint
type uint256 = bigint

type varuint32 = bigint

/**
 > type ExtraCurrenciesMap = map<int32, varuint32>
 */
export type ExtraCurrenciesMap = Map<int32, varuint32>

export const ExtraCurrenciesMap = {
    fromSlice(s: c.Slice): ExtraCurrenciesMap {
        return dictToMap(c.Dictionary.load<int32, varuint32>(c.Dictionary.Keys.BigInt(32), createDictionaryValue<varuint32>(
                    (s) => s.loadVarUintBig(5),
                    (v,b) => b.storeVarUint(v, 5)
                ), s));
    },
    store(self: ExtraCurrenciesMap, b: c.Builder): void {
        b.storeDict<int32, varuint32>(mapToDict(self, c.Dictionary.Keys.BigInt(32), createDictionaryValue<varuint32>(
                        (s) => s.loadVarUintBig(5),
                        (v,b) => b.storeVarUint(v, 5)
                    )), c.Dictionary.Keys.BigInt(32), createDictionaryValue<varuint32>(
            (s) => s.loadVarUintBig(5),
            (v,b) => b.storeVarUint(v, 5)
        ));
    },
    toCell(self: ExtraCurrenciesMap): c.Cell {
        return makeCellFrom<ExtraCurrenciesMap>(self, ExtraCurrenciesMap.store);
    }
}

/**
 > struct (0xfffffffe) RichBounceBody {
 >     originalBody: cell
 >     originalInfo: Cell<RichBounceOriginalMsgInfo>
 >     bouncedByPhase: uint8
 >     exitCode: int32
 >     computePhase: RichBounceComputePhaseInfo?
 > }
 */
export interface RichBounceBody {
    readonly $: 'RichBounceBody'
    originalBody: c.Cell
    originalInfo: RichBounceOriginalMsgInfo
    bouncedByPhase: uint8
    exitCode: int32
    computePhase: RichBounceComputePhaseInfo | null
}

export const RichBounceBody = {
    PREFIX: 0xfffffffe,

    create(args: {
        originalBody: c.Cell
        originalInfo: RichBounceOriginalMsgInfo
        bouncedByPhase: uint8
        exitCode: int32
        computePhase: RichBounceComputePhaseInfo | null
    }): RichBounceBody {
        return {
            $: 'RichBounceBody',
            ...args
        }
    },
    fromSlice(s: c.Slice): RichBounceBody {
        loadAndCheckPrefix32(s, 0xfffffffe, 'RichBounceBody');
        return {
            $: 'RichBounceBody',
            originalBody: s.loadRef(),
            originalInfo: loadCellRef<RichBounceOriginalMsgInfo>(s, RichBounceOriginalMsgInfo.fromSlice),
            bouncedByPhase: s.loadUintBig(8),
            exitCode: s.loadIntBig(32),
            computePhase: s.loadBoolean() ? RichBounceComputePhaseInfo.fromSlice(s) : null,
        }
    },
    store(self: RichBounceBody, b: c.Builder): void {
        b.storeUint(0xfffffffe, 32);
        b.storeRef(self.originalBody);
        storeCellRef<RichBounceOriginalMsgInfo>(self.originalInfo, b, RichBounceOriginalMsgInfo.store);
        b.storeUint(self.bouncedByPhase, 8);
        b.storeInt(self.exitCode, 32);
        storeTolkNullable<RichBounceComputePhaseInfo>(self.computePhase, b, RichBounceComputePhaseInfo.store);
    },
    toCell(self: RichBounceBody): c.Cell {
        return makeCellFrom<RichBounceBody>(self, RichBounceBody.store);
    }
}

/**
 > struct RichBounceComputePhaseInfo {
 >     gasUsed: uint32
 >     vmSteps: uint32
 > }
 */
export interface RichBounceComputePhaseInfo {
    readonly $: 'RichBounceComputePhaseInfo'
    gasUsed: uint32
    vmSteps: uint32
}

export const RichBounceComputePhaseInfo = {
    create(args: {
        gasUsed: uint32
        vmSteps: uint32
    }): RichBounceComputePhaseInfo {
        return {
            $: 'RichBounceComputePhaseInfo',
            ...args
        }
    },
    fromSlice(s: c.Slice): RichBounceComputePhaseInfo {
        return {
            $: 'RichBounceComputePhaseInfo',
            gasUsed: s.loadUintBig(32),
            vmSteps: s.loadUintBig(32),
        }
    },
    store(self: RichBounceComputePhaseInfo, b: c.Builder): void {
        b.storeUint(self.gasUsed, 32);
        b.storeUint(self.vmSteps, 32);
    },
    toCell(self: RichBounceComputePhaseInfo): c.Cell {
        return makeCellFrom<RichBounceComputePhaseInfo>(self, RichBounceComputePhaseInfo.store);
    }
}

/**
 > struct RichBounceOriginalMsgInfo {
 >     valueCoins: coins
 >     valueExtra: ExtraCurrenciesMap
 >     createdLt: uint64
 >     createdAt: uint32
 > }
 */
export interface RichBounceOriginalMsgInfo {
    readonly $: 'RichBounceOriginalMsgInfo'
    valueCoins: coins
    valueExtra: ExtraCurrenciesMap
    createdLt: uint64
    createdAt: uint32
}

export const RichBounceOriginalMsgInfo = {
    create(args: {
        valueCoins: coins
        valueExtra: ExtraCurrenciesMap
        createdLt: uint64
        createdAt: uint32
    }): RichBounceOriginalMsgInfo {
        return {
            $: 'RichBounceOriginalMsgInfo',
            ...args
        }
    },
    fromSlice(s: c.Slice): RichBounceOriginalMsgInfo {
        return {
            $: 'RichBounceOriginalMsgInfo',
            valueCoins: s.loadCoins(),
            valueExtra: ExtraCurrenciesMap.fromSlice(s),
            createdLt: s.loadUintBig(64),
            createdAt: s.loadUintBig(32),
        }
    },
    store(self: RichBounceOriginalMsgInfo, b: c.Builder): void {
        b.storeCoins(self.valueCoins);
        ExtraCurrenciesMap.store(self.valueExtra, b);
        b.storeUint(self.createdLt, 64);
        b.storeUint(self.createdAt, 32);
    },
    toCell(self: RichBounceOriginalMsgInfo): c.Cell {
        return makeCellFrom<RichBounceOriginalMsgInfo>(self, RichBounceOriginalMsgInfo.store);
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
 > struct Storage {
 >     id: uint32
 >     router: address
 >     behavior: TestReceiver_Behavior
 > }
 */
export interface Storage {
    readonly $: 'Storage'
    id: uint32
    router: c.Address
    behavior: TestReceiver_Behavior
}

export const Storage = {
    create(args: {
        id: uint32
        router: c.Address
        behavior: TestReceiver_Behavior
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
            router: s.loadAddress(),
            behavior: TestReceiver_Behavior.fromSlice(s),
        }
    },
    store(self: Storage, b: c.Builder): void {
        b.storeUint(self.id, 32);
        b.storeAddress(self.router);
        TestReceiver_Behavior.store(self.behavior, b);
    },
    toCell(self: Storage): c.Cell {
        return makeCellFrom<Storage>(self, Storage.store);
    }
}

/**
 > enum TestReceiver_Behavior { 2 variants }
 */
export type TestReceiver_Behavior = bigint

export const TestReceiver_Behavior = {
    Accept: 0n,
    ConsumeAllGas: 1n,

    fromSlice(s: c.Slice): TestReceiver_Behavior {
        return s.loadUintBig(8);
    },
    store(self: TestReceiver_Behavior, b: c.Builder): void {
        b.storeUint(self, 8);
    },
    toCell(self: TestReceiver_Behavior): c.Cell {
        return makeCellFrom<TestReceiver_Behavior>(self, TestReceiver_Behavior.store);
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

// ————————————————————————————————————————————
//    class ExampleReceiverNoMessages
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

export class ExampleReceiverNoMessages implements c.Contract {
    static Errors = {
        'Receiver_Error.Unauthorized': 5400,
        'Receiver_Error.LowValue': 5401,
        'Receiver_Error.InvalidSendMode': 5402,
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
            throw new Error(`Custom pack/unpack for 'ExampleReceiverNoMessages.${typeName}' already registered`);
        }
        customSerializersRegistry.set(typeName, [packToBuilderFn, unpackFromSliceFn]);
    }

    static fromAddress(address: c.Address) {
        return new ExampleReceiverNoMessages(address);
    }

    static fromStorage(emptyStorage: {
        id: uint32
        router: c.Address
        behavior: TestReceiver_Behavior
    }, deployedOptions?: DeployedAddrOptions) {
        if (!deployedOptions?.overrideContractCode) {
            throw new Error('ExampleReceiverNoMessages.fromStorage requires deployedOptions.overrideContractCode');
        }
        const initialState = {
            code: deployedOptions.overrideContractCode,
            data: Storage.toCell(Storage.create(emptyStorage)),
        };
        const address = calculateDeployedAddress(initialState.code, initialState.data, deployedOptions ?? {});
        return new ExampleReceiverNoMessages(address, initialState);
    }

    static createCellOfReceiverCCIPReceiveV2(body: {
        execId: uint192
        queryId?: uint64
        responseValue: coins
        message: Any2TVMMessage
        receiverAccounts: array<c.Address>
    }) {
        return Receiver_CCIPReceiveV2.toCell(Receiver_CCIPReceiveV2.create(body));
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

    async sendReceiverCCIPReceiveV2(provider: ContractProvider, via: Sender, msgValue: coins, body: {
        execId: uint192
        queryId?: uint64
        responseValue: coins
        message: Any2TVMMessage
        receiverAccounts: array<c.Address>
    }, extraOptions?: ExtraSendOptions) {
        return provider.internal(via, {
            value: msgValue,
            body: Receiver_CCIPReceiveV2.toCell(Receiver_CCIPReceiveV2.create(body)),
            ...extraOptions
        });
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
}
