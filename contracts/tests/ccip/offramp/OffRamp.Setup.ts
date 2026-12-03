import {
  Cell,
  Address,
  toNano,
  beginCell,
  StateInit,
  contractAddress,
  AccountState,
} from '@ton/core'
import { Blockchain, SandboxContract, TreasuryContract } from '@ton/sandbox'
import { createCursePolicy, createEmptyCursePolicy } from '../../../testing/helpers/ccip/Router'
import { KeyPair } from '@ton/crypto'

import {
  generateMockTonAddress,
  uint8ArrayToBigInt,
  generateEd25519KeyPair,
  generateRandomContractId,
} from '../../../testing/helpers/common/utils'
import { contractCode } from '../../../testing/helpers/common/codeLoader'

import * as ocr from '../../../testing/helpers/lib/ocr/MultiOCR3Base'
import * as OCR3Logs from '../../../testing/helpers/lib/ocr/Logs'
import * as deployable from '../../../testing/helpers/lib/Deployable'
import { ChainSelectors } from '../../utils/Selectors'
import { setupTestFeeQuoter } from '../helpers/SetUp'
import { buildJettonLockBox, grantLockBoxOperatorRole, initJettonLockBox } from '../helpers/lockbox'

import * as rt from '@chainlink/ton-ccip-contracts/bindings/Router'
import * as of from '@chainlink/ton-ccip-contracts/bindings/OffRamp'
import * as fq from '@chainlink/ton-ccip-contracts/bindings/FeeQuoter'
import * as tr from '../../../testing/wrappers/ccip/TestReceiver'
import { JettonLockBox } from '@chainlink/ton-ccip-contracts/bindings/pool/JettonLockBox'
import * as lrp from '@chainlink/ton-ccip-contracts/bindings/pool/LockReleaseLockboxTokenPool'
import * as tp from '@chainlink/ton-ccip-contracts/bindings/pool/TokenPool'
import * as trg from '@chainlink/ton-ccip-contracts/bindings/TokenAdminRegistryEntry'
import * as tar from '@chainlink/ton-ccip-contracts/bindings/TokenAdminRegistry'
import { Costs } from '../../../testing/helpers/ccip/TokenAdminRegistry'
import * as da from '@chainlink/ton-ccip-contracts/bindings/account/DepositAccount'
import * as cct from '@chainlink/ton-ccip-contracts/bindings/cct/JettonMinter'
import { JettonWallet } from '@chainlink/ton-ccip-contracts/bindings/cct/JettonWallet'

export const PERMISSIONLESS_EXECUTION_THRESHOLD_SECONDS = BigInt(60)

import * as CrossChainAddressCodec from '../../../testing/helpers/ccip/CrossChainAddressCodec'

import * as CCIPLogs from '../../../testing/helpers/ccip/Logs'
import generateMessageID, {
  getMetadataHash,
} from '../../../testing/helpers/ccip/offramp/generateMessageID'
import { MerkleHelper } from '../../lib/merkle_proof/helpers/MerkleMultiProofHelper'
import { assertLog } from '../../Logs'
import {
  executeValue,
  Costs as OffRampCosts,
  DEFAULT_MIN_GASLIMIT,
  DEFAULT_MIN_TT_GASLIMIT,
  DEFAULT_TOKEN_DEST_GAS_AMOUNT,
} from '../../../testing/helpers/ccip/OffRamp'
import { Namespaces } from '@chainlink/ton-contracts/bindings/lib/Deployable'
import { deployable as deployableLib } from '@chainlink/ton-contracts'

export async function deployOffRampContract(
  blockchain: Blockchain,
  owner: SandboxContract<TreasuryContract>,
  code?: Cell,
  opts?: {
    feeQuoter?: Address
    tokenAdminRegistry?: Address
    rmnRouter?: Address
  },
): Promise<SandboxContract<of.OffRamp>> {
  const storage = of.Storage.create({
    id: generateRandomContractId(),
    ownable: of.Ownable2Step.create({
      owner: owner.address,
    }),
    config: of.OffRamp_StorageConfig.create({
      staticConfig: of.OffRamp_StaticConfig.create({
        rmnRouter: opts?.rmnRouter ?? owner.address, // used to determine who can send RMN updates
        tokenAdminRegistry: opts?.tokenAdminRegistry ?? owner.address,
        chainSelector: ChainSelectors.testnet.ton,
      }),
      dynamicConfig: of.OffRamp_DynamicConfig.create({
        feeQuoter: opts?.feeQuoter ?? owner.address, // placeholder
        permissionlessExecutionThresholdSeconds: PERMISSIONLESS_EXECUTION_THRESHOLD_SECONDS,
        minGasLimit: DEFAULT_MIN_GASLIMIT,
        minTTGasLimit: DEFAULT_MIN_TT_GASLIMIT,
      }),
    }),
    ocr3Base: of.OCR3Base.create({
      chainId: 1n,
      commit: null,
      execute: null,
    }),
    cursedSubjects: of.CursedSubjects.create({
      data: new Set(),
    }),
    sourceChainConfigs: new Map(),
    latestPriceSequenceNumber: 0n,
  })

  const offramp = blockchain.openContract(
    of.OffRamp.fromStorage(storage, {
      overrideContractCode: code ?? (await contractCode.ccip.local('OffRamp')),
    }),
  )

  let result = await offramp.sendDeploy(owner.getSender(), toNano('0.05'))
  expect(result.transactions).toHaveTransaction({
    from: owner.address,
    to: offramp.address,
    deploy: true,
    success: true,
  })
  return offramp
}

