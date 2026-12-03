import { Dictionary, beginCell, toNano, Cell, Address, contractAddress } from '@ton/core'
import { Blockchain, SandboxContract, TreasuryContract } from '@ton/sandbox'

import { assertLog } from '../../Logs'
import { LogTypes } from '../../../testing/helpers/ccip/Logs'
import { generateRandomContractId, LINK_TOKEN } from '../../../testing/helpers/common/utils'
import { FeeTokens } from '@chainlink/ton-ccip-contracts'
import * as Decimals from '../../lib/pricing/Decimals'
import { ContractCoverageConfig } from '../../coverage/coverage'

import { contractCode } from '../../../testing/helpers/common/codeLoader'
import { createCursePolicy, createRMNAccessControl } from '../../../testing/helpers/ccip/Router'
import * as fq from '@chainlink/ton-ccip-contracts/bindings/FeeQuoter'
import * as or from '@chainlink/ton-ccip-contracts/bindings/OnRamp'
import * as of from '@chainlink/ton-ccip-contracts/bindings/OffRamp'
import * as rt from '@chainlink/ton-ccip-contracts/bindings/Router'
import {
  DEFAULT_MIN_GASLIMIT,
  DEFAULT_MIN_TT_GASLIMIT,
} from '../../../testing/helpers/ccip/OffRamp'
import { ChainFamilySelectors, ChainSelectors } from '../../utils/Selectors'
import EVM_ADDRESS from '../../utils/evmAddress'

type RouterSetupOptionsCommon = {
  deployer?: SandboxContract<TreasuryContract>
  sender?: SandboxContract<TreasuryContract>
  receiver?: SandboxContract<TreasuryContract>
  router?: SandboxContract<rt.Router>
  tokenAdminRegistry?: Address
  skipRouterOnRampConfig?: boolean
  rmnOwner?: Address
  cursePolicy?: rt.CursePolicy
}
type RouterSetupOverrides = Partial<{
  feeQuoter: SandboxContract<fq.FeeQuoter> | SandboxContract<TreasuryContract>
  onRamp: SandboxContract<or.OnRamp> | SandboxContract<TreasuryContract>
  offRamp: SandboxContract<of.OffRamp> | SandboxContract<TreasuryContract>
}>

type RouterSetupOptions<TOverrides extends RouterSetupOverrides> = RouterSetupOptionsCommon &
  TOverrides

type RouterSetupResultBase = {
  deployer: SandboxContract<TreasuryContract>
  sender: SandboxContract<TreasuryContract>
  receiver: SandboxContract<TreasuryContract>
  router: SandboxContract<rt.Router>
}

type RouterSetupResultFor<TOverrides extends RouterSetupOverrides> = RouterSetupResultBase &
  ([TOverrides] extends [{ feeQuoter: SandboxContract<infer _FeeQuoter> }]
    ? {}
    : { feeQuoter: SandboxContract<fq.FeeQuoter> }) &
  ([TOverrides] extends [{ onRamp: SandboxContract<infer _OnRamp> }]
    ? {}
    : { onRamp: SandboxContract<or.OnRamp> }) &
  ([TOverrides] extends [{ offRamp: SandboxContract<infer _OffRamp> }]
    ? {}
    : { offRamp: SandboxContract<of.OffRamp> })

