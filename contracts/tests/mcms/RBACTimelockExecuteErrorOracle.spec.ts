import '@ton/test-utils'

import { toNano, Cell } from '@ton/core'
import { SandboxContract, TreasuryContract } from '@ton/sandbox'

import * as rbactl from '../../testing/helpers/mcms/RBACTimelock'
import * as counter from '../../testing/helpers/examples/Counter'
import * as ac from '../../testing/helpers/lib/access/AccessControl'

import { BaseTestSetup, TestCode } from './BaseTest'
import { generateRandomContractId } from '../../testing/helpers/common/utils'

describe('MCMS - RBACTimelockExecuteErrorOracleTest', () => {
  let baseTest: BaseTestSetup
  let counterTwo: SandboxContract<counter.ContractClient>

  let acc: {
    oracle: SandboxContract<TreasuryContract>
  }

  beforeAll(async () => {
    baseTest = await BaseTestSetup.beforeAll('error_oracle')
  })

  beforeEach(async () => {
    await baseTest.beforeEach()

    acc = { oracle: await baseTest.blockchain.treasury('oracle') }

    // Create second counter for batch operations
    const counterTwoData = {
      id: Number(generateRandomContractId()),
      value: 0,
      ownable: {
        owner: baseTest.bind.timelock.address,
        pendingOwner: null,
      },
    }
    counterTwo = baseTest.blockchain.openContract(
      counter.ContractClient.newFrom(counterTwoData, baseTest.code.counter),
    )
    const result = await counterTwo.sendInternal(
      baseTest.acc.deployer.getSender(),
      toNano('0.05'),
      Cell.EMPTY,
    )
    expect(result.transactions).toHaveTransaction({
      from: baseTest.acc.deployer.address,
      to: counterTwo.address,
      success: true,
    })
  })

  const _setupOracleRole = async () => {
    const r = await baseTest.bind.timelock.sendInternal(
      baseTest.acc.admin.getSender(),
      toNano('0.1'),
      ac.builder.message.in.grantRole
        .encode({
          queryId: 1n,
          role: rbactl.roles.oracle,
          account: acc.oracle.address,
        })
        .asCell(),
    )

    expect(r.transactions).toHaveTransaction({
      from: baseTest.acc.admin.address,
      to: baseTest.bind.timelock.address,
      success: true,
    })

    expect(await baseTest.bind.ac.getHasRole(rbactl.roles.oracle, acc.oracle.address)).toBe(true)
  }

  const scheduleBatch = async (batch: rbactl.OperationBatch, queryId: bigint) => {
    const r = await baseTest.bind.timelock.sendInternal(
      baseTest.acc.proposerOne.getSender(),
      toNano('0.05'),
      rbactl.builder.message.in.scheduleBatch
        .encode({
          queryId,
          calls: batch.calls,
          predecessor: batch.predecessor,
          salt: batch.salt,
          delay: BaseTestSetup.MIN_DELAY,
        })
        .asCell(),
    )

    expect(r.transactions).toHaveTransaction({
      from: baseTest.acc.proposerOne.address,
      to: baseTest.bind.timelock.address,
      success: true,
    })
  }

  const executeBatch = async (batch: rbactl.OperationBatch, queryId: bigint) => {
    const r = await baseTest.bind.timelock.sendInternal(
      baseTest.acc.executorOne.getSender(),
      toNano('0.2'),
      rbactl.builder.message.in.executeBatch
        .encode({
          queryId,
          calls: batch.calls,
          predecessor: batch.predecessor,
          salt: batch.salt,
        })
        .asCell(),
    )

    expect(r.transactions).toHaveTransaction({
      from: baseTest.acc.executorOne.address,
      to: baseTest.bind.timelock.address,
      success: true,
    })

    return r
  }

  const submitErrorReport = async (
    batch: rbactl.OperationBatch,
    queryId: bigint,
    txHash: bigint = 0n,
  ) =>
    baseTest.bind.timelock.sendInternal(
      acc.oracle.getSender(),
      toNano('0.12'),
      rbactl.builder.message.in.submitErrorReport
        .encode({
          queryId,
          opBatch: batch,
          opTxHash: txHash,
          errorTxHash: txHash,
          errorCode: 1337,
        })
        .asCell(),
    )

  it('should allow admin to transfer oracle role', async () => {
    expect(await baseTest.bind.ac.getRoleMemberCount(rbactl.roles.oracle)).toEqual(0n)

    await _setupOracleRole()
  })

  it('should fail to transfer oracle role if not admin', async () => {
    expect(await baseTest.bind.ac.getRoleMemberCount(rbactl.roles.oracle)).toEqual(0n)

    const r = await baseTest.bind.timelock.sendInternal(
      baseTest.acc.deployer.getSender(),
      toNano('0.12'),
      ac.builder.message.in.grantRole
        .encode({
          queryId: 1n,
          role: rbactl.roles.oracle,
          account: baseTest.acc.deployer.address,
        })
        .asCell(),
    )

    expect(r.transactions).toHaveTransaction({
      from: baseTest.acc.deployer.address,
      to: baseTest.bind.timelock.address,
      success: false,
      exitCode: ac.Error.UnauthorizedAccount,
    })

    expect(await baseTest.bind.ac.getRoleMemberCount(rbactl.roles.oracle)).toEqual(0n)
  })

  it('should allow oracle to submit an error report and mark op as error', async () => {
    await _setupOracleRole()

    const incrementCall: rbactl.Call = {
      target: baseTest.bind.counter.address,
      value: toNano('0.12'),
      data: counter.builder.message.in.increaseCount.encode({ queryId: 1n }).asCell(),
    }
    const calls = BaseTestSetup.singletonCalls(incrementCall)
    const operationBatch: rbactl.OperationBatch = {
      calls,
      predecessor: BaseTestSetup.NO_PREDECESSOR,
      salt: BaseTestSetup.EMPTY_SALT,
    }

    await scheduleBatch(operationBatch, 1n)
    baseTest.warpTime(BaseTestSetup.MIN_DELAY + 1)
    const executed = await executeBatch(operationBatch, 2n)

    expect(executed.transactions).toHaveTransaction({
      from: baseTest.bind.timelock.address,
      to: baseTest.bind.counter.address,
      success: true,
    })
    expect(await baseTest.bind.counter.getValue()).toEqual(1)

    const operationId = await baseTest.bind.timelock.getHashOperationBatch(operationBatch)
    expect(await baseTest.bind.timelock.getTimestamp(operationId)).toEqual(rbactl.DONE_TIMESTAMP)

    const txHash = BigInt('0x' + executed.transactions[0].hash().toString('hex'))
    const reported = await submitErrorReport(operationBatch, 2n, txHash)
    expect(reported.transactions).toHaveTransaction({
      from: acc.oracle.address,
      to: baseTest.bind.timelock.address,
      success: true,
    })
    expect(await baseTest.bind.timelock.getTimestamp(operationId)).toEqual(rbactl.ERROR_TIMESTAMP)

    // The errored op cannot be re-executed.
    const reexecuteBody = rbactl.builder.message.in.executeBatch
      .encode({
        queryId: 3n,
        calls,
        predecessor: BaseTestSetup.NO_PREDECESSOR,
        salt: BaseTestSetup.EMPTY_SALT,
      })
      .asCell()
    const reexecuted = await baseTest.bind.timelock.sendInternal(
      baseTest.acc.executorOne.getSender(),
      toNano('0.12'),
      reexecuteBody,
    )
    expect(reexecuted.transactions).toHaveTransaction({
      from: baseTest.acc.executorOne.address,
      to: baseTest.bind.timelock.address,
      success: false,
      exitCode: rbactl.Error.OperationNotReady,
    })
  })

  it('should reject an error report for a non-pending done operation', async () => {
    await _setupOracleRole()

    const call: rbactl.Call = {
      target: baseTest.bind.counter.address,
      value: toNano('0.12'),
      data: counter.builder.message.in.increaseCount.encode({ queryId: 1n }).asCell(),
    }
    const calls = BaseTestSetup.singletonCalls(call)

    const first: rbactl.OperationBatch = {
      calls,
      predecessor: BaseTestSetup.NO_PREDECESSOR,
      salt: 1n,
    }
    const second: rbactl.OperationBatch = {
      calls,
      predecessor: BaseTestSetup.NO_PREDECESSOR,
      salt: 2n,
    }

    await scheduleBatch(first, 1n)
    await scheduleBatch(second, 2n)
    baseTest.warpTime(BaseTestSetup.MIN_DELAY + 1)

    await executeBatch(first, 3n)
    await executeBatch(second, 4n)

    const firstId = await baseTest.bind.timelock.getHashOperationBatch(first)
    const secondId = await baseTest.bind.timelock.getHashOperationBatch(second)

    // The second executed batch is the pending op; the first is historical.
    expect((await baseTest.bind.timelock.getOpPendingInfo()).opPendingId).toEqual(secondId)
    expect(await baseTest.bind.timelock.getTimestamp(firstId)).toEqual(rbactl.DONE_TIMESTAMP)
    expect(await baseTest.bind.timelock.getTimestamp(secondId)).toEqual(rbactl.DONE_TIMESTAMP)

    // A historical done op cannot be marked as errored.
    const rejected = await submitErrorReport(first, 5n)
    expect(rejected.transactions).toHaveTransaction({
      from: acc.oracle.address,
      to: baseTest.bind.timelock.address,
      success: false,
      exitCode: rbactl.Error.OperationNotPending,
    })
    expect(await baseTest.bind.timelock.getTimestamp(firstId)).toEqual(rbactl.DONE_TIMESTAMP)

    // The current pending op can still be reported.
    const accepted = await submitErrorReport(second, 6n)
    expect(accepted.transactions).toHaveTransaction({
      from: acc.oracle.address,
      to: baseTest.bind.timelock.address,
      success: true,
    })
    expect(await baseTest.bind.timelock.getTimestamp(secondId)).toEqual(rbactl.ERROR_TIMESTAMP)
  })

  afterAll(async () => {
    if (process.env['COVERAGE'] === 'true') {
      await baseTest.generateCoverageArtifacts()
    }
  })
})