// Matches the 1.6.2 OffRamp shipped in releases 1.6.2 and 1.6.3. The legacy code
// parses the fixture before returning, so layout drift fails here.
export async function deployLegacyOffRampContract(
  blockchain: Blockchain,
  owner: SandboxContract<TreasuryContract>,
  code: Cell,
): Promise<SandboxContract<of.OffRamp>> {
  const deployables = beginCell()
    .storeAddress(owner.address)
    .storeRef(beginCell().endCell())
    .storeRef(beginCell().endCell())
    .storeRef(beginCell().endCell())
    .endCell()
  const data = beginCell()
  data.storeUint(generateRandomContractId(), 32)
  of.Ownable2Step.store(of.Ownable2Step.create({ owner: owner.address, pendingOwner: null }), data)
  data.storeRef(deployables)
  data.storeAddress(owner.address)
  data.storeRef(
    of.OCR3Base.toCell(of.OCR3Base.create({ chainId: 1n, commit: null, execute: null })),
  )
  of.CursedSubjects.store(of.CursedSubjects.create({ data: new Set() }), data)
  data.storeUint(ChainSelectors.testnet.ton, 64)
  data.storeUint(PERMISSIONLESS_EXECUTION_THRESHOLD_SECONDS, 32)
  data.storeDict(null)
  data.storeUint(0n, 64)

  const init = { code, data: data.endCell() }
  const offramp = blockchain.openContract(of.OffRamp.fromAddress(contractAddress(0, init)))
  const result = await owner.send({
    to: offramp.address,
    value: toNano('0.05'),
    init,
    // Legacy OffRamp_SetDynamicConfig: loads and stores the full root storage.
    body: beginCell()
      .storeUint(0x95bc5a5c, 32)
      .storeUint(0n, 64)
      .storeAddress(owner.address)
      .storeUint(PERMISSIONLESS_EXECUTION_THRESHOLD_SECONDS, 32)
      .endCell(),
  })
  expect(result.transactions).toHaveTransaction({
    from: owner.address,
    to: offramp.address,
    deploy: true,
    success: true,
  })
  // Fully parses the deployables cell.
  await blockchain.runGetMethod(offramp.address, 'deployableHashes')
  return offramp
}
export const createSignatures = (
  signerList: KeyPair[],
  hash: Buffer<ArrayBufferLike>,
): of.SignatureEd25519[] => {
  return signerList.map((signer) => {
    const sig = ocr.createSignature(signer, hash)
    return of.SignatureEd25519.create(sig)
  })
}

export function getMerkleRootID(root: bigint) {
  return beginCell().storeUint(root, 256)
}

export function getDefaultMetadataHash(sourceChainSelector: bigint): bigint {
  return getMetadataHash(sourceChainSelector, ChainSelectors.testnet.ton, EVM_ONRAMP_ADDRESS_TEST)
}

export const EVM_SENDER_ADDRESS_TEST = beginCell()
  .storeBuffer(Buffer.from('1a5fdbc891c5d4e6ad68064ae45d43146d4f9f3a', 'hex'), 20)
  .asSlice()

export const EVM_ONRAMP_ADDRESS_TEST = beginCell()
  .storeBuffer(Buffer.from('111111c891c5d4e6ad68064ae45d43146d4f9f3a', 'hex'), 20)
  .asSlice()

export class OffRampTestSetup {
  signersPublicKeys: bigint[]

  // Constants and configuration
  configDigest: bigint = 0x0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcden
  public readonly SOURCE_CHAIN_SELECTOR: bigint =
    ChainSelectors.testselectors.CHAINSEL_EVM_TEST_90000001

  public offRamp: SandboxContract<of.OffRamp> = null as any
  public router: SandboxContract<rt.Router> = null as any
  public receiver: SandboxContract<tr.TestReceiver> = null as any
  public registry: SandboxContract<tar.TokenAdminRegistry> = null as any
  public tokenAdminRegistry: Address = generateMockTonAddress()
  private static nextRegistryId = 0n

  public readonly DEFAULT_GAS_LIMIT = toNano('0.03')

  constructor(
    public readonly blockchain: Blockchain,
    public readonly deployer: SandboxContract<TreasuryContract>,
    public readonly code: {
      merkleRoot: Cell
      offRamp: Cell
      router: Cell
      feeQuoter: Cell
      receiveExecutor: Cell
      tokenRegistry: Cell
      deployable: Cell
    },
    public readonly transmitters: SandboxContract<TreasuryContract>[],
    public readonly signers: KeyPair[],
    public readonly feeQuoter: SandboxContract<fq.FeeQuoter>,
  ) {
    this.signersPublicKeys = this.signers.map((signer) => uint8ArrayToBigInt(signer.publicKey))
  }

  static async Init(blockchain: Blockchain): Promise<OffRampTestSetup> {
    const deployer = await blockchain.treasury('deployer')
    return new OffRampTestSetup(
      blockchain,
      deployer,
      {
        deployable: await contractCode.ccip.local('Deployable'),
        merkleRoot: await contractCode.ccip.local('MerkleRoot'),
        offRamp: await contractCode.ccip.local('OffRamp'),
        router: await contractCode.ccip.local('Router'),
        feeQuoter: await contractCode.ccip.local('FeeQuoter'),
        receiveExecutor: await contractCode.ccip.local('ReceiveExecutor'),
        tokenRegistry: await contractCode.ccip.local('TokenAdminRegistryEntry'),
      },
      await Promise.all([
        blockchain.treasury('transmitter1'),
        blockchain.treasury('transmitter2'),
        blockchain.treasury('transmitter3'),
        blockchain.treasury('transmitter4'),
      ]),
      await Promise.all([
        generateEd25519KeyPair(),
        generateEd25519KeyPair(),
        generateEd25519KeyPair(),
        generateEd25519KeyPair(),
      ]),
      await setupTestFeeQuoter(deployer, blockchain),
    )
  }

