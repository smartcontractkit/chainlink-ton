import { Blockchain, SandboxContract, TreasuryContract } from '@ton/sandbox'
import { toNano } from '@ton/core'
import '@ton/test-utils'

import { newWithdrawableSpec } from '../../lib/funding/WithdrawableSpec'
import * as UpgradeableSpec from '../../lib/versioning/UpgradeableSpec'
import * as TypeAndVersionSpec from '../../lib/versioning/TypeAndVersionSpec'
import {
  FACILITY_NAME,
  OFFRAMP_CONTRACT_VERSION,
  SUPPORTED_PREV_VERSIONS,
  ARTIFACT_NAME,
} from '../../../testing/helpers/ccip/OffRamp'
import * as ownable2step from '../../../testing/helpers/lib/access/Ownable2Step'
import * as ownable2StepSpec from '../../lib/access/Ownable2StepSpec'

import { contractCode } from '../../../testing/helpers/common/codeLoader'
import { deployLegacyOffRampContract, deployOffRampContract } from './OffRamp.Setup'
import * as of from '@chainlink/ton-ccip-contracts/bindings/OffRamp'
import * as ofManual from '../../../testing/helpers/ccip/OffRamp'
import { generateMockTonAddress, ZERO_ADDRESS } from '../../../testing/helpers/common/utils'
import { errorCode, facilityId } from '../../../testing/helpers/common/wrapperUtils'
import { crc32 } from 'zlib'
import { ChainSelectors } from '../../utils/Selectors'
import { PERMISSIONLESS_EXECUTION_THRESHOLD_SECONDS } from './OffRamp.Setup'

describe('OffRamp - TypeAndVersion Tests', () => {
  const currentVersionSpec = TypeAndVersionSpec.newInstance({
    type: FACILITY_NAME,
    version: OFFRAMP_CONTRACT_VERSION,
    deployContract: deployOffRampContract,
  })
  currentVersionSpec.run([
    {
      code: 'OffRamp',
      name: 'offramp',
    },
  ])
})

describe('OffRamp - Withdrawable Tests', () => {
  const withdrawableSpec = newWithdrawableSpec({
    getCode: () => contractCode.ccip.local('OffRamp'),
    ContractConstructor: of.OffRamp.fromAddress,
    ownershipErrorCode: ownable2step.Errors.OnlyCallableByOwner,
    deployContract: deployOffRampContract,
  })
  withdrawableSpec.run([
    {
      code: 'OffRamp',
      name: 'offramp',
    },
  ])
})

describe('OffRamp - Upgrade Tests', () => {
  const upgradeSpec = UpgradeableSpec.newUpgradeSpec({
    contractType: FACILITY_NAME,
    prevVersionConfigs: Object.entries(SUPPORTED_PREV_VERSIONS).map(([version, getCode]) => ({
      version,
      getCode,
      deploy: async (blockchain: Blockchain, owner: SandboxContract<TreasuryContract>) =>
        deployLegacyOffRampContract(blockchain, owner, await getCode()),
    })),
    currentVersion: OFFRAMP_CONTRACT_VERSION,
    getCurrentCode: () => contractCode.ccip.local(ARTIFACT_NAME),
    CurrentVersionConstructor: of.OffRamp.fromAddress,
    upgradeValue: toNano('0.05'),
    verifyMigration: async (offramp, owner) => {
      const config = await offramp.getConfig()
      expect(config.chainSelector).toBe(ChainSelectors.testnet.ton)
      expect(config.tokenAdminRegistry).toEqualAddress(ZERO_ADDRESS)
      expect(config.feeQuoter).toEqualAddress(owner.address)
      expect(config.permissionlessExecutionThresholdSeconds).toBe(
        PERMISSIONLESS_EXECUTION_THRESHOLD_SECONDS,
      )
      expect(await offramp.getRmnRouter()).toEqualAddress(owner.address)
    },
  })
  upgradeSpec.run([
    {
      code: 'OffRamp',
      name: 'offramp',
    },
  ])
})