export async function setup<TOverrides extends RouterSetupOverrides = {}>(
  blockchain: Blockchain,
  options?: RouterSetupOptions<TOverrides>,
): Promise<RouterSetupResultFor<TOverrides>> {
  const opts = (options ?? {}) as RouterSetupOptions<TOverrides>

  blockchain.verbosity = {
    print: true,
    blockchainLogs: false,
    vmLogs: 'none',
    debugLogs: true,
  }
  if (process.env['COVERAGE'] === 'true') {
    blockchain.enableCoverage()
    blockchain.verbosity.vmLogs = 'vm_logs_verbose'
  }

  const deployer = opts.deployer ?? (await blockchain.treasury('deployer'))
  const sender = opts.sender ?? (await blockchain.treasury('sender'))
  const receiver = opts.receiver ?? (await blockchain.treasury('receiver'))
  let merkleRootCodeRaw = await contractCode.ccip.local('MerkleRoot')

  // Populate the emulator library code
  // https://docs.ton.org/v3/documentation/data-formats/tlb/library-cells#testing-in-the-blueprint
  const _libs = Dictionary.empty(Dictionary.Keys.BigUint(256), Dictionary.Values.Cell())
  _libs.set(BigInt(`0x${merkleRootCodeRaw.hash().toString('hex')}`), merkleRootCodeRaw)
  const libs = beginCell().storeDictDirect(_libs).endCell()
  blockchain.libs = libs
  const router =
    opts.router ??
    (await deployRouterInstance(blockchain, deployer, {
      rmnOwner: opts.rmnOwner,
      cursePolicy: opts.cursePolicy,
    }))
  const feeQuoter = opts.feeQuoter ?? (await deployFeeQuoterInstance(blockchain, deployer))
  const tokenAdminRegistry = opts.tokenAdminRegistry ?? deployer.address
  const onRamp =
    opts.onRamp ??
    (await deployOnRampInstance(
      blockchain,
      deployer,
      router.address,
      feeQuoter.address,
      tokenAdminRegistry,
    ))

  const offRamp =
    opts.offRamp ??
    (await deployOffRampInstance(
      blockchain,
      deployer,
      router.address,
      feeQuoter.address,
      tokenAdminRegistry,
    ))

  if (!opts.skipRouterOnRampConfig) {
    await configureRouterWithOnRamp(router, deployer, onRamp.address, offRamp.address)
  }

  const result: RouterSetupResultBase & {
    feeQuoter?: SandboxContract<fq.FeeQuoter>
    onRamp?: SandboxContract<or.OnRamp>
    offRamp?: SandboxContract<of.OffRamp>
  } = {
    deployer,
    sender,
    receiver,
    router,
  }

  if (!opts.feeQuoter) {
    result.feeQuoter = feeQuoter as SandboxContract<fq.FeeQuoter>
  }

  if (!opts.onRamp) {
    result.onRamp = onRamp as SandboxContract<or.OnRamp>
  }

  if (!opts.offRamp) {
    result.offRamp = offRamp as SandboxContract<of.OffRamp>
  }

  return result as RouterSetupResultFor<TOverrides>
}

async function deployRouterInstance(
  blockchain: Blockchain,
  deployer: SandboxContract<TreasuryContract>,
  rmn?: { rmnOwner?: Address; cursePolicy?: rt.CursePolicy },
) {
  const rmnOwner = rmn?.rmnOwner ?? deployer.address
  const routerCode = await contractCode.ccip.local('Router')
  const data = rt.Storage.create({
    id: generateRandomContractId(),
    ownable: rt.Ownable2Step.create({
      owner: deployer.address,
      pendingOwner: null,
    }),
    onRamps: new Map(),
    offRamps: new Map(),
    rmnRemote: rt.RMNRemote.create({
      policy: rmn?.cursePolicy ?? createCursePolicy(rmnOwner),
      forwardUpdates: new Set(),
    }),
  })
  const router = blockchain.openContract(
    rt.Router.fromStorage(data, { overrideContractCode: routerCode }),
  )
  const result = await router.sendDeploy(deployer.getSender(), toNano('1'))
  expect(result.transactions).toHaveTransaction({
    from: deployer.address,
    to: router.address,
    deploy: true,
    success: true,
  })
  return router
}

