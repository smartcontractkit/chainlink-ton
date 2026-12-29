import { Address, beginCell, Builder, Cell, toNano } from '@ton/core'

import { crc32 } from 'zlib'
import { errorCode, facilityId } from '../common/wrapperUtils'
import { contractCode } from '../common/codeLoader'
import * as rt from '@chainlink/ton-ccip-contracts/bindings/Router'
import { asSnakedCell } from '../common/utils'
import { Costs as RegistryCosts } from './TokenAdminRegistry'

export const ARTIFACT_NAME = 'Router'

export const SUPPORTED_PREV_VERSIONS: Record<string, () => Promise<Cell>> = {
  '1.6.0': () => contractCode.ccip.release_1_6_2(ARTIFACT_NAME), // Last bundle with version 1.6.0
}
export const ROUTER_CONTRACT_VERSION = '1.7.0-rc.1'

export const FACILITY_NAME = 'link.chain.ton.ccip.Router'
export const FACILITY_ID = facilityId(crc32(FACILITY_NAME))
export const ERROR_CODE = errorCode(crc32(FACILITY_NAME))

export const RMNREMOTE_GLOBAL_CURSE_SUBJECT = 0x01000000000000000000000000000001n
export const CURSE_ROLE = 0xb3c5b7cb9096e539f419cdc795a52c8cbe8dfbc9e27f70077d0b9749efe27fc5n
export const UNCURSE_ROLE = 0x19331e9591f40b6bd5c2716faeab95f6a63184877fab2619bf484155c597abf0n

export function createRMNAccessControl(admin: Address) {
  const roleData = () =>
    rt.AccessControl_RoleData.create({
      adminRole: 0n,
      membersLen: 1n,
      hasRole: new Map([[admin, true]]),
    })
  return rt.AccessControl_Data.create({
    roles: new Map([
      [0n, roleData()],
      [CURSE_ROLE, roleData()],
      [UNCURSE_ROLE, roleData()],
    ]),
  })
}

// Seeds every role to `admin` and makes it the policy administrator.
export function createCursePolicy(admin: Address): rt.CursePolicy {
  return rt.CursePolicy.create({
    admin: rmnAdmin(admin),
    rbac: createRMNAccessControl(admin),
    cursedSubjects: rt.CursedSubjects.create({ data: new Set() }),
  })
}

function rmnAdmin(owner: Address): rt.Ownable2Step {
  return rt.Ownable2Step.create({ owner, pendingOwner: null })
}

// Mirrors `CursePolicy.newWithAdmin()` on-chain: no explicit role members.
// `admin` is an implicit bearer of DEFAULT_ADMIN_ROLE, CURSE_ROLE and
// UNCURSE_ROLE.
export function createEmptyCursePolicy(admin: Address): rt.CursePolicy {
  return rt.CursePolicy.create({
    admin: rmnAdmin(admin),
    rbac: rt.AccessControl_Data.create({ roles: new Map() }),
    cursedSubjects: rt.CursedSubjects.create({ data: new Set() }),
  })
}

// A policy with the three roles held by distinct accounts. Only useful for
// tests: production policies are seeded empty and grant CURSE_ROLE afterwards.
export function createSplitCursePolicy(
  rmnAdminAddress: Address,
  members: {
    admin?: Address
    curser?: Address
    uncurser?: Address
  },
): rt.CursePolicy {
  const roles = new Map<bigint, rt.AccessControl_RoleData>()
  const add = (role: bigint, account?: Address) => {
    if (account === undefined) return
    roles.set(
      role,
      rt.AccessControl_RoleData.create({
        adminRole: 0n,
        membersLen: 1n,
        hasRole: new Map([[account, true]]),
      }),
    )
  }
  add(0n, members.admin)
  add(CURSE_ROLE, members.curser)
  add(UNCURSE_ROLE, members.uncurser)
  return rt.CursePolicy.create({
    admin: rmnAdmin(rmnAdminAddress),
    rbac: rt.AccessControl_Data.create({ roles }),
    cursedSubjects: rt.CursedSubjects.create({ data: new Set() }),
  })
}

