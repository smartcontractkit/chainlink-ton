import { Blockchain, SandboxContract, TreasuryContract } from '@ton/sandbox'
import { Address, beginCell, toNano } from '@ton/core'

import { generateRandomContractId } from '../../../testing/helpers/common/utils'
import * as NameSpace from '../../../testing/helpers/ccip/NameSpace'

import { contractCode } from '../../../testing/helpers/common/codeLoader'
import * as sx from '@chainlink/ton-ccip-contracts/bindings/CCIPSendExecutor'
import * as dep from '../../../testing/helpers/lib/Deployable'
import { deploySendExecutorCost } from '../../../testing/helpers/ccip/CCIPSendExecutor'

export async function setup(
  blockchain: Blockchain,
  deployer: SandboxContract<TreasuryContract>,
): Promise<SandboxContract<dep.ContractClient>> {
  let code = await contractCode.ccip.local('Deployable')

  let data: dep.DeployableStorage = {
    owner: deployer.address,
    id: dep.builder.data.namespaced.encode({
      namespace: NameSpace.CCIPNamespace.CCIPSendExecutor,
      id: beginCell().storeUint(generateRandomContractId(), 224),
    }),
  }
  let ccipSendExecutor = blockchain.openContract(dep.ContractClient.createFromConfig(data, code))

  return ccipSendExecutor
}

export async function sendDeployOnBlockchain(
  blockchain: Blockchain,
  deployer: SandboxContract<TreasuryContract>,
  deployable: SandboxContract<dep.ContractClient>,
  selfMessage: dep.Message | undefined,
  onRamp: Address,
) {
  const initialize: dep.Initialize = {
    stateInit: {
      code: await contractCode.ccip.local('CCIPSendExecutor'),
      data: sx.CCIPSendExecutor_InitialData.toCell(
        sx.CCIPSendExecutor_InitialData.create({
          onramp: onRamp,
          id: 0n,
        }),
      ),
    },
  }
  let result = selfMessage
    ? await deployable.sendInitializeAndSend(deployer.getSender(), deploySendExecutorCost, {
        ...initialize,
        selfMessage,
      })
    : await deployable.sendInitialize(deployer.getSender(), toNano('2'), initialize)
  expect(result.transactions).toHaveTransaction({
    from: deployer.address,
    to: deployable.address,
    deploy: true,
    success: true,
  })
  if (selfMessage) {
    expect(result.transactions).toHaveTransaction({
      from: deployable.address,
      to: deployable.address,
      body(x) {
        if (!x) return false
        return x.equals(selfMessage.body)
      },
    })
  }
  return {
    sendExecutor: blockchain.openContract(sx.CCIPSendExecutor.fromAddress(deployable.address)),
    result,
  }
}