  async SetupContracts() {
    // Setup instances are reused across test cases. Deploy a fresh root so
    // deterministic TokenAdminRegistryEntry addresses cannot collide.
    this.registry = this.blockchain.openContract(
      tar.TokenAdminRegistry.fromStorage(
        {
          id: ++OffRampTestSetup.nextRegistryId,
          ownable: tar.Ownable2Step.create({ owner: this.deployer.address }),
        },
        { overrideContractCode: await contractCode.ccip.local('TokenAdminRegistry') },
      ),
    )
    await this.registry.sendDeploy(this.deployer.getSender(), toNano('0.1'))
    this.tokenAdminRegistry = this.registry.address

    // setup offramp
    {
      this.offRamp = await deployOffRampContract(
        this.blockchain,
        this.deployer,
        this.code.offRamp,
        {
          feeQuoter: this.feeQuoter.address,
          tokenAdminRegistry: this.tokenAdminRegistry,
        },
      )

      let resultFeeQuoterAddAuthorizedCaller = await this.feeQuoter.sendFeeQuoterAddPriceUpdater(
        this.deployer.getSender(),
        toNano('0.01'),
        { priceUpdater: this.offRamp.address },
      )
      expect(resultFeeQuoterAddAuthorizedCaller.transactions).toHaveTransaction({
        from: this.deployer.address,
        to: this.feeQuoter.address,
        success: true,
      })
    }
    // setup router
    //
    {
      let data = rt.Storage.create({
        id: generateRandomContractId(),
        ownable: rt.Ownable2Step.create({
          owner: this.deployer.address,
        }),
        onRamps: new Map(),
        offRamps: new Map(),
        rmnRemote: rt.RMNRemote.create({
          policy: createCursePolicy(this.deployer.address),
          forwardUpdates: new Set(),
        }),
      })

      this.router = this.blockchain.openContract(
        rt.Router.fromStorage(data, { overrideContractCode: this.code.router }),
      )

      const result = await this.router.sendDeploy(this.deployer.getSender(), toNano('1'))

      expect(result.transactions).toHaveTransaction({
        from: this.deployer.address,
        to: this.router.address,
        deploy: true,
        success: true,
      })

      // setup ramp
      const updateRampsResult = await this.router.sendRouterApplyRampUpdates(
        this.deployer.getSender(),
        toNano('1'),
        {
          queryId: 0n,
          offRampAdds: rt.OffRamps.create({
            sourceChainSelectors: [this.SOURCE_CHAIN_SELECTOR],
            offRamp: this.offRamp.address,
          }),
        },
      )
      expect(updateRampsResult.transactions).toHaveTransaction({
        from: this.deployer.address,
        to: this.router.address,
        success: true,
      })
    }

    // Deploy test receiver
    {
      let code = await contractCode.ccip.local('ccip.test.receiver')
      this.receiver = this.blockchain.openContract(
        tr.TestReceiver.fromStorage(
          {
            id: generateRandomContractId(),
            ownable: tr.Ownable2Step.create({ owner: this.deployer.address }),
            authorizedCaller: this.router.address,
            behavior: tr.TestReceiver_Behavior.Accept,
          },
          { overrideContractCode: code },
        ),
      )
      const result = await this.receiver.sendDeploy(this.deployer.getSender(), toNano('0.05'))
      expect(result.transactions).toHaveTransaction({
        from: this.deployer.address,
        to: this.receiver.address,
        deploy: true,
        success: true,
      })
    }
  }

  createDefaultOCRConfig(
    overrides: Partial<Omit<of.OCR3Base_SetOCR3Config, '$'>> = {},
  ): [bigint, of.OCR3Base_SetOCR3Config] {
    return [
      toNano('100'),
      of.OCR3Base_SetOCR3Config.create({
        configDigest: this.configDigest,
        ocrPluginType: ocr.OCR3_PLUGIN_TYPE_COMMIT,
        bigF: 1n,
        isSignatureVerificationEnabled: true,
        signers: this.signersPublicKeys,
        transmitters: this.transmitters.map((t) => t.address),
        ...overrides,
      }),
    ]
  }

  createDefaultUpdateSourceChainConfigs(
    overrides: Partial<Omit<of.SourceChainConfig, '$'>> = {},
  ): of.SourceChainConfigUpdate[] {
    return [
      of.SourceChainConfigUpdate.create({
        sourceChainSelector: this.SOURCE_CHAIN_SELECTOR,
        config: of.SourceChainConfig.create({
          router: this.router.address,
          isEnabled: true,
          minSeqNr: 1n,
          isRMNVerificationDisabled: true,
          onRamp: EVM_ONRAMP_ADDRESS_TEST,
          ...overrides,
        }),
      }),
      of.SourceChainConfigUpdate.create({
        sourceChainSelector: ChainSelectors.testselectors.CHAINSEL_EVM_TEST_90000002,
        config: of.SourceChainConfig.create({
          router: this.router.address,
          isEnabled: true,
          minSeqNr: 1n,
          isRMNVerificationDisabled: true,
          onRamp: EVM_ONRAMP_ADDRESS_TEST,
          ...overrides,
        }),
      }),
    ]
  }

  createTestMessage(
    sequenceNumber = 1n,
    messageId = 1n,
    receiverAddress = generateMockTonAddress(),
    data: bigint[] = [],
  ): of.Any2TVMRampMessage {
    const header = of.RampMessageHeader.create({
      messageId,
      sourceChainSelector: this.SOURCE_CHAIN_SELECTOR,
      destChainSelector: ChainSelectors.testnet.ton,
      sequenceNumber,
      nonce: 0n,
    })

    return of.Any2TVMRampMessage.create({
      header,
      sender: EVM_SENDER_ADDRESS_TEST,
      data: data,
      receiver: receiverAddress,
      gasLimit: this.DEFAULT_GAS_LIMIT,
      tokenAmounts: null,
    })
  }