/**
 * Variant of the generated `rt.Router_CCIPSend` whose `data` is a raw `Cell`
 * instead of `SnakedCell<byte>`. Lets tests inject malformed (branched, partial,
 * exotic) data cells that the typed snake binding would re-encode into a valid
 * snake. Serializes with the exact same wire layout as the generated binding.
 */
export interface Router_CCIPSend_RawData {
  queryID: bigint
  destChainSelector: bigint
  receiver: rt.CrossChainAddress
  data: Cell
  tokenAmounts: rt.TokenAmount[]
  feeToken: Address | null
  extraArgs: rt.ExtraArgs
}

export const Router_CCIPSend_RawData = {
  store(self: Router_CCIPSend_RawData, b: Builder): void {
    b.storeUint(rt.Router_CCIPSend.PREFIX, 32)
    b.storeUint(self.queryID, 64)
    b.storeUint(self.destChainSelector, 64)
    rt.CrossChainAddress.store(self.receiver, b)
    b.storeRef(self.data)
    b.storeRef(
      asSnakedCell(self.tokenAmounts, (item: rt.TokenAmount): Builder => {
        const ib = beginCell()
        rt.TokenAmount.store(item, ib)
        return ib
      }),
    )
    b.storeAddress(self.feeToken)
    b.storeRef(rt.ExtraArgs.toCell(self.extraArgs))
  },
  toCell(self: Router_CCIPSend_RawData): Cell {
    const b = beginCell()
    Router_CCIPSend_RawData.store(self, b)
    return b.endCell()
  },
}

/** Mirrors the CCIPSend-path cost functions in Tolk (Router_Costs, OnRamp_Costs, SendExecutor_Costs,
 * FeeQuoter_Costs): 3x the compute and 2x the forward fees measured by the gas report for a
 * MAX_DATA_CELLS message. */
