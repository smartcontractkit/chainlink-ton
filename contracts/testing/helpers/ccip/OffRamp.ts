import { Cell, toNano } from '@ton/core'
import { contractCode } from '../common/codeLoader'
import { crc32 } from 'zlib'
import { errorCode, facilityId } from '../common/wrapperUtils'
import { Costs as RouterCosts } from './Router'
import { Costs as RegistryCosts } from './TokenAdminRegistry'

export const ARTIFACT_NAME = 'OffRamp'
export const SUPPORTED_PREV_VERSIONS: Record<string, () => Promise<Cell>> = {
  '1.6.2': () => contractCode.ccip.release_1_6_2(ARTIFACT_NAME),
}
export const OFFRAMP_CONTRACT_VERSION = '1.7.0-rc.1'

export const FACILITY_NAME = 'link.chain.ton.ccip.OffRamp'
export const FACILITY_ID = facilityId(crc32(FACILITY_NAME))
export const ERROR_CODE = errorCode(crc32(FACILITY_NAME))

/** Receiver budget floor: the Router's suggested `responseValue` plus a minimal receiver's own fees. */
export const DEFAULT_MIN_GASLIMIT = toNano('0.025')
/** Global `destGasAmount` floor, below every shipped pool's release admission at mainnet gas
 * (LockRelease 0.0583, BurnMint 0.1); the executor checks the pool's own admission. */
export const DEFAULT_MIN_TT_GASLIMIT = toNano('0.05')
/** Mirrors the lane's `DefaultTokenDestGasOverhead`: the BurnMint release admission, rounded up. */
export const DEFAULT_TOKEN_DEST_GAS_AMOUNT = toNano('0.1005')

/** Mirrors the receive-path cost functions in Tolk (OffRamp_Costs, MerkleRoot_Costs,
 * ReceiveExecutor_Costs, the Router receive costs): 3x the compute and 2x the forward fees measured
 * by the gas report for a 2000-byte message. */
export const Costs = (() => {
  const executorDeployment = toNano('0.01')
  const merkleRootDeployment = toNano('0.01')
  const markState = toNano('0.004')
  const notify = toNano('0.003') + markState
  const confirmedOrBounced = toNano('0.002') + notify
  const receiveConfirmOrDeny = toNano('0.002') + confirmedOrBounced
  /** Mirrors `Router_Costs.receiveConfirmOrBounce()`: covers handling the confirmation or the
   * receiver's bounce, whichever is the costlier path (the confirmation, per the gas report). */
  const receiveConfirmOrBounce = toNano('0.0015') + receiveConfirmOrDeny
  const routeMessage = toNano('0.007') + receiveConfirmOrBounce
  const dispatchValidated = toNano('0.005') + routeMessage
  const depositAccount = RouterCosts.depositAccountReserve + RouterCosts.depositAccountWalletQuery
  const deliveryForward = toNano('0.01')
  const releaseOrMint =
    toNano('0.0025') + toNano('0.006') + toNano('0.0065') + depositAccount + deliveryForward
  const tokenTransferDelivered = toNano('0.008')
  const tokenTransfer =
    RegistryCosts.getTokenInfo +
    toNano('0.003') +
    releaseOrMint +
    toNano('0.0065') +
    tokenTransferDelivered
  const initExec = (hasTokens: boolean) =>
    toNano('0.0045') + (hasTokens ? tokenTransfer : 0n) + dispatchValidated
  const executeValidated = (hasTokens: boolean) =>
    toNano('0.0145') + executorDeployment + initExec(hasTokens)
  const validate = (hasTokens: boolean) => toNano('0.005') + executeValidated(hasTokens)
  /** CCIP-owned part of an execution; add the message's gasLimit and destGasAmount. */
  const execute = (hasTokens: boolean) => toNano('0.015') + validate(hasTokens)
  const updatePrices = toNano('0.016')
  return {
    executorDeployment,
    merkleRootDeployment,
    markState,
    notify,
    confirmedOrBounced,
    receiveConfirmOrDeny,
    receiveConfirmOrBounce,
    routeMessage,
    dispatchValidated,
    releaseOrMint,
    tokenTransferDelivered,
    tokenTransfer,
    initExec,
    executeValidated,
    validate,
    execute,
    /** What the CCIP contracts spend of `execute`: without the reserves kept by the executor and
     * the deposit account and the registry query, which are budgeted elsewhere. */
    executeBudget: (hasTokens: boolean) =>
      execute(hasTokens) -
      executorDeployment -
      (hasTokens ? RegistryCosts.getTokenInfo + depositAccount : 0n),
    updatePrices,
    commit: (hasRoots: boolean, hasPriceUpdates: boolean) =>
      toNano('0.011') +
      (hasRoots ? toNano('0.0005') + merkleRootDeployment : 0n) +
      (hasPriceUpdates ? updatePrices : 0n),
  }
})()

/** Value to attach to an execution of `message`. */
export function executeValue(message: {
  gasLimit: bigint
  tokenAmounts: { destGasAmount: bigint }[] | null
}): bigint {
  const tokens = message.tokenAmounts ?? []
  return (
    Costs.execute(tokens.length > 0) +
    message.gasLimit +
    tokens.reduce((sum, t) => sum + t.destGasAmount, 0n)
  )
}

export const OFFRAMP_RELEASE_OR_MINT_COST = Costs.releaseOrMint
export const OFFRAMP_NOTIFY_COST = Costs.notify
