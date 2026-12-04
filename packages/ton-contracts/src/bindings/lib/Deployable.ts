// AUTO-GENERATED, do not edit
// It's a TypeScript wrapper for a Deployable contract in Tolk.
/* eslint-disable */

import * as c from '@ton/core';
import { beginCell, ContractProvider, Sender, SendMode } from '@ton/core';

// ————————————————————————————————————————————
//   predefined types and functions
//

type RemainingBitsAndRefs = c.Slice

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
//   auto-generated serializers to/from cells
//

type coins = bigint

type uint32 = bigint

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
 > type Deployable_Storage = DeployableInit<RemainingBitsAndRefs>
 */
export type Deployable_Storage = DeployableInit<RemainingBitsAndRefs>

export const Deployable_Storage = {
    fromSlice(s: c.Slice): Deployable_Storage {
        return (() => {
            return {
                $: 'DeployableInit',
                owner: s.loadAddress(),
                id: loadTolkRemaining(s),
            }
        })();
    },
    store(self: Deployable_Storage, b: c.Builder): void {
        b.storeAddress(self.owner);
        storeTolkRemaining(self.id, b);
    },
    toCell(self: Deployable_Storage): c.Cell {
        return makeCellFrom<Deployable_Storage>(self, Deployable_Storage.store);
    }
}

/**
 > type Deployable_NamespacedStorage = DeployableInit<Namespaced<RemainingBitsAndRefs>>
 */
export type Deployable_NamespacedStorage = DeployableInit<Namespaced<RemainingBitsAndRefs>>

export const Deployable_NamespacedStorage = {
    fromSlice(s: c.Slice): Deployable_NamespacedStorage {
        return (() => {
            return {
                $: 'DeployableInit',
                owner: s.loadAddress(),
                id: (() => {
                    return {
                        $: 'Namespaced',
                        namespace: Namespace.fromSlice(s),
                        id: loadTolkRemaining(s),
                    }
                })(),
            }
        })();
    },
    store(self: Deployable_NamespacedStorage, b: c.Builder): void {
        b.storeAddress(self.owner);
        Namespace.store(self.id.namespace, b);
        storeTolkRemaining(self.id.id, b);
    },
    toCell(self: Deployable_NamespacedStorage): c.Cell {
        return makeCellFrom<Deployable_NamespacedStorage>(self, Deployable_NamespacedStorage.store);
    }
}

/**
 > enum Namespaces { 6 variants }
 */
export type Namespaces = bigint

export const Namespaces = {
    CCIPSendExecutor: 0n,
    ReceiveExecutor: 1n,
    MerkleRoot: 2n,
    TokenRegistry: 3n,
    ReceiverAccount: 4n,
    SenderAccount: 5n,

    fromSlice(s: c.Slice): Namespaces {
        return s.loadUintBig(32);
    },
    store(self: Namespaces, b: c.Builder): void {
        b.storeUint(self, 32);
    },
    toCell(self: Namespaces): c.Cell {
        return makeCellFrom<Namespaces>(self, Namespaces.store);
    }
}

/**
 > struct DeployableInit<T> {
 >     owner: address
 >     id: T
 > }
 */
export interface DeployableInit<T> {
    readonly $: 'DeployableInit'
    owner: c.Address
    id: T
}

