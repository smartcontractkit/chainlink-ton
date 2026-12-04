import '@ton/test-utils'
import { Blockchain, BlockchainSnapshot, SandboxContract, TreasuryContract } from '@ton/sandbox'
import { Cell, toNano, beginCell } from '@ton/core'

import { asSnakedCell, generateRandomContractId } from '../../testing/helpers/common/utils'
import * as coverage from '../coverage/coverage'

import { mcms, rbactl } from '../../testing/helpers/mcms'
import { ac } from '../../testing/helpers/lib/access'
import * as counter from '../../testing/helpers/examples/Counter'

export type TestCode = {
  mcms: Cell
  timelock: Cell
  counter: Cell
}

export type TestAccounts = {
  deployer: SandboxContract<TreasuryContract>
  admin: SandboxContract<TreasuryContract>
  proposerOne: SandboxContract<TreasuryContract>
  proposerTwo: SandboxContract<TreasuryContract>
  executorOne: SandboxContract<TreasuryContract>
  executorTwo: SandboxContract<TreasuryContract>
  cancellerOne: SandboxContract<TreasuryContract>
  cancellerTwo: SandboxContract<TreasuryContract>
  bypasserOne: SandboxContract<TreasuryContract>
  bypasserTwo: SandboxContract<TreasuryContract>
}

export type TestContracts = {
  timelock: SandboxContract<rbactl.ContractClient>
  ac: SandboxContract<ac.ContractClient>
  counter: SandboxContract<counter.ContractClient>
}

export class BaseTestSetup {
  static readonly MIN_DELAY = 24 * 60 * 60 * 7
  static readonly NO_PREDECESSOR = 0n
  static readonly EMPTY_SALT = 0n

  blockchain: Blockchain
  code: TestCode
  acc: TestAccounts
  bind: TestContracts

  readonly testSuite: string
  testID = 0
  snapshot: BlockchainSnapshot

  constructor(testSuite: string) {
    this.blockchain = null as any
    this.code = null as any
    this.acc = null as any
    this.bind = null as any
    this.testSuite = testSuite
  }

  static async compileContracts(): Promise<TestCode> {
    return {
      mcms: await mcms.ContractClient.code(),
      timelock: await rbactl.ContractClient.code(),
      counter: await counter.ContractClient.code(),
    }
  }

  /**
   * Helper function that turns a single RBACTimelock.Call into a vector of calls.
   */
  static singletonCalls(call: rbactl.Call): Cell {
    const calls = [call]
    return asSnakedCell<rbactl.Call>(calls, (c) => rbactl.builder.data.call.encode(c))
  }

  /**
   * Create a call with a specific selector
   */
  encodeCallWithSelector(selector: number): Cell {
    return beginCell().storeUint(selector, 32).endCell()
  }

  /**
   * Initialize the blockchain and setup accounts
   */
  async initializeBlockchain(): Promise<void> {
    this.blockchain = await Blockchain.create()
    this.blockchain.now = 1
    this.blockchain.verbosity = {
      print: true,
      blockchainLogs: false,
      vmLogs: 'none',
      debugLogs: true,
    }
    if (process.env['COVERAGE'] === 'true') {
      this.blockchain.enableCoverage()
      this.blockchain.verbosity.print = false
      this.blockchain.verbosity.vmLogs = 'vm_logs_verbose'
    }

    // Set up accounts
    this.acc = {
      deployer: await this.blockchain.treasury('deployer'),
      admin: await this.blockchain.treasury('admin'),
      proposerOne: await this.blockchain.treasury('proposerOne'),
      proposerTwo: await this.blockchain.treasury('proposerTwo'),
      executorOne: await this.blockchain.treasury('executorOne'),
      executorTwo: await this.blockchain.treasury('executorTwo'),
      cancellerOne: await this.blockchain.treasury('cancellerOne'),
      cancellerTwo: await this.blockchain.treasury('cancellerTwo'),
      bypasserOne: await this.blockchain.treasury('bypasserOne'),
      bypasserTwo: await this.blockchain.treasury('bypasserTwo'),
    }

    this.bind = {
      timelock: null as any,
      ac: null as any,
      counter: null as any,
    }
  }