  createMerkleRoot(minSeqNr: bigint, maxSeqNr: bigint, merkleRootBytes: bigint): of.MerkleRoot {
    return of.MerkleRoot.create({
      sourceChainSelector: this.SOURCE_CHAIN_SELECTOR,
      onRampAddress: EVM_ONRAMP_ADDRESS_TEST,
      minSeqNr,
      maxSeqNr,
      merkleRoot: merkleRootBytes,
    })
  }

  async setupOCRConfigs() {
    await this.setupOCRConfig(ocr.OCR3_PLUGIN_TYPE_COMMIT)
    await this.setupOCRConfig(ocr.OCR3_PLUGIN_TYPE_EXECUTE, {
      signers: [],
      isSignatureVerificationEnabled: false,
    })
    await this.setupSourceChainConfig()
  }

  async setupOCRConfig(
    ocrPluginType: bigint = ocr.OCR3_PLUGIN_TYPE_COMMIT,
    overrides: Partial<Omit<of.OCR3Base_SetOCR3Config, 'ocrPluginType' | '$'>> = {},
  ) {
    const result = await this.offRamp.sendOCR3BaseSetOCR3Config(
      this.deployer.getSender(),
      ...this.createDefaultOCRConfig({ ocrPluginType, ...overrides }),
    )
    expect(result.transactions).toHaveTransaction({
      from: this.deployer.address,
      to: this.offRamp.address,
      success: true,
    })

    assertLog(result.transactions, this.offRamp.address, OCR3Logs.LogTypes.OCR3BaseConfigSet, {
      ocrPluginType,
      configDigest: this.configDigest,
      signers: overrides.signers ?? this.signersPublicKeys,
      transmitters: this.transmitters.map((t) => t.address),
      bigF: 1,
    })

    return result
  }

  async setupSourceChainConfig(
    overrides: Partial<Omit<of.SourceChainConfig, '$'>> = {},
    isInitialSetup = true,
  ) {
    const configs = this.createDefaultUpdateSourceChainConfigs({ ...overrides })
    const result = await this.offRamp.sendOffRampUpdateSourceChainConfigs(
      this.deployer.getSender(),
      toNano('0.5'),
      {
        configs,
      },
    )
    expect(result.transactions).toHaveTransaction({
      from: this.deployer.address,
      to: this.offRamp.address,
      success: true,
    })

    if (isInitialSetup) {
      for (const config of configs) {
        assertLog(
          result.transactions,
          this.offRamp.address,
          CCIPLogs.LogTypes.SourceChainSelectorAdded,
          {
            sourceChainSelector: config.sourceChainSelector,
          },
        )
      }
    }

    for (const config of configs) {
      assertLog(
        result.transactions,
        this.offRamp.address,
        CCIPLogs.LogTypes.SourceChainConfigUpdated,
        {
          sourceChainSelector: config.sourceChainSelector,
          sourceChainConfig: {
            ...config.config,
            ...overrides,
            onRamp: config.config.onRamp,
            minSeqNr: expect.anything(),
          },
        },
      )
    }

    return result
  }

  // Helper to test commit report flow
  async commitReport(
    merkleRoots: of.MerkleRoot[],
    value: bigint = toNano('0.5'),
    sequenceBytes = 0x01,
    priceUpdates: of.PriceUpdates | null = null,
    expectSuccess = true,
    exitCode = 0,
  ) {
    // Build the CommitReport using the generated wrapper types
    const genReport = of.CommitReport.create({
      priceUpdates: priceUpdates ? of.PriceUpdates.create(priceUpdates) : null,
      merkleRoots,
    })

    const reportContext: ocr.ReportContext = {
      configDigest: this.configDigest,
      padding: 0n,
      sequenceBytes,
    }
    const signatures = createSignatures(
      this.signers.slice(0, 2),
      ocr.hashReport(of.CommitReport.toCell(genReport), reportContext),
    )

    const result = await this.offRamp.sendOffRampCommit(this.transmitters[0].getSender(), value, {
      reportContext: of.ReportContext.create({
        configDigest: this.configDigest,
        sequenceBytes: BigInt(sequenceBytes),
      }),
      report: genReport,
      signatures,
    })
    if (expectSuccess) {
      expect(result.transactions).toHaveTransaction({
        from: this.transmitters[0].address,
        to: this.offRamp.address,
        success: true,
      })

      assertLog(result.transactions, this.offRamp.address, CCIPLogs.LogTypes.CommitReportAccepted, {
        merkleRoot: merkleRoots[0] ?? null,
        priceUpdates,
      })
    } else {
      expect(result.transactions).toHaveTransaction({
        from: this.transmitters[0].address,
        to: this.offRamp.address,
        exitCode: exitCode,
        success: false,
      })
    }

    return result
  }

  createExecuteReport(
    messages: of.Any2TVMRampMessage[],
    sourceChainSelector = this.SOURCE_CHAIN_SELECTOR,
    offchainTokenData?: Cell[][],
  ): of.ExecutionReport {
    // If not explicitly provided, auto-detect: messages with token transfers
    // require a non-empty per-message list (one entry per token transfer).
    let tokenData = offchainTokenData
    if (tokenData === undefined) {
      tokenData = messages.map((msg) =>
        msg.tokenAmounts ? msg.tokenAmounts.map(() => Cell.EMPTY) : [],
      )
    }
    return of.ExecutionReport.create({
      sourceChainSelector,
      messages,
      offchainTokenData: tokenData,
      proofs: [],
      proofFlagBits: 0n,
    })
  }

