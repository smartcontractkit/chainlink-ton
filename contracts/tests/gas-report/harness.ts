import { Blockchain, SandboxContract, TreasuryContract } from '@ton/sandbox'
import { Cell, contractAddress, toNano } from '@ton/core'

import { CctCostHarness } from '../../testing/wrappers/gas/CctCostHarness'
import { JettonLockBoxCostHarness } from '../../testing/wrappers/gas/JettonLockBoxCostHarness'
import { TokenPoolCostHarness } from '../../testing/wrappers/gas/TokenPoolCostHarness'
import { WgramCostHarness } from '../../testing/wrappers/gas/WgramCostHarness'
import { contractCode } from '../../testing/helpers/common/codeLoader'

// The generated harness wrappers keep the constructor protected; expose public factories here so
// every calibration spec deploys them the same way.
class CctHarness extends CctCostHarness {
  static create(code: Cell, data: Cell = Cell.EMPTY, workchain = 0) {
    const init = { code, data }
    return new CctHarness(contractAddress(workchain, init), init)
  }
}

class WgramHarness extends WgramCostHarness {
  static create(code: Cell, data: Cell = Cell.EMPTY, workchain = 0) {
    const init = { code, data }
    return new WgramHarness(contractAddress(workchain, init), init)
  }
}

class JettonLockBoxHarness extends JettonLockBoxCostHarness {
  static create(code: Cell, data: Cell = Cell.EMPTY, workchain = 0) {
    const init = { code, data }
    return new JettonLockBoxHarness(contractAddress(workchain, init), init)
  }
}

class TokenPoolHarness extends TokenPoolCostHarness {
  static create(code: Cell, data: Cell = Cell.EMPTY, workchain = 0) {
    const init = { code, data }
    return new TokenPoolHarness(contractAddress(workchain, init), init)
  }
}

export type CctHarnessContract = SandboxContract<CctHarness>
export type WgramHarnessContract = SandboxContract<WgramHarness>
export type JettonLockBoxHarnessContract = SandboxContract<JettonLockBoxHarness>
export type TokenPoolHarnessContract = SandboxContract<TokenPoolHarness>

export async function deployCctHarness(
  blockchain: Blockchain,
  deployer: SandboxContract<TreasuryContract>,
): Promise<CctHarnessContract> {
  const code = await contractCode.ccip.local('CctCostHarness')
  const harness = blockchain.openContract(CctHarness.create(code))
  await harness.sendDeploy(deployer.getSender(), toNano('0.1'))
  return harness
}

export async function deployWgramHarness(
  blockchain: Blockchain,
  deployer: SandboxContract<TreasuryContract>,
): Promise<WgramHarnessContract> {
  const code = await contractCode.ccip.local('WgramCostHarness')
  const harness = blockchain.openContract(WgramHarness.create(code))
  await harness.sendDeploy(deployer.getSender(), toNano('0.1'))
  return harness
}

export async function deployJettonLockBoxHarness(
  blockchain: Blockchain,
  deployer: SandboxContract<TreasuryContract>,
): Promise<JettonLockBoxHarnessContract> {
  const code = await contractCode.ccip.local('JettonLockBoxCostHarness')
  const harness = blockchain.openContract(JettonLockBoxHarness.create(code))
  await harness.sendDeploy(deployer.getSender(), toNano('0.1'))
  return harness
}

export async function deployTokenPoolHarness(
  blockchain: Blockchain,
  deployer: SandboxContract<TreasuryContract>,
): Promise<TokenPoolHarnessContract> {
  const code = await contractCode.ccip.local('TokenPoolCostHarness')
  const harness = blockchain.openContract(TokenPoolHarness.create(code))
  await harness.sendDeploy(deployer.getSender(), toNano('0.1'))
  return harness
}
