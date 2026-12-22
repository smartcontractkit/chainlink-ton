// AUTO-GENERATED, do not edit
// It's a TypeScript wrapper for a ReceiverFunctions contract in Tolk.
/* eslint-disable */

import * as c from '@ton/core';
import { beginCell, ContractProvider, Sender, SendMode } from '@ton/core';

// ————————————————————————————————————————————
//   predefined types and functions
//

type StoreCallback<T> = (obj: T, b: c.Builder) => void
type LoadCallback<T> = (s: c.Slice) => T

export type CellRef<T> = {
    ref: T
}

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

function storeCellRef<T>(cell: CellRef<T>, b: c.Builder, storeFn_T: StoreCallback<T>): void {
    let b_ref = c.beginCell();
    storeFn_T(cell.ref, b_ref);
    b.storeRef(b_ref.endCell());
}

function loadCellRef<T>(s: c.Slice, loadFn_T: LoadCallback<T>): CellRef<T> {
    let s_ref = s.loadRef().beginParse();
    return { ref: loadFn_T(s_ref) };
}

function storeTolkNullable<T>(v: T | null, b: c.Builder, storeFn_T: StoreCallback<T>): void {
    if (v === null) {
        b.storeUint(0, 1);
    } else {
        b.storeUint(1, 1);
        storeFn_T(v, b);
    }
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
//   auto-generated serializers to/from cells
//

type coins = bigint

type int32 = bigint

type uint8 = bigint
type uint32 = bigint
type uint64 = bigint
type uint192 = bigint

type varuint32 = bigint

/**
 > type ExtraCurrenciesMap = map<int32, varuint32>
 */
export type ExtraCurrenciesMap = c.Dictionary<int32, varuint32>

export const ExtraCurrenciesMap = {
    fromSlice(s: c.Slice): ExtraCurrenciesMap {
        return c.Dictionary.load<int32, varuint32>(c.Dictionary.Keys.BigInt(32), createDictionaryValue<varuint32>(
            (s) => s.loadVarUintBig(5),
            (v,b) => b.storeVarUint(v, 5)
        ), s);
    },
    store(self: ExtraCurrenciesMap, b: c.Builder): void {
        b.storeDict<int32, varuint32>(self, c.Dictionary.Keys.BigInt(32), createDictionaryValue<varuint32>(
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
    originalInfo: CellRef<RichBounceOriginalMsgInfo>
    bouncedByPhase: uint8
    exitCode: int32
    computePhase: RichBounceComputePhaseInfo | null
}

export const RichBounceBody = {
    PREFIX: 0xfffffffe,

    create(args: {
        originalBody: c.Cell
        originalInfo: CellRef<RichBounceOriginalMsgInfo>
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
 > struct Storage {
 > }
 */
export interface Storage {
    readonly $: 'Storage'
}

export const Storage = {
    create(): Storage {
        return {
            $: 'Storage',
        }
    },
    fromSlice(s: c.Slice): Storage {
        return {
            $: 'Storage',
        }
    },
    store(self: Storage, b: c.Builder): void {
    },
    toCell(self: Storage): c.Cell {
        return makeCellFrom<Storage>(self, Storage.store);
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
        queryId: uint64
        execId: ReceiveExecutionID
    }): Router_CCIPReceiveConfirm {
        return {
            $: 'Router_CCIPReceiveConfirm',
            ...args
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

// ————————————————————————————————————————————
//    class ReceiverFunctions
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

export class ReceiverFunctions implements c.Contract {

    static Errors = {
    }

    readonly address: c.Address
    readonly init: { code: c.Cell, data: c.Cell } | undefined

    protected constructor(address: c.Address, init?: { code: c.Cell, data: c.Cell }) {
        this.address = address;
        this.init = init;
    }

    static fromAddress(address: c.Address) {
        return new ReceiverFunctions(address);
    }

    static fromStorage(emptyStorage: {
    }, deployedOptions?: DeployedAddrOptions) {
        if (!deployedOptions?.overrideContractCode) {
            throw new Error('ReceiverFunctions.fromStorage requires deployedOptions.overrideContractCode');
        }
        const initialState = {
            code: deployedOptions.overrideContractCode,
            data: Storage.toCell(Storage.create()),
        };
        const address = calculateDeployedAddress(initialState.code, initialState.data, deployedOptions ?? {});
        return new ReceiverFunctions(address, initialState);
    }

    async sendDeploy(provider: ContractProvider, via: Sender, msgValue: coins, extraOptions?: ExtraSendOptions) {
        return provider.internal(via, {
            value: msgValue,
            body: c.Cell.EMPTY,
            ...extraOptions
        });
    }

    async getEstimateRichBounceFwdFee(provider: ContractProvider, senderAddress: c.Address, valueCoins: coins, body: c.Slice): Promise<coins> {
        const r = StackReader.fromGetMethod(1, await provider.get('estimateRichBounceFwdFee', [
            { type: 'slice', cell: makeCellFrom<c.Address>(senderAddress,
                (v,b) => b.storeAddress(v)
            ) },
            { type: 'int', value: valueCoins },
            { type: 'slice', cell: beginCell().storeSlice(body).endCell() },
        ]));
        return r.readBigInt();
    }

    async getRequiredValue(provider: ContractProvider, minAcceptanceValue: coins, responseValue: coins, senderAddress: c.Address, valueCoins: coins, body: c.Slice, confirmationValue: coins | null, confirmationSendMode: uint8): Promise<coins> {
        const r = StackReader.fromGetMethod(1, await provider.get('requiredValue', [
            { type: 'int', value: minAcceptanceValue },
            { type: 'int', value: responseValue },
            { type: 'slice', cell: makeCellFrom<c.Address>(senderAddress,
                (v,b) => b.storeAddress(v)
            ) },
            { type: 'int', value: valueCoins },
            { type: 'slice', cell: beginCell().storeSlice(body).endCell() },
            confirmationValue === null ? { type: 'null' } : { type: 'int', value: confirmationValue },
            { type: 'int', value: confirmationSendMode },
        ]));
        return r.readBigInt();
    }
}