describe('OffRamp - SetTokenAdminRegistry after migration', () => {
  let blockchain: Blockchain
  let owner: SandboxContract<TreasuryContract>
  let offramp: SandboxContract<of.OffRamp>

  beforeEach(async () => {
    blockchain = await Blockchain.create()
    owner = await blockchain.treasury('owner')
    const legacy = await deployLegacyOffRampContract(
      blockchain,
      owner,
      await SUPPORTED_PREV_VERSIONS['1.6.2'](),
    )
    offramp = blockchain.openContract(of.OffRamp.fromAddress(legacy.address))
    const result = await offramp.sendUpgradeableUpgrade(owner.getSender(), toNano('0.05'), {
      code: await contractCode.ccip.local('OffRamp'),
    })
    expect(result.transactions).toHaveTransaction({ to: offramp.address, success: true })
  })

  it('lets the owner set the registry exactly once', async () => {
    const registry = (await blockchain.treasury('registry')).address
    const set = await offramp.sendOffRampSetTokenAdminRegistry(owner.getSender(), toNano('0.05'), {
      tokenAdminRegistry: registry,
    })
    expect(set.transactions).toHaveTransaction({ to: offramp.address, success: true })
    expect((await offramp.getConfig()).tokenAdminRegistry).toEqualAddress(registry)

    const again = await offramp.sendOffRampSetTokenAdminRegistry(
      owner.getSender(),
      toNano('0.05'),
      {
        tokenAdminRegistry: owner.address,
      },
    )
    expect(again.transactions).toHaveTransaction({
      to: offramp.address,
      success: false,
      exitCode: Number(of.OffRamp.Errors['OffRamp_Error.TokenAdminRegistryAlreadySet']),
    })
    expect((await offramp.getConfig()).tokenAdminRegistry).toEqualAddress(registry)
  })

  it('rejects the zero address', async () => {
    const result = await offramp.sendOffRampSetTokenAdminRegistry(
      owner.getSender(),
      toNano('0.05'),
      {
        tokenAdminRegistry: ZERO_ADDRESS,
      },
    )
    expect(result.transactions).toHaveTransaction({
      to: offramp.address,
      success: false,
      exitCode: Number(of.OffRamp.Errors['OffRamp_Error.ZeroAddressNotAllowed']),
    })
  })

  it('rejects non-owners', async () => {
    const other = await blockchain.treasury('other')
    const result = await offramp.sendOffRampSetTokenAdminRegistry(
      other.getSender(),
      toNano('0.05'),
      {
        tokenAdminRegistry: other.address,
      },
    )
    expect(result.transactions).toHaveTransaction({ to: offramp.address, success: false })
    expect((await offramp.getConfig()).tokenAdminRegistry).toEqualAddress(ZERO_ADDRESS)
  })
})

describe('OffRamp - Current Version Tests', () => {
  const currentVersionSpec = UpgradeableSpec.newCurrentVersionSpec({
    contractType: FACILITY_NAME,
    currentVersion: OFFRAMP_CONTRACT_VERSION,
    getCurrentCode: () => contractCode.ccip.local(ARTIFACT_NAME),
    CurrentVersionConstructor: of.OffRamp.fromAddress,
    deployCurrentContract: deployOffRampContract,
  })
  currentVersionSpec.run('offramp')
})

describe('OffRamp - Ownable Tests', () => {
  it('supports ownable messages', async () => {
    const blockchain = await Blockchain.create()
    if (process.env['COVERAGE'] === 'true') {
      blockchain.enableCoverage()
      blockchain.verbosity.print = false
      blockchain.verbosity.vmLogs = 'vm_logs_verbose'
    }
    const deployer = await blockchain.treasury('deployer')
    const other = await blockchain.treasury('other')
    const offRamp = await deployOffRampContract(
      blockchain,
      deployer,
      await contractCode.ccip.local('OffRamp'),
      {
        feeQuoter: generateMockTonAddress(),
      },
    )

    await ownable2StepSpec.ownable2StepSpec(deployer, other, offRamp, {
      coverage: {
        blockchain,
        conf: [
          {
            code: await contractCode.ccip.local('OffRamp'),
            name: 'offramp',
          },
        ],
      },
    })
  })

  describe('OffRamp - Commit and Execute', () => {
    let blockchain: Blockchain
    let offRamp: SandboxContract<of.OffRamp>

    beforeAll(async () => {
      blockchain = await Blockchain.create()
      if (process.env['COVERAGE'] === 'true') {
        blockchain.enableCoverage()
        blockchain.verbosity.print = false
        blockchain.verbosity.vmLogs = 'vm_logs_verbose'
      }
      blockchain.now = 10000
      offRamp = await deployOffRampContract(
        blockchain,
        await blockchain.treasury('deployer'),
        await contractCode.ccip.local('OffRamp'),
      )
    })

    it('OffRamp should match facility name and ID', async () => {
      const facilityIdVal = await offRamp.getFacilityId()
      expect(facilityIdVal).toBe(BigInt(ofManual.FACILITY_ID))

      const [typeSlice] = await offRamp.getTypeAndVersion()
      const typeStr = typeSlice.loadStringTail()
      expect(typeStr).toBe(ofManual.FACILITY_NAME)

      expect(ofManual.FACILITY_ID).toEqual(facilityId(crc32(ofManual.FACILITY_NAME)))
    })

    it('OffRamp should match error code', async () => {
      const errorCodeVal = await offRamp.getErrorCode(0n)
      expect(errorCodeVal).toBe(BigInt(ofManual.ERROR_CODE))

      expect(ofManual.ERROR_CODE).toEqual(errorCode(crc32(ofManual.FACILITY_NAME)))
    })
  })
})