  // Helper to test execute report flow
  async executeReport(
    report: of.ExecutionReport,
    sequenceBytes = 0x02,
    expectSuccess = true,
    value?: bigint,
  ) {
    let totalGas = value ?? executeValue({ gasLimit: 0n, tokenAmounts: null })
    if (value === undefined && report.messages.length > 0) {
      totalGas = executeValue(report.messages[0])
    }
    const result = await this.offRamp.sendOffRampExecute(
      this.transmitters[0].getSender(),
      totalGas,
      {
        reportContext: of.ReportContext.create({
          configDigest: this.configDigest,
          sequenceBytes: BigInt(sequenceBytes),
        }),
        report,
      },
    )

    if (expectSuccess) {
      expect(result.transactions).toHaveTransaction({
        from: this.transmitters[0].address,
        to: this.offRamp.address,
        success: true,
      })
    }

    return result
  }

  async manualExecuteReport(
    report: of.ExecutionReport,
    gasOverride:
      | {
          receiverExecutionGasLimit?: bigint
          tokenGasOverrides?: bigint[]
        }
      | undefined = undefined,
    expectSuccess = true,
  ) {
    const msg = report.messages[0]
    const gasOverride_ = of.GasOverride.create({ ...gasOverride })
    let totalGas = max(msg.gasLimit, gasOverride_?.receiverExecutionGasLimit ?? 0n)
    if (msg.tokenAmounts != null) {
      totalGas += msg.tokenAmounts
        .map((ta: of.Any2TVMTokenTransfer) => ta.destGasAmount)
        .map((destGas: bigint, i) =>
          max(destGas, gasOverride_.tokenGasOverrides ? gasOverride_.tokenGasOverrides[i] : 0n),
        )
        .reduce((a: bigint, b: bigint) => a + b, 0n)
    }
    const result = await this.offRamp.sendOffRampManuallyExecute(
      this.transmitters[0].getSender(),
      totalGas + OffRampCosts.execute(msg.tokenAmounts != null && msg.tokenAmounts.length > 0),
      {
        report,
        gasOverride: gasOverride_,
      },
    )

    if (expectSuccess) {
      expect(result.transactions).toHaveTransaction({
        from: this.transmitters[0].address,
        to: this.offRamp.address,
        success: true,
      })
    }

    return result
  }

  async executeReportExpectingFailure(
    report: of.ExecutionReport,
    expectedErrorCode: number,
    sequenceBytes = 0x02,
  ) {
    const result = await this.executeReport(report, sequenceBytes, false)
    expect(result.transactions).toHaveTransaction({
      from: this.transmitters[0].address,
      to: this.offRamp.address,
      exitCode: expectedErrorCode,
      success: false,
    })
    return result
  }

  async setupAndCommitMessage(message: of.Any2TVMRampMessage) {
    const metadataHash = getDefaultMetadataHash(this.SOURCE_CHAIN_SELECTOR)
    const rootBytes = generateMessageID(message, metadataHash)
    const root = this.createMerkleRoot(1n, 1n, rootBytes)

    await this.setupOCRConfigs()
    await this.commitReport([root])

    return { root, metadataHash, rootBytes }
  }

  merkleRootAddress(root: of.MerkleRoot) {
    const data = deployable.builder.data.contractData
      .encode({
        owner: this.offRamp.address,
        id: deployable.builder.data.namespaced.encode({
          namespace: Namespaces.MerkleRoot,
          id: getMerkleRootID(root.merkleRoot),
        }),
      })
      .endCell()

    const init: StateInit = {
      code: this.code.deployable,
      data,
    }

    const workchain = 0
    return contractAddress(workchain, init)
  }
}

export class OffRampWithTokenPoolTestSetup extends OffRampTestSetup {
  public readonly DEFAULT_TOKEN_AMOUNT: bigint = toNano('5')

  public token: Address = generateMockTonAddress()
  public jettonMinter: SandboxContract<cct.JettonMinter> = null as any
  public jettonLockBox: SandboxContract<JettonLockBox> = null as any
  public tokenPool: SandboxContract<lrp.LockReleaseLockboxTokenPool> = null as any
  public tokenRegistry: SandboxContract<trg.TokenAdminRegistryEntry> = null as any
  // Register the remote chain config.
  public readonly sourcePoolAddress: rt.CrossChainAddress = CrossChainAddressCodec.FromBuffer(
    Buffer.from('source-pool'),
  )
  public readonly destTokenAddress: rt.CrossChainAddress = CrossChainAddressCodec.FromBuffer(
    Buffer.from('dest-token'),
  )

  constructor(
    public readonly blockchain: Blockchain,
    public readonly deployer: SandboxContract<TreasuryContract>,
    public readonly code: {
      merkleRoot: Cell
      offRamp: Cell
      router: Cell
      feeQuoter: Cell
      receiveExecutor: Cell
      tokenRegistry: Cell
      deployable: Cell
      tokenPool: Cell
      jettonMinter: Cell
      jettonWallet: Cell
    },
    public readonly transmitters: SandboxContract<TreasuryContract>[],
    public readonly signers: KeyPair[],
    public readonly feeQuoter: SandboxContract<fq.FeeQuoter>,
  ) {
    super(blockchain, deployer, code, transmitters, signers, feeQuoter)
  }