async function deployFeeQuoterInstance(
  blockchain: Blockchain,
  deployer: SandboxContract<TreasuryContract>,
) {
  const code = await contractCode.ccip.local('FeeQuoter')
  const data = fq.Storage.create({
    id: generateRandomContractId(),
    ownable: fq.Ownable2Step.create({
      owner: deployer.address,
    }),
    allowedPriceUpdaters: new Set(),
    maxFeeJuelsPerMsg: 100000000n,
    linkToken: LINK_TOKEN,
    tokenPriceStalenessThreshold: 1000n,
    usdPerToken: new Map(),
    premiumMultiplierWeiPerEth: new Map(),
    destChainConfigs: new Map(),
  })

  const feeQuoter = blockchain.openContract(
    fq.FeeQuoter.fromStorage(data, { overrideContractCode: code }),
  )

  {
    const result = await feeQuoter.sendDeploy(deployer.getSender(), toNano('1'))
    expect(result.transactions).toHaveTransaction({
      from: deployer.address,
      to: feeQuoter.address,
      deploy: true,
      success: true,
    })
  }
  {
    const addPriceUpdaterResult = await feeQuoter.sendFeeQuoterAddPriceUpdater(
      deployer.getSender(),
      toNano('1'),
      { priceUpdater: deployer.address },
    )
    expect(addPriceUpdaterResult.transactions).toHaveTransaction({
      to: feeQuoter.address,
      success: true,
    })

    const result = await feeQuoter.sendFeeQuoterUpdatePrices(deployer.getSender(), toNano('1'), {
      updates: fq.PriceUpdates.create({
        gasPriceUpdates: [],
        tokenPriceUpdates: [
          fq.TokenPriceUpdate.create({
            sourceToken: FeeTokens.native,
            usdPerToken: Decimals.TESTING_VALUES.tokenPrice.eth,
          }),
          fq.TokenPriceUpdate.create({
            sourceToken: LINK_TOKEN,
            usdPerToken: Decimals.TESTING_VALUES.tokenPrice.link,
          }),
        ],
      }),
      sendExcessesTo: null,
    })
    expect(result.transactions).toHaveTransaction({
      to: feeQuoter.address,
      success: true,
    })
  }

  {
    const result = await feeQuoter.sendFeeQuoterUpdateDestChainConfigs(
      deployer.getSender(),
      toNano('1'),
      {
        updates: [
          fq.FeeQuoter_UpdateDestChainConfig.create({
            destChainSelector: ChainSelectors.testselectors.CHAINSEL_EVM_TEST_90000001,
            destChainConfig: fq.FeeQuoterDestChainConfig.create({
              isEnabled: true,
              maxNumberOfTokensPerMsg: 1n,
              maxDataBytes: 100n,
              maxPerMsgGasLimit: 100n,
              destGasOverhead: 0n,
              destGasPerPayloadByteBase: 0n,
              destGasPerPayloadByteHigh: 0n,
              destGasPerPayloadByteThreshold: 0n,
              destDataAvailabilityOverheadGas: 0n,
              destGasPerDataAvailabilityByte: 0n,
              destDataAvailabilityMultiplierBps: 0n,
              chainFamilySelector: ChainFamilySelectors.evm,
              defaultTokenFeeUsdCents: 0n,
              defaultTokenDestGasOverhead: 90000n,
              defaultTxGasLimit: 1n,
              gasMultiplierWeiPerEth: 0n,
              gasPriceStalenessThreshold: 0n,
              networkFeeUsdCents: 0n,
            }),
          }),
        ],
      },
    )
    expect(result.transactions).toHaveTransaction({
      to: feeQuoter.address,
      success: true,
    })
  }

  {
    // Seed a gas price for the dest chain: getValidatedGasPrice requires a timestamped
    // (non-zero) price entry, regardless of the staleness threshold. This must run after
    // the dest chain config exists — updatePrices ignores gas updates for unknown chains.
    const result = await feeQuoter.sendFeeQuoterUpdatePrices(deployer.getSender(), toNano('1'), {
      updates: fq.PriceUpdates.create({
        gasPriceUpdates: [
          fq.GasPriceUpdate.create({
            destChainSelector: ChainSelectors.testselectors.CHAINSEL_EVM_TEST_90000001,
            executionGasPrice: 1n,
            dataAvailabilityGasPrice: 1n,
          }),
        ],
        tokenPriceUpdates: [],
      }),
      sendExcessesTo: null,
    })
    expect(result.transactions).toHaveTransaction({
      to: feeQuoter.address,
      success: true,
    })
  }

  {
    const result = await feeQuoter.sendFeeQuoterUpdateFeeTokens(deployer.getSender(), toNano('1'), {
      add: new Map([[FeeTokens.native, fq.FeeToken.create({ premiumMultiplierWeiPerEth: 1n })]]),
      remove: [],
    })
    expect(result.transactions).toHaveTransaction({
      to: feeQuoter.address,
      success: true,
    })
  }

  return feeQuoter
}