  /**
   * Setup the timelock contract with RBAC configuration
   */
  async setupTimelockContract(): Promise<void> {
    const rbacStorage: ac.ContractData = {
      roles: ac.builder.data.rolesDict(
        new Map([
          [
            rbactl.roles.admin,
            {
              adminRole: rbactl.roles.admin,
              membersLen: 0n,
              hasRole: ac.builder.data.hasRoleDict([]),
            },
          ],
          [
            rbactl.roles.proposer,
            {
              adminRole: rbactl.roles.admin,
              membersLen: 0n,
              hasRole: ac.builder.data.hasRoleDict([]),
            },
          ],
          [
            rbactl.roles.executor,
            {
              adminRole: rbactl.roles.admin,
              membersLen: 0n,
              hasRole: ac.builder.data.hasRoleDict([]),
            },
          ],
          [
            rbactl.roles.canceller,
            {
              adminRole: rbactl.roles.admin,
              membersLen: 0n,
              hasRole: ac.builder.data.hasRoleDict([]),
            },
          ],
          [
            rbactl.roles.bypasser,
            {
              adminRole: rbactl.roles.admin,
              membersLen: 0n,
              hasRole: ac.builder.data.hasRoleDict([]),
            },
          ],
        ]),
      ),
    }

    const data = {
      id: Number(generateRandomContractId()),
      initializer: this.acc.deployer.address,
      minDelay: BaseTestSetup.MIN_DELAY,
      executorRoleCheckEnabled: true,
      opPendingInfo: {
        validAfter: 0n,
        opFinalizationTimeout: 0,
        opPendingId: 0n,
        opPendingExecutionLt: 0n,
      },
      rbac: ac.builder.data.contractData.encode(rbacStorage).asCell(),
    }

    this.bind.timelock = this.blockchain.openContract(
      rbactl.ContractClient.newFrom(data, this.code.timelock),
    )
    this.bind.ac = this.blockchain.openContract(
      ac.ContractClient.createFromAddress(this.bind.timelock.address),
    )
  }

  /**
   * Setup the counter contract
   */
  async setupCounterContract(): Promise<void> {
    const data = {
      id: generateRandomContractId(),
      value: 0,
      ownable: {
        owner: this.bind.timelock.address,
        pendingOwner: null,
      },
    }
    this.bind.counter = this.blockchain.openContract(
      counter.ContractClient.newFrom(data, this.code.counter),
    )
  }

  /**
   * Deploy the timelock contract and verify deployment
   */
  async deployTimelockContract(): Promise<void> {
    const PROPOSERS = [this.acc.proposerOne.address, this.acc.proposerTwo.address]
    const EXECUTORS = [this.acc.executorOne.address, this.acc.executorTwo.address]
    const CANCELLERS = [this.acc.cancellerOne.address, this.acc.cancellerTwo.address]
    const BYPASSERS = [this.acc.bypasserOne.address, this.acc.bypasserTwo.address]

    const body = rbactl.builder.message.in.init
      .encode({
        queryId: 1n,
        minDelay: BaseTestSetup.MIN_DELAY,
        admin: this.acc.admin.address,
        proposers: PROPOSERS,
        executors: EXECUTORS,
        cancellers: CANCELLERS,
        bypassers: BYPASSERS,
        executorRoleCheckEnabled: true,
        opFinalizationTimeout: 0,
      })
      .asCell()
    const result = await this.bind.timelock.sendInternal(
      this.acc.deployer.getSender(),
      toNano('0.5'),
      body,
    )

    expect(result.transactions).toHaveTransaction({
      from: this.acc.deployer.address,
      to: this.bind.timelock.address,
      deploy: true,
      success: true,
    })

    expect(await this.bind.ac.getHasRole(rbactl.roles.admin, this.acc.admin.address)).toEqual(true)
    expect(await this.bind.ac.getRoleAdmin(rbactl.roles.admin)).toEqual(rbactl.roles.admin)
  }

  /**
   * Deploy the counter contract and verify deployment
   */
  async deployCounterContract() {
    const body = Cell.EMPTY
    const result = await this.bind.counter.sendInternal(
      this.acc.deployer.getSender(),
      toNano('0.05'),
      body,
    )

    expect(result.transactions).toHaveTransaction({
      from: this.acc.deployer.address,
      to: this.bind.counter.address,
      deploy: true,
      success: true,
    })
  }

  static async beforeAll(testsuite: string): Promise<BaseTestSetup> {
    const self = new BaseTestSetup(testsuite)
    self.code = await BaseTestSetup.compileContracts()
    await self.initializeBlockchain()
    await self.setupTimelockContract()
    await self.deployTimelockContract()
    await self.setupCounterContract()
    await self.deployCounterContract()
    self.snapshot = self.blockchain.snapshot()
    return self
  }

  async beforeEach() {
    await this.blockchain.loadFrom(this.snapshot)
  }

  /**
   * Move time forward by a specific period (in seconds)
   */
  warpTime(period: number) {
    this.blockchain.now = this.blockchain.now!! + period
  }

  async generateCoverageArtifacts(): Promise<void> {
    await coverage.generateCoverageArtifacts(
      this.blockchain,
      `rbac_${this.testSuite}_${this.testID++}`,
      [
        {
          code: this.code.mcms,
          name: 'mcms',
        },
        {
          code: this.code.timelock,
          name: 'timelock',
        },
      ],
    )
  }
}