  static async Init(blockchain: Blockchain): Promise<OffRampWithTokenPoolTestSetup> {
    return new OffRampWithTokenPoolTestSetup(
      blockchain,
      await blockchain.treasury('deployer'),
      {
        deployable: await contractCode.ccip.local('Deployable'),
        merkleRoot: await contractCode.ccip.local('MerkleRoot'),
        offRamp: await contractCode.ccip.local('OffRamp'),
        router: await contractCode.ccip.local('Router'),
        feeQuoter: await contractCode.ccip.local('FeeQuoter'),
        receiveExecutor: await contractCode.ccip.local('ReceiveExecutor'),
        tokenRegistry: await contractCode.ccip.local('TokenAdminRegistryEntry'),
        tokenPool: await contractCode.ccip.local('LockReleaseLockboxTokenPool'),
        jettonMinter: await contractCode.ccip.local('ccip.cct.JettonMinter'),
        jettonWallet: await contractCode.ccip.local('ccip.cct.JettonWallet'),
      },
      await Promise.all([
        blockchain.treasury('transmitter1'),
        blockchain.treasury('transmitter2'),
        blockchain.treasury('transmitter3'),
        blockchain.treasury('transmitter4'),
      ]),
      await Promise.all([
        generateEd25519KeyPair(),
        generateEd25519KeyPair(),
        generateEd25519KeyPair(),
        generateEd25519KeyPair(),
      ]),
      await setupTestFeeQuoter(await blockchain.treasury('deployer'), blockchain),
    )
  }

  async SetupContracts() {
    await super.SetupContracts()
    this.jettonMinter = await this.setupJettonMinter()
    this.token = this.jettonMinter.address
    // The pool stores the lockbox address, so the lockbox has to exist (address-wise)
    // before the pool address can be derived. The lockbox address does not depend on
    // the pool, so there is no cycle.
    // The id is randomized because `SetupContracts` runs before every test on the same
    // blockchain: a stable address would reuse the already-initialized lockbox
    // (JettonLockBox_Error.ContractAlreadyInitialized).
    this.jettonLockBox = await buildJettonLockBox({
      blockchain: this.blockchain,
      minterAddress: this.token,
      initializer: this.deployer.address,
      id: generateRandomContractId(),
    })
    this.tokenPool = await this.setupTokenPool()
    // Releases are transferred from the lockbox's wallet, so the lockbox initiates them.
    this.tokenRegistry = await this.setupTokenRegistry(
      this.token,
      this.tokenPool.address,
      this.jettonLockBox.address,
    )
    // Mint tokens to the pool so it has balance to release.
    await this.mintTokensToPool(this.DEFAULT_TOKEN_AMOUNT * 10n)
  }

  /**
   * Derives the ReceiveExecutor contract address for a given message, matching
   * the OffRamp's `getOwnedReceiveExecutorContractId` + `getReceiverExecutorDeployAddress`.
   */
  receiveExecutorAddress(message: of.Any2TVMRampMessage, metadataHash?: bigint): Address {
    const messageId = generateMessageID(message, metadataHash ?? this.getDefaultMetadataHash())
    const messageIdSlice = beginCell().storeUint(messageId, 256).asSlice()
    const execId = beginCell()
      .storeUint(message.header.sourceChainSelector, 64)
      .storeUint(messageIdSlice.loadUintBig(192 - 64), 192 - 64)
      .endCell()
      .beginParse()
      .loadUintBig(192)

    const data = deployable.builder.data.contractData
      .encode({
        owner: this.offRamp.address,
        id: deployable.builder.data.namespaced.encode({
          namespace: Namespaces.ReceiveExecutor,
          id: beginCell().storeUint(execId, 192),
        }),
      })
      .endCell()

    const init: StateInit = {
      code: this.code.deployable,
      data,
    }

    return contractAddress(0, init)
  }

  // ---------------------------------------------------------------------------
  // Jetton minter helpers
  // ---------------------------------------------------------------------------

  /**
   * Deploys a CCT JettonMinter contract that backs the test token.
   * The minter's jetton wallet code is loaded from `this.code.jettonWallet`.
   */
  async setupJettonMinter(): Promise<SandboxContract<cct.JettonMinter>> {
    const minter = this.blockchain.openContract(
      cct.JettonMinter.fromStorage(
        {
          totalSupply: 0n,
          adminAddress: this.deployer.address,
          nextAdminAddress: null,
          jettonWalletCode: this.code.jettonWallet,
          metadataUri: 'test-token',
        },
        { overrideContractCode: this.code.jettonMinter },
      ),
    )

    const deployResult = await minter.sendTopUpTons(this.deployer.getSender(), toNano('0.1'), {})
    expect(deployResult.transactions).toHaveTransaction({
      from: this.deployer.address,
      to: minter.address,
      success: true,
    })

    return minter
  }

  /**
   * Mints jettons to the JettonLockBox's jetton wallet so the pool has balance to
   * release. For a lockbox pool the escrowed liquidity lives in the lockbox, not in
   * the pool's own wallet.
   */
  async mintTokensToPool(amount: bigint): Promise<void> {
    const mintResult = await this.jettonMinter.sendMintNewJettons(
      this.deployer.getSender(),
      toNano('1'),
      {
        mintRecipient: this.jettonLockBox.address,
        tonAmount: toNano('0.3'),
        internalTransferMsg: cct.InternalTransferStep.create({
          jettonAmount: amount,
          transferInitiator: this.deployer.address,
          sendExcessesTo: this.deployer.address,
          forwardTonAmount: 0n,
          forwardPayload: beginCell().storeBit(false).endCell().beginParse(),
        }),
      },
    )
    expect(mintResult.transactions).toHaveTransaction({
      from: this.jettonMinter.address,
      success: true,
    })
  }

  // ---------------------------------------------------------------------------
  // Token transfer helpers
  // ---------------------------------------------------------------------------

