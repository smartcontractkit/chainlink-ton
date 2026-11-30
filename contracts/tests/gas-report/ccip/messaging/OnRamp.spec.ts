import { Blockchain, SandboxContract, SendMessageResult, TreasuryContract } from '@ton/sandbox'
import { toNano, Address, Cell } from '@ton/core'
import * as or from '@chainlink/ton-ccip-contracts/bindings/OnRamp'
import * as rt from '@chainlink/ton-ccip-contracts/bindings/Router'
import { Costs, createCursePolicy } from '../../../../testing/helpers/ccip/Router'
import * as fq from '@chainlink/ton-ccip-contracts/bindings/FeeQuoter'
import * as deployable from '../../../../testing/helpers/lib/Deployable'
import '@ton/test-utils'
import { NATIVE_GRAM } from '../../../../testing/helpers/common/utils'
import { setupTestFeeQuoter } from '../../../ccip/helpers/SetUp'
import {
  createExtraArgs,
  createPayloadBytes,
  HARD_MAX_DATA_BYTES,
  SEND_DATA_SIZE_SWEEP,
} from './config'
import { AddressBook, GasReport, gasReportConfig } from '../../utils'
import { getValidatedFee } from '../../../../testing/helpers/ccip/ccipSend/fee'
import { contractCode } from '../../../../testing/helpers/common/codeLoader'
import { ChainFamilySelectors, ChainSelectors } from '../../../utils/Selectors'
import EVM_ADDRESS from '../../../utils/evmAddress'
import { onRampRetains } from '../onRampRetains'

const jestConsole = console