export const DeployableInit = {
    create<T>(args: {
        owner: c.Address
        id: T
    }): DeployableInit<T> {
        return {
            $: 'DeployableInit',
            ...args
        }
    },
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
 > struct (0xb0ec5157) Deployable_InitializeAndSend {
 >     stateInit: ContractState
 >     selfMessage: Deployable_Message
 > }
 */
export interface Deployable_InitializeAndSend {
    readonly $: 'Deployable_InitializeAndSend'
    stateInit: ContractState
    selfMessage: Deployable_Message
}

export const Deployable_InitializeAndSend = {
    PREFIX: 0xb0ec5157,

    create(args: {
        stateInit: ContractState
        selfMessage: Deployable_Message
    }): Deployable_InitializeAndSend {
        return {
            $: 'Deployable_InitializeAndSend',
            ...args
        }
    },
    fromSlice(s: c.Slice): Deployable_InitializeAndSend {
        loadAndCheckPrefix32(s, 0xb0ec5157, 'Deployable_InitializeAndSend');
        return {
            $: 'Deployable_InitializeAndSend',
            stateInit: ContractState.fromSlice(s),
            selfMessage: Deployable_Message.fromSlice(s),
        }
    },
    store(self: Deployable_InitializeAndSend, b: c.Builder): void {
        b.storeUint(0xb0ec5157, 32);
        ContractState.store(self.stateInit, b);
        Deployable_Message.store(self.selfMessage, b);
    },
    toCell(self: Deployable_InitializeAndSend): c.Cell {
        return makeCellFrom<Deployable_InitializeAndSend>(self, Deployable_InitializeAndSend.store);
    }
}

/**
 > struct Deployable_Message {
 >     value: coins
 >     body: cell
 > }
 */
export interface Deployable_Message {
    readonly $: 'Deployable_Message'
    value: coins
    body: c.Cell
}

export const Deployable_Message = {
    create(args: {
        value: coins
        body: c.Cell
    }): Deployable_Message {
        return {
            $: 'Deployable_Message',
            ...args
        }
    },
    fromSlice(s: c.Slice): Deployable_Message {
        return {
            $: 'Deployable_Message',
            value: s.loadCoins(),
            body: s.loadRef(),
        }
    },
    store(self: Deployable_Message, b: c.Builder): void {
        b.storeCoins(self.value);
        b.storeRef(self.body);
    },
    toCell(self: Deployable_Message): c.Cell {
        return makeCellFrom<Deployable_Message>(self, Deployable_Message.store);
    }
}

/**
 > enum Deployable_Error { 1 variants }
 */
export type Deployable_Error = bigint

export const Deployable_Error = {
    NotOwner: 9200n,

    fromSlice(s: c.Slice): Deployable_Error {
        return s.loadUintBig(14);
    },
    store(self: Deployable_Error, b: c.Builder): void {
        b.storeUint(self, 14);
    },
    toCell(self: Deployable_Error): c.Cell {
        return makeCellFrom<Deployable_Error>(self, Deployable_Error.store);
    }
}

/**
 > struct Namespaced<T> {
 >     namespace: Namespace
 >     id: T
 > }
 */
export interface Namespaced<T> {
    readonly $: 'Namespaced'
    namespace: Namespace
    id: T
}

export const Namespaced = {
    create<T>(args: {
        namespace: Namespace
        id: T
    }): Namespaced<T> {
        return {
            $: 'Namespaced',
            ...args
        }
    },
}

/**
 > type Namespace = uint32
 */
export type Namespace = uint32

export const Namespace = {
    fromSlice(s: c.Slice): Namespace {
        return s.loadUintBig(32);
    },
    store(self: Namespace, b: c.Builder): void {
        b.storeUint(self, 32);
    },
    toCell(self: Namespace): c.Cell {
        return makeCellFrom<Namespace>(self, Namespace.store);
    }
}

// ————————————————————————————————————————————
//    class Deployable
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

export class Deployable implements c.Contract {
    static Errors = {
        'Deployable_Error.NotOwner': 9200,
    }

    readonly address: c.Address
    readonly init: { code: c.Cell, data: c.Cell } | undefined

    protected constructor(address: c.Address, init?: { code: c.Cell, data: c.Cell }) {
        this.address = address;
        this.init = init;
    }

    static fromAddress(address: c.Address) {
        return new Deployable(address);
    }

    static fromStorage(emptyStorage: Deployable_Storage, deployedOptions?: DeployedAddrOptions) {
        if (!deployedOptions?.overrideContractCode) {
            throw new Error('Deployable.fromStorage requires deployedOptions.overrideContractCode');
        }
        const initialState = {
            code: deployedOptions.overrideContractCode,
            data: Deployable_Storage.toCell(emptyStorage),
        };
        const address = calculateDeployedAddress(initialState.code, initialState.data, deployedOptions ?? {});
        return new Deployable(address, initialState);
    }

    static createCellOfDeployableInitialize(body: {
        stateInit: ContractState
    }) {
        return Deployable_Initialize.toCell(Deployable_Initialize.create(body));
    }

    static createCellOfDeployableInitializeAndSend(body: {
        stateInit: ContractState
        selfMessage: Deployable_Message
    }) {
        return Deployable_InitializeAndSend.toCell(Deployable_InitializeAndSend.create(body));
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

    async sendDeployableInitialize(provider: ContractProvider, via: Sender, msgValue: coins, body: {
        stateInit: ContractState
    }, extraOptions?: ExtraSendOptions) {
        return provider.internal(via, {
            value: msgValue,
            body: Deployable_Initialize.toCell(Deployable_Initialize.create(body)),
            ...extraOptions
        });
    }

    async sendDeployableInitializeAndSend(provider: ContractProvider, via: Sender, msgValue: coins, body: {
        stateInit: ContractState
        selfMessage: Deployable_Message
    }, extraOptions?: ExtraSendOptions) {
        return provider.internal(via, {
            value: msgValue,
            body: Deployable_InitializeAndSend.toCell(Deployable_InitializeAndSend.create(body)),
            ...extraOptions
        });
    }
}