async function deployOnRampInstance(
  blockchain: Blockchain,
  deployer: SandboxContract<TreasuryContract>,
  router: Address,
  feeQuoter: Address,
  tokenAdminRegistry: Address,
) {
  const data = or.OnRamp_Storage.create({
    id: generateRandomContractId(),
    ownable: or.Ownable2Step.create({
      owner: deployer.address,
    }),
    staticConfig: or.OnRamp_StaticConfig.create({
      chainSelector: ChainSelectors.testnet.ton,
      tokenAdminRegistry,
    }),
    config: or.OnRamp_DynamicConfig.create({
      feeQuoter,
      feeAggregator: deployer.address,
      allowlistAdmin: deployer.address,
      reserve: toNano('10'),
    }),
    destChainConfigs: new Map(),
  })

  const onRamp = blockchain.openContract(
    or.OnRamp.fromStorage(data, {
      overrideContractCode: await contractCode.ccip.local('OnRamp'),
    }),
  )

  {
    const result = await onRamp.sendDeploy(deployer.getSender(), toNano('1'))
    expect(result.transactions).toHaveTransaction({
      from: deployer.address,
      to: onRamp.address,
      deploy: true,
      success: true,
    })
  }

  {
    const config = {
      router,
      sequenceNumber: 0n,
      allowlistEnabled: false,
    }

    const result = await onRamp.sendOnRampUpdateDestChainConfigs(
      deployer.getSender(),
      toNano('1'),
      {
        updates: [
          or.OnRampUpdateDestChainConfig.create({
            destChainSelector: ChainSelectors.testselectors.CHAINSEL_EVM_TEST_90000001,
            router: config.router,
            allowlistEnabled: config.allowlistEnabled,
          }),
        ],
      },
    )
    expect(result.transactions).toHaveTransaction({
      from: deployer.address,
      to: onRamp.address,
      deploy: false,
      success: true,
    })
    assertLog(result.transactions, onRamp.address, LogTypes.DestChainSelectorAdded, {
      destChainSelector: ChainSelectors.testselectors.CHAINSEL_EVM_TEST_90000001,
    })
    assertLog(result.transactions, onRamp.address, LogTypes.DestChainConfigUpdated, {
      destChainSelector: ChainSelectors.testselectors.CHAINSEL_EVM_TEST_90000001,
      destChainConfig: config,
    })
  }

  return onRamp
}

async function deployOffRampInstance(
  blockchain: Blockchain,
  deployer: SandboxContract<TreasuryContract>,
  router: Address,
  feeQuoter: Address,
  tokenAdminRegistry: Address,
) {
  const data = of.Storage.create({
    id: generateRandomContractId(),
    ownable: of.Ownable2Step.create({
      owner: deployer.address,
      pendingOwner: null,
    }),
    config: of.OffRamp_StorageConfig.create({
      staticConfig: of.OffRamp_StaticConfig.create({
        rmnRouter: router,
        tokenAdminRegistry,
        chainSelector: ChainSelectors.testnet.ton,
      }),
      dynamicConfig: of.OffRamp_DynamicConfig.create({
        feeQuoter,
        permissionlessExecutionThresholdSeconds: 0n,
        minGasLimit: DEFAULT_MIN_GASLIMIT,
        minTTGasLimit: DEFAULT_MIN_TT_GASLIMIT,
      }),
    }),
    latestPriceSequenceNumber: 0n,
    ocr3Base: of.OCR3Base.create({
      chainId: 1n,
      commit: null,
      execute: null,
    }),
    cursedSubjects: of.CursedSubjects.create({
      data: new Set(),
    }),
    sourceChainConfigs: new Map(),
  })

  const offRamp = blockchain.openContract(
    of.OffRamp.fromStorage(data, {
      overrideContractCode: await contractCode.ccip.local('OffRamp'),
    }),
  )

  {
    const result = await offRamp.sendDeploy(deployer.getSender(), toNano('1'))
    expect(result.transactions).toHaveTransaction({
      from: deployer.address,
      to: offRamp.address,
      deploy: true,
      success: true,
    })
  }

  {
    const config = {
      router,
      sequenceNumber: 0n,
      allowlistEnabled: false,
    }

    const result = await offRamp.sendOffRampUpdateSourceChainConfigs(
      deployer.getSender(),
      toNano('1'),
      of.OffRamp_UpdateSourceChainConfigs.create({
        configs: [
          of.SourceChainConfigUpdate.create({
            sourceChainSelector: ChainSelectors.testselectors.CHAINSEL_EVM_TEST_90000001,
            config: of.SourceChainConfig.create({
              router: config.router,
              isEnabled: true,
              minSeqNr: 0n,
              isRMNVerificationDisabled: false,
              onRamp: EVM_ADDRESS,
            }),
          }),
        ],
      }),
    )
    expect(result.transactions).toHaveTransaction({
      from: deployer.address,
      to: offRamp.address,
      deploy: false,
      success: true,
    })
  }

  return offRamp
}

