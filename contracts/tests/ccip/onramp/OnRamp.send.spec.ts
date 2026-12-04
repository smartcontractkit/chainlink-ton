import { beginCell, Cell, toNano } from '@ton/core'
import { Blockchain, SandboxContract, TreasuryContract } from '@ton/sandbox'
import { randomAddress } from '@ton/test-utils'

import * as coverage from '../../coverage/coverage'

import * as or from '@chainlink/ton-ccip-contracts/bindings/OnRamp'
import * as rt from '@chainlink/ton-ccip-contracts/bindings/Router'
import * as sx from '@chainlink/ton-ccip-contracts/bindings/CCIPSendExecutor'
import * as deployable from '../../../testing/helpers/lib/Deployable'
import { deployable as deployableLib } from '@chainlink/ton-contracts'
import { Namespaces } from '@chainlink/ton-contracts/bindings/lib/Deployable'
import { setup } from './OnRamp.Setup'
import { NATIVE_GRAM } from '../../../testing/helpers/common/utils'
import { FeeQuoterSetup } from '../feequoter/FeeQuoterSetup'
import { contractCode } from '../../../testing/helpers/common/codeLoader'
import { ChainSelectors } from '../../utils/Selectors'
import EVM_ADDRESS from '../../utils/evmAddress'