export const Costs = (() => {
  const max = (a: bigint, b: bigint) => (a > b ? a : b)
  const feeQuoterGetValidatedFee = toNano('0.0645') + toNano('0.039')
  const messageSent = toNano('0.0015')
  const messageRejected = toNano('0.0015')
  const executorFinishedSuccessfully = toNano('0.0425') + messageSent
  const executorFinishedWithError = toNano('0.0425') + messageRejected
  const executorFinalize =
    toNano('0.0405') + max(executorFinishedSuccessfully, executorFinishedWithError)
  const executorReserveFee = toNano('0.0015')
  const executorDeploy = toNano('0.0395')
  const executorExecute = toNano('0.04') + feeQuoterGetValidatedFee + toNano('0.0025')
  // Ceil of the on-chain default LockOrBurn admission (0.105000012).
  const poolLockOrBurnAdmission = toNano('0.106')
  /** OnRamp_Costs.TokenPoolFinalization(): forwarded back to the executor by the pool. */
  const tokenPoolFinalization = toNano('0.02')
  const lockOrBurnRelay =
    toNano('0.002') +
    toNano('0.0025') +
    toNano('0.004') +
    toNano('0.003') +
    toNano('0.0025') +
    toNano('0.0025') +
    toNano('0.001')
  const executorRequestsLockOrBurnWithoutDefaultPoolAdmission =
    lockOrBurnRelay + tokenPoolFinalization
  const executorRequestsLockOrBurn =
    executorRequestsLockOrBurnWithoutDefaultPoolAdmission + poolLockOrBurnAdmission
  const executorTokenTransfer =
    RegistryCosts.getTokenInfo + toNano('0.003') + executorRequestsLockOrBurn
  const executorReserve = (hasTokens: boolean) =>
    executorReserveFee +
    toNano('0.0025') +
    (hasTokens ? executorTokenTransfer : 0n) +
    executorFinalize
  const onRampSend = (hasTokens: boolean) =>
    toNano('0.0495') + executorDeploy + executorExecute + executorReserve(hasTokens)
  const ccipSend = (hasTokens: boolean) => toNano('0.0405') + onRampSend(hasTokens)
  const onRampGetValidatedFee = toNano('0.0395') + feeQuoterGetValidatedFee + toNano('0.0395')
  const depositAccountReserve = toNano('0.01')
  const depositAccountInit = toNano('0.005')
  const depositAccountWalletQuery = toNano('0.005')
  const routerReceiveConfirmOrBounceFee = toNano('0.0015')
  /**
   * Mirrors `Router_Costs.receiveConfirmOrBounce()`: the Router receive fee plus
   * `OffRamp_Costs.receiveConfirmOrDeny()`. `OffRamp.ts` imports this module for the deposit-account
   * costs, so it is resolved lazily here to avoid an eager module cycle.
   */
  const receiveConfirmOrBounce = (): bigint => {
    const { Costs: OffRampCosts } = require('./OffRamp') as typeof import('./OffRamp')
    return routerReceiveConfirmOrBounceFee + OffRampCosts.receiveConfirmOrDeny
  }
  return {
    feeQuoterGetValidatedFee,
    messageSent,
    messageRejected,
    executorFinishedSuccessfully,
    executorFinishedWithError,
    executorReserveFee,
    executorDeploy,
    executorExecute,
    executorReserve: executorReserve(false),
    executorReserveWithTokens: executorReserve(true),
    poolLockOrBurnAdmission,
    tokenPoolFinalization,
    lockOrBurnRelay,
    executorRequestsLockOrBurn,
    executorRequestsLockOrBurnWithoutDefaultPoolAdmission,
    onRampSend: onRampSend(false),
    onRampSendWithTokens: onRampSend(true),
    ccipSend: ccipSend(false),
    ccipSendWithTokens: ccipSend(true),
    onRampGetValidatedFee,
    getValidatedFee: toNano('0.04') + onRampGetValidatedFee + toNano('0.0395'),
    depositAccountReserve,
    depositAccountInit,
    depositAccountWalletQuery,
    getSenderAccount:
      toNano('0.0055') + depositAccountReserve + depositAccountInit + depositAccountWalletQuery,
    receiveConfirmOrBounce,
  }
})()

const ceilShift16 = (x: bigint) => (x + 0xffffn) >> 16n

/** Mirrors Router_Costs.GetSenderAccount(context) at the basechain prices of config params 21 and 25. */
export function getSenderAccountCost(context: Cell | null = null): bigint {
  if (context === null) return Costs.getSenderAccount
  const GAS_PRICE = 4369067n
  const BIT_PRICE = 4369067n
  const CELL_PRICE = 436906667n
  const CELL_LOAD_GAS = 100n
  const { cells, bits } = cellTreeSize(context)
  return (
    Costs.getSenderAccount +
    3n * ceilShift16(cells * CELL_LOAD_GAS * GAS_PRICE) +
    2n * 3n * ceilShift16(bits * BIT_PRICE + cells * CELL_PRICE)
  )
}

/** Distinct cells of a tree and their data bits, as counted by CDATASIZE and by forward fees. */
function cellTreeSize(root: Cell): { cells: bigint; bits: bigint } {
  const seen = new Set<string>()
  let bits = 0n
  const visit = (cell: Cell) => {
    const hash = cell.hash().toString('hex')
    if (seen.has(hash)) return
    seen.add(hash)
    bits += BigInt(cell.bits.length)
    cell.refs.forEach(visit)
  }
  visit(root)
  return { cells: BigInt(seen.size), bits }
}

/** Min value of a CCIPSend without tokens, on top of the validated fee. */
export const ccipSendCost = Costs.ccipSend