  /**
   * Derives the entry address for a token, matching the OffRamp's registry-root
   * derivation (Deployable namespace 3).
   */
  tokenRegistryAddress(token?: Address): Address {
    if (!token) {
      return this.tokenRegistry.address
    }
    return deployableLib.deriveAddress(
      this.tokenAdminRegistry,
      Namespaces.TokenRegistry,
      beginCell().storeAddress(token),
      this.code.deployable,
    )
  }

  /**
   * Registers the token at the registry root with the deployer as its active
   * administrator.
   */
  async setupTokenRegistry(
    token: Address,
    tokenPool: Address,
    transferInitiator: Address | null = null,
  ): Promise<SandboxContract<trg.TokenAdminRegistryEntry>> {
    await this.registry.sendTokenAdminRegistryRegisterToken(
      this.deployer.getSender(),
      Costs.registerToken,
      {
        tokenAddress: token,
        tokenInfo: tar.TokenRegistry_TokenInfo.create({
          tokenPool,
          transferInitiator,
          version: 1n,
        }),
        administrator: this.deployer.address,
      },
    )
    const accepted = await this.registry.sendTokenAdminRegistryAcceptAdminRole(
      this.deployer.getSender(),
      toNano('0.1'),
      { tokenAddress: token },
    )
    const registry = this.blockchain.openContract(
      trg.TokenAdminRegistryEntry.fromAddress(this.tokenRegistryAddress(token)),
    )
    expect(accepted.transactions).toHaveTransaction({
      from: this.registry.address,
      to: registry.address,
      success: true,
    })
    return registry
  }

  /**
   * Deploys a LockReleaseLockboxTokenPool configured for the given token and remote
   * chain, plus the JettonLockBox it escrows into.
   *
   * The lockbox is initialized and granted OPERATOR_ROLE for the pool before the
   * pool is deployed: the pool only ever *sends* to the lockbox, and the lockbox
   * authenticates it via `rbac.requireRole(OPERATOR_ROLE, sender)`.
   */
  async setupTokenPool(
    opts: {
      token?: Address
      remoteChainSelector?: bigint
      jettonWalletCode?: Cell
      tokenDecimals?: bigint
      rateLimitCapacity?: bigint
    } = {},
  ): Promise<SandboxContract<lrp.LockReleaseLockboxTokenPool>> {
    const token = opts.token ?? this.token
    const remoteChainSelector = opts.remoteChainSelector ?? this.SOURCE_CHAIN_SELECTOR
    const jettonWalletCode = opts.jettonWalletCode ?? this.code.jettonWallet
    const tokenDecimals = opts.tokenDecimals ?? 9n
    const rateLimitCapacity = opts.rateLimitCapacity ?? toNano('1000')

    const tokenPool = this.blockchain.openContract(
      lrp.LockReleaseLockboxTokenPool.fromStorage(
        {
          poolData: tp.TokenPool_Data.create({
            adminConfig: tp.TokenPool_AdminConfig.create({
              ownable: tp.Ownable2Step.create({
                owner: this.deployer.address,
              }),
              dynamicConfig: tp.TokenPool_DynamicConfig.create({
                router: this.router.address,
                rateLimitAdmin: this.deployer.address,
                feeAdmin: this.deployer.address,
              }),
              allowedDepositNamespaces: new Set(),
              jettonClient: tp.JettonClient.create({
                masterAddress: token,
                jettonWalletCode,
              }),
              allowedFinalityConfig: 0n,
            }),
            localPolicy: tp.TokenPool_LocalPolicy.create({
              cursePolicy: createEmptyCursePolicy(this.deployer.address),
            }),
            tokenDecimals,
            remoteChainConfigs: new Map(),
            tokenTransferFeeConfigs: new Map(),
            accruedFees: 0n,
          }),
          lockbox: this.jettonLockBox.address,
        },
        { overrideContractCode: this.code.tokenPool },
      ),
    )

    // Init the lockbox and authorize the pool, then deploy the pool itself.
    await initJettonLockBox({
      deployer: this.deployer,
      lockbox: this.jettonLockBox,
      minterAddress: token,
      operator: tokenPool.address,
      resolveWalletAddress: (owner) => this.jettonMinter.getWalletAddress(owner),
    })
    await grantLockBoxOperatorRole({
      blockchain: this.blockchain,
      deployer: this.deployer,
      lockbox: this.jettonLockBox,
      operator: tokenPool.address,
    })

    const deploymentResult = await tokenPool.sendDeploy(this.deployer.getSender(), toNano('0.05'))
    expect(deploymentResult.transactions).toHaveTransaction({
      from: this.deployer.address,
      to: tokenPool.address,
      success: true,
      deploy: true,
    })
    await tokenPool.sendTokenPoolInit(this.deployer.getSender(), toNano('0.1'), { queryId: 0n })
    expect(await tokenPool.getIsInitialized()).toBe(true)

    const chainUpdateResult = await tokenPool.sendTokenPoolApplyChainUpdates(
      this.deployer.getSender(),
      toNano('0.05'),
      {
        remoteChainSelectorsToRemove: [],
        chainsToAdd: [
          tp.TokenPool_ChainUpdate.create({
            remoteChainSelector,
            remotePoolAddresses: [this.sourcePoolAddress],
            remoteTokenAddress: this.destTokenAddress,
            rateLimitConfigs: tp.TokenPool_RateLimitConfigPair.create({
              outbound: tp.RateLimiter_Config.create({
                isEnabled: true,
                capacity: rateLimitCapacity,
                rate: rateLimitCapacity,
              }),
              inbound: tp.RateLimiter_Config.create({
                isEnabled: true,
                capacity: rateLimitCapacity,
                rate: rateLimitCapacity,
              }),
            }),
          }),
        ],
      },
    )

    expect(chainUpdateResult.transactions).toHaveTransaction({
      from: this.deployer.address,
      to: tokenPool.address,
      success: true,
    })

    return tokenPool
  }