describe('OnRamp - Send', () => {
  let blockchain: Blockchain
  let deployer: SandboxContract<TreasuryContract>
  let onramp: SandboxContract<or.OnRamp>
  let mockRouter: SandboxContract<TreasuryContract>
  let mockFeeQuoter: SandboxContract<TreasuryContract>
  let deployableCode: Cell
  let executorCode: Cell

  const senderAddress = randomAddress()
  const ccipSend = or.Router_CCIPSend.create({
    queryId: 1n,
    destChainSelector: ChainSelectors.testselectors.CHAINSEL_EVM_TEST_90000001,
    receiver: EVM_ADDRESS,
    data: [],
    tokenAmounts: [],
    feeToken: NATIVE_GRAM,
    extraArgs: or.GenericExtraArgsV2.create({
      gasLimit: 100n,
      allowOutOfOrderExecution: true,
    }),
  })

  const updateDestChainConfig = (allowlistEnabled: boolean) =>
    or.OnRampUpdateDestChainConfig.create({
      destChainSelector: ChainSelectors.testselectors.CHAINSEL_EVM_TEST_90000001,
      router: mockRouter.address,
      allowlistEnabled,
    })

  const onRampSendBody = (msg: or.Router_CCIPSend = ccipSend) => ({
    msg,
    metadata: or.Metadata.create({
      sender: senderAddress,
      value: toNano('42'),
    }),
  })

  beforeAll(async () => {
    blockchain = await Blockchain.create()
    blockchain.verbosity.debugLogs = true

    if (process.env['COVERAGE'] === 'true') {
      blockchain.enableCoverage()
      blockchain.verbosity.print = false
      blockchain.verbosity.vmLogs = 'vm_logs_verbose'
    }
  })

  beforeEach(async () => {
    deployableCode = await contractCode.ccip.local('Deployable')
    executorCode = await contractCode.ccip.local('CCIPSendExecutor')
    mockRouter = await blockchain.treasury('mockRouter')
    mockFeeQuoter = await blockchain.treasury('mockFeeQuoter')
    ;({ deployer, onramp } = await setup(blockchain, {
      config: {
        feeQuoter: mockFeeQuoter.address, // For now, fee quoter is global
      },
    }))

    const resultUpdateDestChainConfigs = await onramp.sendOnRampUpdateDestChainConfigs(
      deployer.getSender(),
      toNano('0.5'),
      { updates: [updateDestChainConfig(false)] },
    )
    expect(resultUpdateDestChainConfigs.transactions).toHaveTransaction({
      from: deployer.address,
      to: onramp.address,
      success: true,
    })
  })

  it('should deploy executor and forward message', async () => {
    const result = await onramp.sendOnRampSend(
      mockRouter.getSender(),
      toNano('1'),
      onRampSendBody(),
    )

    expect(result.transactions).toHaveTransaction({
      from: mockRouter.address,
      to: onramp.address,
      success: true,
      op: or.OnRamp_Send.PREFIX,
    })

    const deployTX = result.transactions.find(
      (tx) =>
        tx.inMessage?.info.type === 'internal' && tx.inMessage.info.src.equals(onramp.address),
    )

    if (!deployTX) {
      throw new Error('Deploy transaction not found')
    }

    if (deployTX.inMessage?.info.type !== 'internal') {
      throw new Error('Deploy transaction has no internal input message')
    }

    expect(deployTX.inMessage?.body.beginParse().loadUint(32)).toBe(
      deployable.opcodes.in.initializeAndSend,
    )
    const msg = deployable.builder.messages.in.initializeAndSend.load(
      deployTX.inMessage?.body.beginParse(),
    )

    expect(msg.stateInit.code).toEqual(executorCode)
    expect(msg.selfMessage.body.beginParse().loadUint(32)).toBe(sx.CCIPSendExecutor_Execute.PREFIX)
    const selfMsg = sx.CCIPSendExecutor_Execute.fromSlice(msg.selfMessage.body.beginParse())
    expect(selfMsg.config.feeQuoter).toEqual(mockFeeQuoter.address)
    expect(selfMsg.onrampSend.metadata.sender).toEqual(senderAddress)
    expect(selfMsg.onrampSend.metadata.value).toBe(toNano('42'))
    expect(selfMsg.onrampSend.msg.destChainSelector).toBe(ccipSend.destChainSelector)
    expect(selfMsg.onrampSend.msg.feeToken).toEqual(ccipSend.feeToken)
    expect(selfMsg.onrampSend.msg.queryId).toBe(ccipSend.queryId)
    expect(selfMsg.onrampSend.msg.receiver.toString()).toBe(ccipSend.receiver.toString())
    expect(selfMsg.onrampSend.msg.tokenAmounts.length).toBe(0)
    expect(selfMsg.onrampSend.msg.data).toEqual(ccipSend.data)

    const executableData = sx.CCIPSendExecutor_InitialData.fromSlice(
      msg.stateInit.data.beginParse(),
    )
    expect(executableData.onramp).toEqual(onramp.address)

    // The OnRamp deploys the executor at the address derived from its own address and the ID
    const derivedAddress = deployableLib.deriveAddress(
      onramp.address,
      Namespaces.CCIPSendExecutor,
      beginCell().storeUint(executableData.id, 224),
    )
    expect(deployTX.inMessage.info.dest.equals(derivedAddress)).toBe(true)
  })

  it('should reject the send when the executor deployment bounces', async () => {
    // The executor ID is random, but with a fixed seed replaying the same send from the same
    // state picks the same ID. Deploy once to learn the address, then replay with an executor
    // already there (an ID collision), which rejects the deployment.
    blockchain.random = Buffer.alloc(32, 7)
    const snapshot = blockchain.snapshot()
    const first = await onramp.sendOnRampSend(mockRouter.getSender(), toNano('1'), onRampSendBody())
    const deployTX = first.transactions.find(
      (tx) =>
        tx.inMessage?.info.type === 'internal' &&
        tx.inMessage.info.src.equals(onramp.address) &&
        tx.inMessage.body.beginParse().loadUint(32) === deployable.opcodes.in.initializeAndSend,
    )
    if (!deployTX || deployTX.inMessage?.info.type !== 'internal') {
      throw new Error('Executor deploy transaction not found')
    }
    const executorAddress = deployTX.inMessage.info.dest
    const executorAccount = (await blockchain.getContract(executorAddress)).account

    await blockchain.loadFrom(snapshot)
    await blockchain.setShardAccount(executorAddress, executorAccount)

    const result = await onramp.sendOnRampSend(
      mockRouter.getSender(),
      toNano('1'),
      onRampSendBody(),
    )
    blockchain.random = undefined

    expect(result.transactions).toHaveTransaction({
      from: onramp.address,
      to: executorAddress,
      success: false,
      op: deployable.opcodes.in.initializeAndSend,
    })
    expect(result.transactions).toHaveTransaction({
      from: executorAddress,
      to: onramp.address,
      success: true,
      op: 0xfffffffe,
    })
    expect(result.transactions).toHaveTransaction({
      from: onramp.address,
      to: mockRouter.address,
      success: true,
      op: rt.Router_MessageRejected.PREFIX,
      body: (body) => {
        if (!body) return false
        const msg = rt.Router_MessageRejected.fromSlice(body.beginParse())
        return (
          msg.queryId === ccipSend.queryId &&
          msg.destChainSelector === ccipSend.destChainSelector &&
          msg.sender.equals(senderAddress) &&
          msg.errorCode === 0xffffn // the executor rejects the unknown opcode
        )
      },
    })
  })

  it('should fail if sender is not the router', async () => {
    const fakeRouter = await blockchain.treasury('fakeRouter')

    const result = await onramp.sendOnRampSend(
      fakeRouter.getSender(),
      toNano('1'),
      onRampSendBody(),
    )

    expect(result.transactions).toHaveTransaction({
      from: fakeRouter.address,
      to: onramp.address,
      success: false,
      exitCode: or.OnRamp.Errors['OnRamp_Error.Unauthorized'],
      op: or.OnRamp_Send.PREFIX,
    })
  })

  it('should succeed if allowlist is enabled and sender is allowed', async () => {
    // Update dest chain config to enable allowlist
    {
      const resultUpdateDestChainConfigs = await onramp.sendOnRampUpdateDestChainConfigs(
        deployer.getSender(),
        toNano('0.5'),
        { updates: [updateDestChainConfig(true)] },
      )
      expect(resultUpdateDestChainConfigs.transactions).toHaveTransaction({
        from: deployer.address,
        to: onramp.address,
        success: true,
      })

      const updateAllowlistsResult = await onramp.sendOnRampUpdateAllowlists(
        deployer.getSender(),
        toNano('0.5'),
        {
          updates: [
            or.UpdateAllowlist.create({
              destChainSelector: ChainSelectors.testselectors.CHAINSEL_EVM_TEST_90000001,
              add: [senderAddress],
              remove: [],
            }),
          ],
        },
      )
      expect(updateAllowlistsResult.transactions).toHaveTransaction({
        from: deployer.address,
        to: onramp.address,
        success: true,
      })
    }

    const result = await onramp.sendOnRampSend(
      mockRouter.getSender(),
      toNano('1'),
      onRampSendBody(),
    )

    expect(result.transactions).toHaveTransaction({
      from: mockRouter.address,
      to: onramp.address,
      success: true,
      op: or.OnRamp_Send.PREFIX,
    })
    expect(result.transactions).toHaveTransaction({
      from: onramp.address,
      success: true,
      op: deployable.opcodes.in.initializeAndSend,
    })
  })

  it('should fail if allowlist is enabled and sender is not allowed', async () => {
    // Update dest chain config to enable allowlist
    const resultUpdateDestChainConfigs = await onramp.sendOnRampUpdateDestChainConfigs(
      deployer.getSender(),
      toNano('0.5'),
      { updates: [updateDestChainConfig(true)] },
    )
    expect(resultUpdateDestChainConfigs.transactions).toHaveTransaction({
      from: deployer.address,
      to: onramp.address,
      success: true,
    })

    const result = await onramp.sendOnRampSend(
      mockRouter.getSender(),
      toNano('1'),
      onRampSendBody(),
    )

    expect(result.transactions).toHaveTransaction({
      from: mockRouter.address,
      to: onramp.address,
      success: true,
      op: or.OnRamp_Send.PREFIX,
    })
    expect(result.transactions).toHaveTransaction({
      from: onramp.address,
      success: true,
      op: rt.Router_MessageRejected.PREFIX,
      body: (body) => {
        if (!body) return false
        const msg = rt.Router_MessageRejected.fromSlice(body.beginParse())
        return (
          msg.destChainSelector === ccipSend.destChainSelector &&
          msg.sender.equals(senderAddress) &&
          msg.errorCode === BigInt(or.OnRamp.Errors['OnRamp_Error.SenderNotAllowed'])
        )
      },
    })
  })

  it('should reject message paying fees with a non-native token', async () => {
    const jettonCCIPSend = {
      ...ccipSend,
      feeToken: FeeQuoterSetup.CUSTOM_TOKEN.token,
    }

    const result = await onramp.sendOnRampSend(
      mockRouter.getSender(),
      toNano('1'),
      onRampSendBody(jettonCCIPSend),
    )

    expect(result.transactions).toHaveTransaction({
      from: mockRouter.address,
      to: onramp.address,
      success: true,
      op: or.OnRamp_Send.PREFIX,
    })
    expect(result.transactions).toHaveTransaction({
      from: onramp.address,
      to: mockRouter.address,
      success: true,
      op: rt.Router_MessageRejected.PREFIX,
      body: (body) => {
        if (!body) return false
        const msg = rt.Router_MessageRejected.fromSlice(body.beginParse())
        return (
          msg.destChainSelector === jettonCCIPSend.destChainSelector &&
          msg.sender.equals(senderAddress) &&
          msg.errorCode ===
            BigInt(or.OnRamp.Errors['OnRamp_Error.FeePaymentsWithJettonsNotSupported'])
        )
      },
    })

    // No executor must be deployed for a rejected message.
    expect(result.transactions).not.toHaveTransaction({
      from: onramp.address,
      op: deployable.opcodes.in.initializeAndSend,
    })
  })

  it('should reject message if dest chain selector is unknown', async () => {
    const unknownChainCCIPSend = {
      ...ccipSend,
      destChainSelector: 0xdeadbeefn,
    }

    const result = await onramp.sendOnRampSend(
      mockRouter.getSender(),
      toNano('1'),
      onRampSendBody(unknownChainCCIPSend),
    )

    expect(result.transactions).toHaveTransaction({
      from: mockRouter.address,
      to: onramp.address,
      success: true,
      op: or.OnRamp_Send.PREFIX,
    })
    expect(result.transactions).toHaveTransaction({
      from: onramp.address,
      to: mockRouter.address,
      success: true,
      op: rt.Router_MessageRejected.PREFIX,
      body: (body) => {
        if (!body) return false
        const msg = rt.Router_MessageRejected.fromSlice(body.beginParse())
        return (
          msg.destChainSelector === unknownChainCCIPSend.destChainSelector &&
          msg.sender.equals(senderAddress) &&
          msg.errorCode === BigInt(or.OnRamp.Errors['OnRamp_Error.UnknownDestChainSelector'])
        )
      },
    })
  })

  afterAll(async () => {
    if (process.env['COVERAGE'] === 'true') {
      await coverage.generateCoverageArtifacts(blockchain, 'onramp_generate_message_id', [
        {
          code: await contractCode.ccip.local('OnRamp'),
          name: 'onramp',
        },
      ])
    }
  })
})