async function configureRouterWithOnRamp(
  router: SandboxContract<rt.Router>,
  deployer: SandboxContract<TreasuryContract>,
  onRamp: Address,
  offRamp: Address,
) {
  const result = await router.sendRouterApplyRampUpdates(deployer.getSender(), toNano('1'), {
    queryId: 0n,
    onRampUpdates: rt.OnRamps.create({
      destChainSelectors: [ChainSelectors.testselectors.CHAINSEL_EVM_TEST_90000001],
      onRamp,
    }),
    offRampAdds: rt.OffRamps.create({
      sourceChainSelectors: [ChainSelectors.testselectors.CHAINSEL_EVM_TEST_90000001],
      offRamp,
    }),
  })
  expect(result.transactions).toHaveTransaction({
    from: deployer.address,
    to: router.address,
    success: true,
  })

  assertLog(result.transactions, router.address, LogTypes.OnRampSet, {
    destChainSelectors: [ChainSelectors.testselectors.CHAINSEL_EVM_TEST_90000001],
    onRamp: onRamp,
  })
}
export async function deployRouterContract(
  blockchain: Blockchain,
  owner: SandboxContract<TreasuryContract>,
  codeOverride?: Cell,
  rmnOwner?: Address,
) {
  const code = codeOverride ?? (await contractCode.ccip.local('Router'))

  // Previous Router releases stored a single RMN admin and did not contain
  // the operation-specific caller sets. Build that exact layout when the
  // upgrade test deploys a historical code cell.
  if (codeOverride) {
    const rmnAdmin = rt.Ownable2Step.create({
      owner: rmnOwner ?? owner.address,
      pendingOwner: null,
    })
    const legacyRMN = beginCell()
    rt.Ownable2Step.store(rmnAdmin, legacyRMN)
    rt.CursedSubjects.store(rt.CursedSubjects.create({ data: new Set() }), legacyRMN)
    legacyRMN.storeDict(null)

    const data = beginCell()
    data.storeUint(generateRandomContractId(), 32)
    rt.Ownable2Step.store(
      rt.Ownable2Step.create({ owner: owner.address, pendingOwner: null }),
      data,
    )
    data.storeAddress(FeeTokens.native)
    data.storeDict(null)
    data.storeDict(null)
    data.storeRef(legacyRMN.endCell())
    const init = { code, data: data.endCell() }
    const contract = blockchain.openContract(rt.Router.fromAddress(contractAddress(0, init)))
    const deployer = await blockchain.treasury('deployer')
    await deployer.send({
      to: contract.address,
      value: toNano('1'),
      init,
      body: beginCell().endCell(),
    })
    return contract
  }

  const data = rt.Storage.create({
    id: generateRandomContractId(),
    ownable: rt.Ownable2Step.create({
      owner: owner.address,
    }),
    onRamps: new Map(),
    offRamps: new Map(),
    rmnRemote: rt.RMNRemote.create({
      policy: createCursePolicy(owner.address),
      forwardUpdates: new Set(),
    }),
  })

  const contract = blockchain.openContract(
    rt.Router.fromStorage(data, { overrideContractCode: code }),
  )
  const deployer = await blockchain.treasury('deployer')
  await contract.sendDeploy(deployer.getSender(), toNano('1'))
  return contract
}

// unit192 where 64 first bits are chain selector
export function genexecId(opts: {
  sourceChainSelector: bigint // 64 bits
  messageID: bigint // 128 bits
}): bigint {
  return (opts.sourceChainSelector << (192n - 64n)) | (opts.messageID >> 64n)
}

export async function contractsCoverageConfig(): Promise<ContractCoverageConfig[]> {
  return [
    {
      code: await contractCode.ccip.local('Router'),
      name: 'router',
    },
    {
      code: await contractCode.ccip.local('FeeQuoter'),
      name: 'feequoter',
    },
    {
      code: await contractCode.ccip.local('OnRamp'),
      name: 'onramp',
    },
    {
      code: await contractCode.ccip.local('OffRamp'),
      name: 'send_executor',
    },
  ]
}