  /**
   * Creates a test message with a single token transfer.
   */
  createTestMessageWithToken(
    opts: {
      token?: Address
      amount?: bigint
      sequenceNumber?: bigint
      messageId?: bigint
      receiverAddress?: Address
      data?: bigint[]
      sourcePoolAddress?: of.CrossChainAddress
      extraData?: Cell
      destGasAmount?: bigint
    } = {},
  ): of.Any2TVMRampMessage {
    const message = this.createTestMessage(
      opts.sequenceNumber ?? 1n,
      opts.messageId ?? 1n,
      opts.receiverAddress ?? this.receiver.address,
      opts.data ?? [],
    )

    message.tokenAmounts = [
      of.Any2TVMTokenTransfer.create({
        sourcePoolAddress:
          opts.sourcePoolAddress ?? CrossChainAddressCodec.FromBuffer(Buffer.from('source-pool')),
        token: opts.token ?? this.token,
        destGasAmount: opts.destGasAmount ?? DEFAULT_TOKEN_DEST_GAS_AMOUNT,
        extraData: opts.extraData ?? null,
        amount: opts.amount ?? this.DEFAULT_TOKEN_AMOUNT,
      }),
    ]

    return message
  }

  /**
   * The Router-owned deposit account where `token` released/minted for `receiver` is delivered.
   */
  receiverDepositAccount(receiver: Address = this.receiver.address, token: Address = this.token) {
    return deployableLib.deriveAddress(
      this.router.address,
      Namespaces.ReceiverAccount,
      beginCell().storeAddress(receiver).storeAddress(token),
      this.code.deployable,
    )
  }

  /**
   * Gets the balance of the given token for the given address
   */
  async getTokenBalance(
    opt: { receiver?: Address; token?: { minterAddress: Address; tokenPool: Address } } = {},
  ): Promise<bigint> {
    const depositAccount = this.receiverDepositAccount(
      opt.receiver ?? this.receiver.address,
      opt.token?.minterAddress ?? this.token,
    )
    const wallet = this.blockchain.openContract(
      JettonWallet.fromStorage(
        {
          status: 0n,
          jettonBalance: 0n,
          ownerAddress: depositAccount,
          minterAddress: opt.token?.minterAddress ?? this.token,
        },
        { overrideContractCode: this.code.jettonWallet },
      ),
    )
    const state = (await this.blockchain.getContract(wallet.address)).accountState
    if (state?.type === 'frozen') {
      throw new Error(`Wallet ${wallet.address.toString()} is frozen, cannot get balance`)
    }

    if (state?.type != 'active') {
      const result = await wallet.sendDeploy(this.deployer.getSender(), toNano('0.05'))
      expect(result.transactions).toHaveTransaction({
        from: this.deployer.address,
        to: wallet.address,
        deploy: true,
      })
    }

    const data = await wallet.getWalletData()
    return data.jettonBalance
  }

  walletAddress(opt: { address?: Address; token?: Address } = {}): Address {
    const wallet = JettonWallet.fromStorage(
      {
        status: 0n,
        jettonBalance: 0n,
        ownerAddress: opt.address ?? this.receiver.address,
        minterAddress: opt.token ?? this.token,
      },
      { overrideContractCode: this.code.jettonWallet },
    )
    return wallet.address
  }

  async disableToken(): Promise<void> {
    const result = await this.registry.sendTokenAdminRegistrySetPool(
      this.deployer.getSender(),
      toNano('0.1'),
      { tokenAddress: this.token, tokenPool: null },
    )

    expect(result.transactions).toHaveTransaction({
      from: this.tokenAdminRegistry,
      to: this.tokenRegistry.address,
      success: true,
    })
  }

  getDefaultMetadataHash(sourceChainSelector?: bigint): bigint {
    return getDefaultMetadataHash(sourceChainSelector ?? this.SOURCE_CHAIN_SELECTOR)
  }

  async updateRateLimit(capacity: bigint, rate: bigint) {
    const result = await this.tokenPool.sendTokenPoolSetRateLimitConfig(
      this.deployer.getSender(),
      toNano('0.05'),
      {
        updates: [
          tp.TokenPool_RateLimitConfigArgs.create({
            remoteChainSelector: this.SOURCE_CHAIN_SELECTOR,
            fastFinality: false,
            outboundRateLimiterConfig: tp.RateLimiter_Config.create({
              // note we don't need this to be enabled
              isEnabled: false,
              capacity: 0n,
              rate: 0n,
            }),
            inboundRateLimiterConfig: tp.RateLimiter_Config.create({
              isEnabled: true,
              capacity,
              rate,
            }),
          }),
        ],
      },
    )

    expect(result.transactions).toHaveTransaction({
      from: this.deployer.address,
      to: this.tokenPool.address,
      success: true,
    })
  }
}

export function generateMerkleRootBytes(
  messages: of.Any2TVMRampMessage[],
  metadataHash: bigint,
): bigint {
  let hashedMessages = messages.map((msg) => {
    return generateMessageID(msg, metadataHash)
  })

  let merkleHelper: MerkleHelper = new MerkleHelper()

  return merkleHelper.getMerkleRoot(hashedMessages)
}

// Helper to build CursedSubjects from an array of subject IDs
export function buildCursedSubjects(subjects: Set<bigint>): of.CursedSubjects {
  return of.CursedSubjects.create({ data: subjects })
}

function max(a: bigint, b: bigint): bigint {
  return a > b ? a : b
}