describe('CCIP OnRamp Gas Estimation', () => {
  let blockchain: Blockchain
  let report: GasReport
  let deployer: SandboxContract<TreasuryContract>
  let router: SandboxContract<rt.Router>
  let onRamp: SandboxContract<or.OnRamp>
  let feeQuoter: SandboxContract<fq.FeeQuoter>
  let sender: SandboxContract<TreasuryContract>
  let book: AddressBook

  beforeEach(() => {
    global.console = require('console')
  })
  afterEach(() => {
    global.console = jestConsole
  })
  afterAll(() => report.finish())

  beforeAll(async () => {
    blockchain = await Blockchain.create({ config: await gasReportConfig() })
    // Frozen time: no storage fees, so per-transaction balance deltas are exact.
    blockchain.now = 1
    report = new GasReport('messaging-onramp', blockchain)
    deployer = await blockchain.treasury('deployer')
    sender = await blockchain.treasury('sender')

    feeQuoter = await setupTestFeeQuoter(deployer, blockchain)

    // Lift the lane limits so the data size sweep passes fee validation.
    await feeQuoter.sendFeeQuoterUpdateDestChainConfigs(deployer.getSender(), toNano('1'), {
      updates: [
        fq.FeeQuoter_UpdateDestChainConfig.create({
          destChainSelector: ChainSelectors.testnet.evm,
          destChainConfig: fq.FeeQuoterDestChainConfig.create({
            isEnabled: true,
            maxNumberOfTokensPerMsg: 0n,
            maxDataBytes: 40000n,
            maxPerMsgGasLimit: 100000n,
            destGasOverhead: 0n,
            destGasPerPayloadByteBase: 0n,
            destGasPerPayloadByteHigh: 0n,
            destGasPerPayloadByteThreshold: 0n,
            destDataAvailabilityOverheadGas: 0n,
            destGasPerDataAvailabilityByte: 0n,
            destDataAvailabilityMultiplierBps: 0n,
            chainFamilySelector: ChainFamilySelectors.evm,
            defaultTokenFeeUsdCents: 0n,
            defaultTokenDestGasOverhead: 0n,
            defaultTxGasLimit: 1n,
            gasMultiplierWeiPerEth: 0n,
            gasPriceStalenessThreshold: 0n,
            networkFeeUsdCents: 0n,
          }),
        }),
      ],
    })

    // Seed a gas price for the dest chain: getValidatedGasPrice requires a timestamped
    // (non-zero) price entry, regardless of the staleness threshold.
    await feeQuoter.sendFeeQuoterUpdatePrices(deployer.getSender(), toNano('1'), {
      updates: fq.PriceUpdates.create({
        tokenPriceUpdates: [],
        gasPriceUpdates: [
          fq.GasPriceUpdate.create({
            destChainSelector: ChainSelectors.testnet.evm,
            executionGasPrice: 1n,
            dataAvailabilityGasPrice: 1n,
          }),
        ],
      }),
      sendExcessesTo: deployer.address,
    })

    const routerCode = await contractCode.ccip.local('Router')
    const routerData = rt.Storage.create({
      id: 0n,
      ownable: rt.Ownable2Step.create({ owner: deployer.address }),
      offRamps: new Map(),
      onRamps: new Map(),
      rmnRemote: rt.RMNRemote.create({
        policy: createCursePolicy(deployer.address),
        forwardUpdates: new Set(),
      }),
    })
    router = blockchain.openContract(
      rt.Router.fromStorage(routerData, { overrideContractCode: routerCode }),
    )
    await router.sendDeploy(deployer.getSender(), toNano('1'))

    const onRampData = or.OnRamp_Storage.create({
      id: 0n,
      ownable: or.Ownable2Step.create({ owner: deployer.address }),
      staticConfig: or.OnRamp_StaticConfig.create({
        chainSelector: ChainSelectors.testnet.ton,
        tokenAdminRegistry: deployer.address,
      }),
      config: or.OnRamp_DynamicConfig.create({
        feeQuoter: feeQuoter.address,
        feeAggregator: deployer.address,
        allowlistAdmin: deployer.address,
        reserve: toNano('1'),
      }),
      destChainConfigs: new Map(),
    })
    onRamp = blockchain.openContract(
      or.OnRamp.fromStorage(onRampData, {
        overrideContractCode: await contractCode.ccip.local('OnRamp'),
      }),
    )
    await onRamp.sendDeploy(deployer.getSender(), toNano('1'))

    await router.sendRouterApplyRampUpdates(
      deployer.getSender(),
      toNano('0.1'),
      rt.Router_ApplyRampUpdates.create({
        queryId: 0n,
        onRampUpdates: rt.OnRamps.create({
          destChainSelectors: [ChainSelectors.testnet.evm],
          onRamp: onRamp.address,
        }),
      }),
    )
    await onRamp.sendOnRampUpdateDestChainConfigs(deployer.getSender(), toNano('0.1'), {
      updates: [
        or.OnRampUpdateDestChainConfig.create({
          destChainSelector: ChainSelectors.testnet.evm,
          router: router.address,
          allowlistEnabled: false,
        }),
      ],
    })

    book = new AddressBook({
      Sender: [sender, 'external'],
      Router: [router, 'ccip'],
      OnRamp: [onRamp, 'ccip'],
      FeeQuoter: [feeQuoter, 'ccip'],
    })
  })

  function ccipSendMessage(data: bigint[], gasLimit?: bigint) {
    const extraArgs = rt.GenericExtraArgsV2.fromSlice(createExtraArgs().beginParse())
    if (gasLimit !== undefined) extraArgs.gasLimit = gasLimit
    return rt.Router_CCIPSend.create({
      queryId: 1n,
      destChainSelector: ChainSelectors.testnet.evm,
      receiver: EVM_ADDRESS,
      data,
      tokenAmounts: [],
      feeToken: NATIVE_GRAM,
      extraArgs,
    })
  }

  async function ccipSend(data: bigint[]) {
    const msg = ccipSendMessage(data)
    const fee = await getValidatedFee(blockchain, router.address, msg)
    return router.sendRouterCCIPSend(sender.getSender(), fee + Costs.ccipSend, msg)
  }

  // gasLimit over maxPerMsgGasLimit; sent with the value a valid message would get.
  async function ccipSendRejectedByFeeQuoter(data: bigint[]) {
    const fee = await getValidatedFee(blockchain, router.address, ccipSendMessage(data))
    const msg = ccipSendMessage(data, 200_000n)
    return router.sendRouterCCIPSend(sender.getSender(), fee + Costs.ccipSend, msg)
  }

  function nameExecutor(result: SendMessageResult) {
    for (const tx of result.transactions) {
      const inMsg = tx.inMessage
      if (
        inMsg?.info.type === 'internal' &&
        inMsg.info.src instanceof Address &&
        inMsg.info.src.equals(onRamp.address) &&
        inMsg.body.beginParse().preloadUint(32) === deployable.opcodes.in.initializeAndSend
      ) {
        book.set('SendExecutor', inMsg.info.dest, 'ccip')
        return
      }
    }
    throw new Error('CCIPSendExecutor not found')
  }

  function expectACK(result: SendMessageResult) {
    expect(result.transactions).toHaveTransaction({
      from: router.address,
      to: sender.address,
      op: rt.Router_CCIPSendACK.PREFIX,
    })
  }

  it(`should measure message passing with ${HARD_MAX_DATA_BYTES} bytes of data`, async () => {
    const { result } = await report.measure('CCIPSend + Max Payload', {
      run: () => ccipSend(createPayloadBytes(HARD_MAX_DATA_BYTES)),
      book,
      discover: nameExecutor,
      retains: onRampRetains.executor.successful,
      budget: Costs.ccipSend,
    })
    expectACK(result)
  })

  it(`should measure a message with ${HARD_MAX_DATA_BYTES} bytes of data rejected by the FeeQuoter`, async () => {
    const { result } = await report.measure('CCIPSend + Max Payload rejected by FeeQuoter', {
      run: () => ccipSendRejectedByFeeQuoter(createPayloadBytes(HARD_MAX_DATA_BYTES)),
      book,
      discover: nameExecutor,
      retains: onRampRetains.executor.rejected,
      budget: Costs.ccipSend,
    })
    expect(result.transactions).toHaveTransaction({
      from: feeQuoter.address,
      op: fq.FeeQuoter_MessageValidationFailed.PREFIX,
      success: true,
    })
    expect(result.transactions).toHaveTransaction({
      from: router.address,
      to: sender.address,
      op: rt.Router_CCIPSendNACK.PREFIX,
    })
  })

  it('should measure how the message cost scales with data size', async () => {
    for (const size of SEND_DATA_SIZE_SWEEP) {
      const { result } = await report.measure(`sweep: CCIPSend + ${size} bytes`, {
        run: () => ccipSend(createPayloadBytes(size)),
        book,
        discover: nameExecutor,
        retains: onRampRetains.executor.successful,
        budget: Costs.ccipSend,
      })
      expectACK(result)
    }
  })
})
