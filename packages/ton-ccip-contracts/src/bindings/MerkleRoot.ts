// AUTO-GENERATED, do not edit
// It's a TypeScript wrapper for a MerkleRoot contract in Tolk.
/* eslint-disable */

import * as c from '@ton/core';
import { beginCell, ContractProvider, Sender, SendMode } from '@ton/core';

// ————————————————————————————————————————————
//   predefined types and functions
//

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

function storeTolkNullable<T>(v: T | null, b: c.Builder, storeFn_T: StoreCallback<T>): void {
    if (v === null) {
        b.storeUint(0, 1);
    } else {
        b.storeUint(1, 1);
        storeFn_T(v, b);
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
        throw new Error(`Custom packToBuilder/unpackFromSlice was not registered for type 'MerkleRoot.${typeName}'.\n(in Tolk code, they have custom logic \`fun ${typeName}__packToBuilder\`)\nSteps to fix:\n1) in your code, create and implement\n > function ${typeName}__packToBuilder(self: ${typeName}, b: Builder): void { ... }\n > function ${typeName}__unpackFromSlice(s: Slice): ${typeName} { ... }\n2) register them in advance by calling\n > MerkleRoot.registerCustomPackUnpack('${typeName}', ${typeName}__packToBuilder, ${typeName}__unpackFromSlice);`);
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

type uint8 = bigint
type uint16 = bigint
type uint32 = bigint
type uint64 = bigint
type uint128 = bigint
type uint256 = bigint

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
 > struct RampMessageHeader {
 >     messageId: uint256
 >     sourceChainSelector: uint64
 >     destChainSelector: uint64
 >     sequenceNumber: uint64
 >     nonce: uint64
 > }
 */
export interface RampMessageHeader {
    readonly $: 'RampMessageHeader'
    messageId: uint256
    sourceChainSelector: uint64
    destChainSelector: uint64
    sequenceNumber: uint64
    nonce: uint64
}

export const RampMessageHeader = {
    create(args: {
        messageId: uint256
        sourceChainSelector: uint64
        destChainSelector: uint64
        sequenceNumber: uint64
        nonce: uint64
    }): RampMessageHeader {
        return {
            $: 'RampMessageHeader',
            ...args
        }
    },
    fromSlice(s: c.Slice): RampMessageHeader {
        return {
            $: 'RampMessageHeader',
            messageId: s.loadUintBig(256),
            sourceChainSelector: s.loadUintBig(64),
            destChainSelector: s.loadUintBig(64),
            sequenceNumber: s.loadUintBig(64),
            nonce: s.loadUintBig(64),
        }
    },
    store(self: RampMessageHeader, b: c.Builder): void {
        b.storeUint(self.messageId, 256);
        b.storeUint(self.sourceChainSelector, 64);
        b.storeUint(self.destChainSelector, 64);
        b.storeUint(self.sequenceNumber, 64);
        b.storeUint(self.nonce, 64);
    },
    toCell(self: RampMessageHeader): c.Cell {
        return makeCellFrom<RampMessageHeader>(self, RampMessageHeader.store);
    }
}

/**
 > struct RampMessageRef {
 >     messageId: uint256
 >     sourceChainSelector: uint64
 >     sequenceNumber: uint64
 > }
 */
export interface RampMessageRef {
    readonly $: 'RampMessageRef'
    messageId: uint256
    sourceChainSelector: uint64
    sequenceNumber: uint64
}

export const RampMessageRef = {
    create(args: {
        messageId: uint256
        sourceChainSelector: uint64
        sequenceNumber: uint64
    }): RampMessageRef {
        return {
            $: 'RampMessageRef',
            ...args
        }
    },
    fromSlice(s: c.Slice): RampMessageRef {
        return {
            $: 'RampMessageRef',
            messageId: s.loadUintBig(256),
            sourceChainSelector: s.loadUintBig(64),
            sequenceNumber: s.loadUintBig(64),
        }
    },
    store(self: RampMessageRef, b: c.Builder): void {
        b.storeUint(self.messageId, 256);
        b.storeUint(self.sourceChainSelector, 64);
        b.storeUint(self.sequenceNumber, 64);
    },
    toCell(self: RampMessageRef): c.Cell {
        return makeCellFrom<RampMessageRef>(self, RampMessageRef.store);
    }
}

/**
 > struct (0xc73d5a8a) OffRamp_ExecuteValidated {
 >     queryId: uint64
 >     message: Cell<Any2TVMRampMessage>
 >     root: MerkleRootId
 >     metadataHash: uint256
 >     deployExecutor: bool
 >     context: cell
 >     excessesTo: address
 > }
 */
export interface OffRamp_ExecuteValidated {
    readonly $: 'OffRamp_ExecuteValidated'
    queryId: uint64
    message: Any2TVMRampMessage
    root: MerkleRootId
    metadataHash: uint256
    deployExecutor: boolean
    context: c.Cell
    excessesTo: c.Address
}

export const OffRamp_ExecuteValidated = {
    PREFIX: 0xc73d5a8a,

    create(args: {
        queryId?: uint64
        message: Any2TVMRampMessage
        root: MerkleRootId
        metadataHash: uint256
        deployExecutor: boolean
        context: c.Cell
        excessesTo: c.Address
    }): OffRamp_ExecuteValidated {
        return {
            $: 'OffRamp_ExecuteValidated',
            ...args,
            queryId: args.queryId ?? 0n
        }
    },
    fromSlice(s: c.Slice): OffRamp_ExecuteValidated {
        loadAndCheckPrefix32(s, 0xc73d5a8a, 'OffRamp_ExecuteValidated');
        return {
            $: 'OffRamp_ExecuteValidated',
            queryId: s.loadUintBig(64),
            message: loadCellRef<Any2TVMRampMessage>(s, Any2TVMRampMessage.fromSlice),
            root: MerkleRootId.fromSlice(s),
            metadataHash: s.loadUintBig(256),
            deployExecutor: s.loadBoolean(),
            context: s.loadRef(),
            excessesTo: s.loadAddress(),
        }
    },
    store(self: OffRamp_ExecuteValidated, b: c.Builder): void {
        b.storeUint(0xc73d5a8a, 32);
        b.storeUint(self.queryId, 64);
        storeCellRef<Any2TVMRampMessage>(self.message, b, Any2TVMRampMessage.store);
        MerkleRootId.store(self.root, b);
        b.storeUint(self.metadataHash, 256);
        b.storeBit(self.deployExecutor);
        b.storeRef(self.context);
        b.storeAddress(self.excessesTo);
    },
    toCell(self: OffRamp_ExecuteValidated): c.Cell {
        return makeCellFrom<OffRamp_ExecuteValidated>(self, OffRamp_ExecuteValidated.store);
    }
}

/**
 > struct Any2TVMRampMessage {
 >     header: RampMessageHeader
 >     sender: Cell<CrossChainAddress>
 >     data: SnakedCell<byte>
 >     receiver: address
 >     gasLimit: coins
 >     tokenAmounts: SnakedCell<Any2TVMTokenTransfer>?
 > }
 */
export interface Any2TVMRampMessage {
    readonly $: 'Any2TVMRampMessage'
    header: RampMessageHeader
    sender: CrossChainAddress
    data: SnakedCell<byte>
    receiver: c.Address
    gasLimit: coins
    tokenAmounts: SnakedCell<Any2TVMTokenTransfer> | null
}

export const Any2TVMRampMessage = {
    create(args: {
        header: RampMessageHeader
        sender: CrossChainAddress
        data: SnakedCell<byte>
        receiver: c.Address
        gasLimit: coins
        tokenAmounts: SnakedCell<Any2TVMTokenTransfer> | null
    }): Any2TVMRampMessage {
        return {
            $: 'Any2TVMRampMessage',
            ...args
        }
    },
    fromSlice(s: c.Slice): Any2TVMRampMessage {
        return {
            $: 'Any2TVMRampMessage',
            header: RampMessageHeader.fromSlice(s),
            sender: loadCellRef<CrossChainAddress>(s, CrossChainAddress.fromSlice),
            data: loadSnakedCellOf(s, (s) => s.loadUintBig(8)),
            receiver: s.loadAddress(),
            gasLimit: s.loadCoins(),
            tokenAmounts: s.loadBoolean() ? loadSnakedCellOf(s, Any2TVMTokenTransfer.fromSlice) : null,
        }
    },
    store(self: Any2TVMRampMessage, b: c.Builder): void {
        RampMessageHeader.store(self.header, b);
        storeCellRef<CrossChainAddress>(self.sender, b, CrossChainAddress.store);
        storeSnakedCellOf(self.data, b, (v, b) => b.storeUint(v, 8));
        b.storeAddress(self.receiver);
        b.storeCoins(self.gasLimit);
        storeTolkNullable<SnakedCell<Any2TVMTokenTransfer>>(self.tokenAmounts, b, (v,b) => storeSnakedCellOf(v, b, Any2TVMTokenTransfer.store));
    },
    toCell(self: Any2TVMRampMessage): c.Cell {
        return makeCellFrom<Any2TVMRampMessage>(self, Any2TVMRampMessage.store);
    }
}

/**
 > struct Any2TVMTokenTransfer {
 >     sourcePoolAddress: Cell<CrossChainAddress>
 >     token: address
 >     destGasAmount: coins
 >     extraData: cell?
 >     amount: uint256
 > }
 */
export interface Any2TVMTokenTransfer {
    readonly $: 'Any2TVMTokenTransfer'
    sourcePoolAddress: CrossChainAddress
    token: c.Address
    destGasAmount: coins
    extraData: c.Cell | null
    amount: uint256
}

export const Any2TVMTokenTransfer = {
    create(args: {
        sourcePoolAddress: CrossChainAddress
        token: c.Address
        destGasAmount: coins
        extraData: c.Cell | null
        amount: uint256
    }): Any2TVMTokenTransfer {
        return {
            $: 'Any2TVMTokenTransfer',
            ...args
        }
    },
    fromSlice(s: c.Slice): Any2TVMTokenTransfer {
        return {
            $: 'Any2TVMTokenTransfer',
            sourcePoolAddress: loadCellRef<CrossChainAddress>(s, CrossChainAddress.fromSlice),
            token: s.loadAddress(),
            destGasAmount: s.loadCoins(),
            extraData: s.loadBoolean() ? s.loadRef() : null,
            amount: s.loadUintBig(256),
        }
    },
    store(self: Any2TVMTokenTransfer, b: c.Builder): void {
        storeCellRef<CrossChainAddress>(self.sourcePoolAddress, b, CrossChainAddress.store);
        b.storeAddress(self.token);
        b.storeCoins(self.destGasAmount);
        storeTolkNullable<c.Cell>(self.extraData, b,
            (v,b) => b.storeRef(v)
        );
        b.storeUint(self.amount, 256);
    },
    toCell(self: Any2TVMTokenTransfer): c.Cell {
        return makeCellFrom<Any2TVMTokenTransfer>(self, Any2TVMTokenTransfer.store);
    }
}

/**
 > type MerkleRootId = uint256
 */
export type MerkleRootId = uint256

export const MerkleRootId = {
    fromSlice(s: c.Slice): MerkleRootId {
        return s.loadUintBig(256);
    },
    store(self: MerkleRootId, b: c.Builder): void {
        b.storeUint(self, 256);
    },
    toCell(self: MerkleRootId): c.Cell {
        return makeCellFrom<MerkleRootId>(self, MerkleRootId.store);
    }
}

/**
 > enum ExecutionState { 4 variants }
 */
export type ExecutionState = bigint

export const ExecutionState = {
    Untouched: 0n,
    InProgress: 1n,
    Success: 2n,
    Failure: 3n,

    fromSlice(s: c.Slice): ExecutionState {
        return s.loadUintBig(8);
    },
    store(self: ExecutionState, b: c.Builder): void {
        b.storeUint(self, 8);
    },
    toCell(self: ExecutionState): c.Cell {
        return makeCellFrom<ExecutionState>(self, ExecutionState.store);
    }
}

/**
 > struct (0x038ede91) MerkleRoot_Validate {
 >     queryId: uint64
 >     message: Cell<Any2TVMRampMessage>
 >     permissionlessExecutionThresholdSeconds: uint32
 >     metadataHash: uint256
 >     isManualExecution: bool
 >     context: cell
 >     excessesTo: address
 > }
 */
export interface MerkleRoot_Validate {
    readonly $: 'MerkleRoot_Validate'
    queryId: uint64
    message: Any2TVMRampMessage
    permissionlessExecutionThresholdSeconds: uint32
    metadataHash: uint256
    isManualExecution: boolean
    context: c.Cell
    excessesTo: c.Address
}

export const MerkleRoot_Validate = {
    PREFIX: 0x038ede91,

    create(args: {
        queryId?: uint64
        message: Any2TVMRampMessage
        permissionlessExecutionThresholdSeconds: uint32
        metadataHash: uint256
        isManualExecution: boolean
        context: c.Cell
        excessesTo: c.Address
    }): MerkleRoot_Validate {
        return {
            $: 'MerkleRoot_Validate',
            ...args,
            queryId: args.queryId ?? 0n
        }
    },
    fromSlice(s: c.Slice): MerkleRoot_Validate {
        loadAndCheckPrefix32(s, 0x038ede91, 'MerkleRoot_Validate');
        return {
            $: 'MerkleRoot_Validate',
            queryId: s.loadUintBig(64),
            message: loadCellRef<Any2TVMRampMessage>(s, Any2TVMRampMessage.fromSlice),
            permissionlessExecutionThresholdSeconds: s.loadUintBig(32),
            metadataHash: s.loadUintBig(256),
            isManualExecution: s.loadBoolean(),
            context: s.loadRef(),
            excessesTo: s.loadAddress(),
        }
    },
    store(self: MerkleRoot_Validate, b: c.Builder): void {
        b.storeUint(0x038ede91, 32);
        b.storeUint(self.queryId, 64);
        storeCellRef<Any2TVMRampMessage>(self.message, b, Any2TVMRampMessage.store);
        b.storeUint(self.permissionlessExecutionThresholdSeconds, 32);
        b.storeUint(self.metadataHash, 256);
        b.storeBit(self.isManualExecution);
        b.storeRef(self.context);
        b.storeAddress(self.excessesTo);
    },
    toCell(self: MerkleRoot_Validate): c.Cell {
        return makeCellFrom<MerkleRoot_Validate>(self, MerkleRoot_Validate.store);
    }
}

/**
 > struct (0x019f4cd2) MerkleRoot_MarkState {
 >     messageRef: RampMessageRef
 >     state: ExecutionState
 >     excessesTo: address
 >     executorDeployFailed: bool
 > }
 */
export interface MerkleRoot_MarkState {
    readonly $: 'MerkleRoot_MarkState'
    messageRef: RampMessageRef
    state: ExecutionState
    excessesTo: c.Address
    executorDeployFailed: boolean
}

export const MerkleRoot_MarkState = {
    PREFIX: 0x019f4cd2,

    create(args: {
        messageRef: RampMessageRef
        state: ExecutionState
        excessesTo: c.Address
        executorDeployFailed: boolean
    }): MerkleRoot_MarkState {
        return {
            $: 'MerkleRoot_MarkState',
            ...args
        }
    },
    fromSlice(s: c.Slice): MerkleRoot_MarkState {
        loadAndCheckPrefix32(s, 0x019f4cd2, 'MerkleRoot_MarkState');
        return {
            $: 'MerkleRoot_MarkState',
            messageRef: RampMessageRef.fromSlice(s),
            state: ExecutionState.fromSlice(s),
            excessesTo: s.loadAddress(),
            executorDeployFailed: s.loadBoolean(),
        }
    },
    store(self: MerkleRoot_MarkState, b: c.Builder): void {
        b.storeUint(0x019f4cd2, 32);
        RampMessageRef.store(self.messageRef, b);
        ExecutionState.store(self.state, b);
        b.storeAddress(self.excessesTo);
        b.storeBit(self.executorDeployFailed);
    },
    toCell(self: MerkleRoot_MarkState): c.Cell {
        return makeCellFrom<MerkleRoot_MarkState>(self, MerkleRoot_MarkState.store);
    }
}

/**
 > struct (0x347ea073) MerkleRoot_ExecutionStateChanged {
 >     root: MerkleRootId
 >     messageRef: RampMessageRef
 >     state: ExecutionState
 >     excessesTo: address
 > }
 */
export interface MerkleRoot_ExecutionStateChanged {
    readonly $: 'MerkleRoot_ExecutionStateChanged'
    root: MerkleRootId
    messageRef: RampMessageRef
    state: ExecutionState
    excessesTo: c.Address
}

export const MerkleRoot_ExecutionStateChanged = {
    PREFIX: 0x347ea073,

    create(args: {
        root: MerkleRootId
        messageRef: RampMessageRef
        state: ExecutionState
        excessesTo: c.Address
    }): MerkleRoot_ExecutionStateChanged {
        return {
            $: 'MerkleRoot_ExecutionStateChanged',
            ...args
        }
    },
    fromSlice(s: c.Slice): MerkleRoot_ExecutionStateChanged {
        loadAndCheckPrefix32(s, 0x347ea073, 'MerkleRoot_ExecutionStateChanged');
        return {
            $: 'MerkleRoot_ExecutionStateChanged',
            root: MerkleRootId.fromSlice(s),
            messageRef: RampMessageRef.fromSlice(s),
            state: ExecutionState.fromSlice(s),
            excessesTo: s.loadAddress(),
        }
    },
    store(self: MerkleRoot_ExecutionStateChanged, b: c.Builder): void {
        b.storeUint(0x347ea073, 32);
        MerkleRootId.store(self.root, b);
        RampMessageRef.store(self.messageRef, b);
        ExecutionState.store(self.state, b);
        b.storeAddress(self.excessesTo);
    },
    toCell(self: MerkleRoot_ExecutionStateChanged): c.Cell {
        return makeCellFrom<MerkleRoot_ExecutionStateChanged>(self, MerkleRoot_ExecutionStateChanged.store);
    }
}

/**
 > struct MerkleRoot_Storage {
 >     root: uint256
 >     owner: address
 >     timestamp: uint64
 >     minMsgNr: uint64
 >     maxMsgNr: uint64
 >     messageStates: uint128
 >     pendingExecutorDeploy: uint64
 >     deliveredMessageCount: uint16
 > }
 */
export interface MerkleRoot_Storage {
    readonly $: 'MerkleRoot_Storage'
    root: uint256
    owner: c.Address
    timestamp: uint64
    minMsgNr: uint64
    maxMsgNr: uint64
    messageStates: uint128
    pendingExecutorDeploy: uint64 /* = 0 */
    deliveredMessageCount: uint16 /* = 0 */
}

export const MerkleRoot_Storage = {
    create(args: {
        root: uint256
        owner: c.Address
        timestamp: uint64
        minMsgNr: uint64
        maxMsgNr: uint64
        messageStates: uint128
        pendingExecutorDeploy?: uint64 /* = 0 */
        deliveredMessageCount?: uint16 /* = 0 */
    }): MerkleRoot_Storage {
        return {
            $: 'MerkleRoot_Storage',
            pendingExecutorDeploy: 0n,
            deliveredMessageCount: 0n,
            ...args
        }
    },
    fromSlice(s: c.Slice): MerkleRoot_Storage {
        return {
            $: 'MerkleRoot_Storage',
            root: s.loadUintBig(256),
            owner: s.loadAddress(),
            timestamp: s.loadUintBig(64),
            minMsgNr: s.loadUintBig(64),
            maxMsgNr: s.loadUintBig(64),
            messageStates: s.loadUintBig(128),
            pendingExecutorDeploy: s.loadUintBig(64),
            deliveredMessageCount: s.loadUintBig(16),
        }
    },
    store(self: MerkleRoot_Storage, b: c.Builder): void {
        b.storeUint(self.root, 256);
        b.storeAddress(self.owner);
        b.storeUint(self.timestamp, 64);
        b.storeUint(self.minMsgNr, 64);
        b.storeUint(self.maxMsgNr, 64);
        b.storeUint(self.messageStates, 128);
        b.storeUint(self.pendingExecutorDeploy, 64);
        b.storeUint(self.deliveredMessageCount, 16);
    },
    toCell(self: MerkleRoot_Storage): c.Cell {
        return makeCellFrom<MerkleRoot_Storage>(self, MerkleRoot_Storage.store);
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

// ————————————————————————————————————————————
//    class MerkleRoot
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

export class MerkleRoot implements c.Contract {
    static Errors = {
        'MerkleRoot_Error.AlreadyExecuted': 18600,
        'MerkleRoot_Error.NotOwner': 18601,
        'MerkleRoot_Error.ManualExecutionNotYetEnabled': 18602,
        'MerkleRoot_Error.SkippedAlreadyExecutedMessage': 18603,
        'MerkleRoot_Error.InvalidState': 18604,
        'MerkleRoot_Error.SeqNumOutOfBounds': 18605,
        'MerkleRoot_Error.UnhandledLegacyBounce': 18606,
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
            throw new Error(`Custom pack/unpack for 'MerkleRoot.${typeName}' already registered`);
        }
        customSerializersRegistry.set(typeName, [packToBuilderFn, unpackFromSliceFn]);
    }

    static fromAddress(address: c.Address) {
        return new MerkleRoot(address);
    }

    static fromStorage(emptyStorage: {
        root: uint256
        owner: c.Address
        timestamp: uint64
        minMsgNr: uint64
        maxMsgNr: uint64
        messageStates: uint128
        pendingExecutorDeploy?: uint64 /* = 0 */
        deliveredMessageCount?: uint16 /* = 0 */
    }, deployedOptions?: DeployedAddrOptions) {
        if (!deployedOptions?.overrideContractCode) {
            throw new Error('MerkleRoot.fromStorage requires deployedOptions.overrideContractCode');
        }
        const initialState = {
            code: deployedOptions.overrideContractCode,
            data: MerkleRoot_Storage.toCell(MerkleRoot_Storage.create(emptyStorage)),
        };
        const address = calculateDeployedAddress(initialState.code, initialState.data, deployedOptions ?? {});
        return new MerkleRoot(address, initialState);
    }

    static createCellOfMerkleRootValidate(body: {
        queryId?: uint64
        message: Any2TVMRampMessage
        permissionlessExecutionThresholdSeconds: uint32
        metadataHash: uint256
        isManualExecution: boolean
        context: c.Cell
        excessesTo: c.Address
    }) {
        return MerkleRoot_Validate.toCell(MerkleRoot_Validate.create(body));
    }

    static createCellOfMerkleRootMarkState(body: {
        messageRef: RampMessageRef
        state: ExecutionState
        excessesTo: c.Address
        executorDeployFailed: boolean
    }) {
        return MerkleRoot_MarkState.toCell(MerkleRoot_MarkState.create(body));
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

    async sendMerkleRootValidate(provider: ContractProvider, via: Sender, msgValue: coins, body: {
        queryId?: uint64
        message: Any2TVMRampMessage
        permissionlessExecutionThresholdSeconds: uint32
        metadataHash: uint256
        isManualExecution: boolean
        context: c.Cell
        excessesTo: c.Address
    }, extraOptions?: ExtraSendOptions) {
        return provider.internal(via, {
            value: msgValue,
            body: MerkleRoot_Validate.toCell(MerkleRoot_Validate.create(body)),
            ...extraOptions
        });
    }

    async sendMerkleRootMarkState(provider: ContractProvider, via: Sender, msgValue: coins, body: {
        messageRef: RampMessageRef
        state: ExecutionState
        excessesTo: c.Address
        executorDeployFailed: boolean
    }, extraOptions?: ExtraSendOptions) {
        return provider.internal(via, {
            value: msgValue,
            body: MerkleRoot_MarkState.toCell(MerkleRoot_MarkState.create(body)),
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
