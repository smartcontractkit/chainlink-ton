import { OpMapFunc } from '@ton/sandbox/dist/utils/printTransactionFees'
import * as router from '@chainlink/ton-ccip-contracts/bindings/Router'
import * as onRamp from '@chainlink/ton-ccip-contracts/bindings/OnRamp'
import * as offRamp from '@chainlink/ton-ccip-contracts/bindings/OffRamp'
import * as feeQuoter from '@chainlink/ton-ccip-contracts/bindings/FeeQuoter'
import * as sendExecutor from '@chainlink/ton-ccip-contracts/bindings/CCIPSendExecutor'
import * as receiveExecutor from '@chainlink/ton-ccip-contracts/bindings/ReceiveExecutor'
import * as merkleRoot from '@chainlink/ton-ccip-contracts/bindings/MerkleRoot'
import * as depositAccount from '@chainlink/ton-ccip-contracts/bindings/account/DepositAccount'
import * as testReceiver from '../../../testing/wrappers/ccip/TestReceiver'
import * as tokenAdminRegistry from '@chainlink/ton-ccip-contracts/bindings/TokenAdminRegistry'
import * as tokenAdminRegistryEntry from '@chainlink/ton-ccip-contracts/bindings/TokenAdminRegistryEntry'
import * as tokenPool from '@chainlink/ton-ccip-contracts/bindings/pool/TokenPool'
import * as burnMintTokenPool from '@chainlink/ton-ccip-contracts/bindings/pool/BurnMintTokenPool'
import * as lockReleaseTokenPool from '@chainlink/ton-ccip-contracts/bindings/pool/LockReleaseLockboxTokenPool'
import * as jettonLockBox from '@chainlink/ton-ccip-contracts/bindings/pool/JettonLockBox'
import * as cctMinter from '@chainlink/ton-ccip-contracts/bindings/cct/JettonMinter'
import * as cctWallet from '@chainlink/ton-ccip-contracts/bindings/cct/JettonWallet'
import * as deployable from '../../../testing/helpers/lib/Deployable'
import { JettonOpcodes } from '../../../testing/helpers/jetton/constants'

// Opcode -> message name, collected from every generated message wrapper (`PREFIX`).
const names = new Map<number, string>()

for (const mod of [
  router,
  onRamp,
  offRamp,
  feeQuoter,
  sendExecutor,
  receiveExecutor,
  merkleRoot,
  depositAccount,
  testReceiver,
  tokenAdminRegistry,
  tokenAdminRegistryEntry,
  tokenPool,
  burnMintTokenPool,
  lockReleaseTokenPool,
  jettonLockBox,
  cctMinter,
  cctWallet,
]) {
  for (const [name, value] of Object.entries(mod)) {
    const prefix = (value as { PREFIX?: unknown } | null)?.PREFIX
    if (typeof prefix === 'number' && prefix !== 0 && !names.has(prefix)) {
      names.set(prefix, name)
    }
  }
}
for (const [name, code] of Object.entries(deployable.opcodes.in)) {
  names.set(code, `Deployable.${name}`)
}
for (const [name, code] of Object.entries(JettonOpcodes)) {
  if (!names.has(code)) names.set(code, `Jetton.${name}`)
}

export function opName(op: number): string {
  return names.get(op) ?? `0x${op.toString(16).padStart(8, '0')}`
}

export const opMapFunc: OpMapFunc = (op: number) => names.get(op)
