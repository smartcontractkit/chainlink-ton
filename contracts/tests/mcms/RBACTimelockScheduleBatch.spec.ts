import '@ton/test-utils'

import { Cell, toNano } from '@ton/core'
import { SandboxContract, TreasuryContract } from '@ton/sandbox'

import { asSnakedCell } from '../../testing/helpers/common/utils'

import { ac } from '../../testing/helpers/lib/access'
import { rbactl } from '../../testing/helpers/mcms'
import * as counter from '../../testing/helpers/examples/Counter'

import { BaseTestSetup, TestCode } from './BaseTest'

describe('MCMS - RBACTimelockScheduleBatchTest', () => {
  let baseTest: BaseTestSetup
  let calls: Cell

  beforeAll(async () => {
    baseTest = await BaseTestSetup.beforeAll('schedule_batch')
  })

  beforeEach(async () => {
    await baseTest.beforeEach()

    calls = asSnakedCell<rbactl.Call>(
      [
        {
          target: baseTest.bind.counter.address,
          value: 0n,
          data: counter.builder.message.in.increaseCount.encode({ queryId: 1n }).asCell(),
        },
        {
          target: baseTest.bind.counter.address,
          value: 0n,
          data: counter.builder.message.in.increaseCount.encode({ queryId: 2n }).asCell(),
        },
      ],
      (c) => rbactl.builder.data.call.encode(c),
    )
  })

  function CreateCallBatch(): [Cell[], Cell] {
    let calls: rbactl.Call[] = [
      {
        target: baseTest.bind.counter.address,
        value: toNano('0.05'),
        data: counter.builder.message.in.increaseCount.encode({ queryId: 1n }).asCell(),
      },
      {
        target: baseTest.bind.counter.address,
        value: toNano('0.05'),
        data: counter.builder.message.in.increaseCount.encode({ queryId: 2n }).asCell(),
      },
    ]

    return [
      calls.map((call) => rbactl.builder.data.call.encode(call).asCell()),
      asSnakedCell<rbactl.Call>(calls, (c) => rbactl.builder.data.call.encode(c)),
    ]
  }

  function CreateCallBatchOfSize(size: number): Cell {
    const calls: rbactl.Call[] = Array.from({ length: size }, (_, i) => ({
      target: baseTest.bind.counter.address,
      value: toNano('0.02'),
      data: counter.builder.message.in.increaseCount.encode({ queryId: BigInt(i + 1) }).asCell(),
    }))

    return asSnakedCell<rbactl.Call>(calls, (c) => rbactl.builder.data.call.encode(c))
  }

  it('should reject a batch of 127 calls', async () => {
    const calls = CreateCallBatchOfSize(rbactl.MAX_BATCH_CALLS + 1)

    const scheduleBody = rbactl.builder.message.in.scheduleBatch
      .encode({
        queryId: 1n,
        calls,
        predecessor: BaseTestSetup.NO_PREDECESSOR,
        salt: BaseTestSetup.EMPTY_SALT,
        delay: BaseTestSetup.MIN_DELAY,
      })
      .asCell()

    const result = await baseTest.bind.timelock.sendInternal(
      baseTest.acc.proposerOne.getSender(),
      toNano('1'),
      scheduleBody,
    )

    expect(result.transactions).toHaveTransaction({
      from: baseTest.acc.proposerOne.address,
      to: baseTest.bind.timelock.address,
      success: false,
      exitCode: rbactl.Error.BatchTooLarge,
    })

    const operationId = await baseTest.bind.timelock.getHashOperationBatch({
      calls,
      predecessor: BaseTestSetup.NO_PREDECESSOR,
      salt: BaseTestSetup.EMPTY_SALT,
    })
    expect(await baseTest.bind.timelock.isOperation(operationId)).toBe(false)
  })

  it('should schedule and execute a batch of 126 calls', async () => {
    const calls = CreateCallBatchOfSize(rbactl.MAX_BATCH_CALLS)
    const operationBatch: rbactl.OperationBatch = {
      calls,
      predecessor: BaseTestSetup.NO_PREDECESSOR,
      salt: BaseTestSetup.EMPTY_SALT,
    }

    const scheduleBody = rbactl.builder.message.in.scheduleBatch
      .encode({
        queryId: 1n,
        calls,
        predecessor: operationBatch.predecessor,
        salt: operationBatch.salt,
        delay: BaseTestSetup.MIN_DELAY,
      })
      .asCell()

    const scheduleResult = await baseTest.bind.timelock.sendInternal(
      baseTest.acc.proposerOne.getSender(),
      toNano('5'),
      scheduleBody,
    )

    expect(scheduleResult.transactions).toHaveTransaction({
      from: baseTest.acc.proposerOne.address,
      to: baseTest.bind.timelock.address,
      success: true,
    })

    const operationId = await baseTest.bind.timelock.getHashOperationBatch(operationBatch)
    expect(await baseTest.bind.timelock.isOperationPending(operationId)).toBe(true)

    baseTest.warpTime(BaseTestSetup.MIN_DELAY + 1)

    const executeBody = rbactl.builder.message.in.executeBatch
      .encode({
        queryId: 2n,
        calls,
        predecessor: operationBatch.predecessor,
        salt: operationBatch.salt,
      })
      .asCell()

    const executeResult = await baseTest.bind.timelock.sendInternal(
      baseTest.acc.executorOne.getSender(),
      toNano('1'),
      executeBody,
    )

    expect(executeResult.transactions).toHaveTransaction({
      from: baseTest.acc.executorOne.address,
      to: baseTest.bind.timelock.address,
      success: true,
    })
    expect(
      executeResult.externals.filter(
        (e) =>
          e.info.src.equals(baseTest.bind.timelock.address) &&
          e.info.dest?.value === BigInt(rbactl.opcodes.out.CallExecuted),
      ),
    ).toHaveLength(rbactl.MAX_BATCH_CALLS)
    expect(await baseTest.bind.timelock.getTimestamp(operationId)).toEqual(rbactl.DONE_TIMESTAMP)
    expect(await baseTest.bind.counter.getValue()).toEqual(rbactl.MAX_BATCH_CALLS)
  })

  it('should fail if non-proposer tries to schedule batch', async () => {
    const [callVec, calls] = CreateCallBatch()

    const scheduleBody = rbactl.builder.message.in.scheduleBatch
      .encode({
        queryId: 1n,
        calls,
        predecessor: BaseTestSetup.NO_PREDECESSOR,
        salt: BaseTestSetup.EMPTY_SALT,
        delay: BaseTestSetup.MIN_DELAY,
      })
      .asCell()

    // Try to schedule with executor role (should fail)
    const result = await baseTest.bind.timelock.sendInternal(
      baseTest.acc.executorOne.getSender(),
      toNano('0.05'),
      scheduleBody,
    )

    expect(result.transactions).toHaveTransaction({
      from: baseTest.acc.executorOne.address,
      to: baseTest.bind.timelock.address,
      success: false,
      exitCode: ac.Error.UnauthorizedAccount,
    })
  })

  it('should fail if batch contains blocked function', async () => {
    // Block the increment function selector
    const blockBody = rbactl.builder.message.in.blockFunctionSelector
      .encode({
        queryId: 1n,
        selector: counter.opcodes.in.IncreaseCount,
      })
      .asCell()

    await baseTest.bind.timelock.sendInternal(
      baseTest.acc.admin.getSender(),
      toNano('0.05'),
      blockBody,
    )

    // Try to schedule a batch with the blocked function
    const [callVec, calls] = CreateCallBatch()

    const scheduleBody = rbactl.builder.message.in.scheduleBatch
      .encode({
        queryId: 1n,
        calls,
        predecessor: BaseTestSetup.NO_PREDECESSOR,
        salt: BaseTestSetup.EMPTY_SALT,
        delay: BaseTestSetup.MIN_DELAY,
      })
      .asCell()

    const result = await baseTest.bind.timelock.sendInternal(
      baseTest.acc.proposerOne.getSender(),
      toNano('0.05'),
      scheduleBody,
    )

    expect(result.transactions).toHaveTransaction({
      from: baseTest.acc.proposerOne.address,
      to: baseTest.bind.timelock.address,
      success: false,
      exitCode: rbactl.Error.SelectorIsBlocked,
    })
  })

  it('should allow proposer to schedule batch operation', async () => {
    await scheduleBatchedOperation(baseTest.acc.proposerOne)
  })

  it('should allow admin to schedule batch operation', async () => {
    await scheduleBatchedOperation(baseTest.acc.admin)
  })

  async function scheduleBatchedOperation(scheduler: SandboxContract<TreasuryContract>) {
    const [callVec, calls] = CreateCallBatch()

    // Get operation ID before scheduling
    const operationBatch: rbactl.OperationBatch = {
      calls,
      predecessor: BaseTestSetup.NO_PREDECESSOR,
      salt: BaseTestSetup.EMPTY_SALT,
    }
    const batchedOperationID = await baseTest.bind.timelock.getHashOperationBatch(operationBatch)

    // Verify operation doesn't exist yet
    expect(await baseTest.bind.timelock.isOperation(batchedOperationID)).toBe(false)

    // Schedule the batch operation
    const scheduleBody = rbactl.builder.message.in.scheduleBatch
      .encode({
        queryId: 1n,
        calls,
        predecessor: BaseTestSetup.NO_PREDECESSOR,
        salt: BaseTestSetup.EMPTY_SALT,
        delay: BaseTestSetup.MIN_DELAY,
      })
      .asCell()

    const result = await baseTest.bind.timelock.sendInternal(
      scheduler.getSender(),
      toNano('0.05'),
      scheduleBody,
    )

    expect(result.transactions).toHaveTransaction({
      from: scheduler.address,
      to: baseTest.bind.timelock.address,
      success: true,
    })

    const externalsFromTimelock = result.externals.filter((e) => {
      return e.info.src.equals(baseTest.bind.timelock.address)
    })

    expect(externalsFromTimelock).toHaveLength(callVec.length)

    for (let i = 0; i < callVec.length; i++) {
      const call = callVec[i]
      expect(result.externals[i].info.dest?.value.toString(16)).toEqual(
        rbactl.opcodes.out.CallScheduled.toString(16),
      )

      const opcode = result.externals[i].body.beginParse().preloadUint(32)
      const callScheduled = rbactl.builder.message.out.callScheduled.load(
        result.externals[i].body.beginParse(),
      )

      expect(opcode.toString(16)).toEqual(rbactl.opcodes.out.CallScheduled.toString(16))
      expect(callScheduled.queryId).toEqual(1)
      expect(callScheduled.id).toEqual(batchedOperationID)
      expect(callScheduled.index).toEqual(i)
      expect(callScheduled.call).toEqual(call)
      expect(callScheduled.predecessor).toEqual(BaseTestSetup.NO_PREDECESSOR)
      expect(callScheduled.salt).toEqual(BaseTestSetup.EMPTY_SALT)
      expect(callScheduled.delay).toEqual(Number(BaseTestSetup.MIN_DELAY))
    }

    // Verify operation now exists
    expect(await baseTest.bind.timelock.isOperation(batchedOperationID)).toBe(true)

    // Verify operation is in pending state (scheduled but not yet executable)
    expect(await baseTest.bind.timelock.isOperationPending(batchedOperationID)).toBe(true)
    expect(await baseTest.bind.timelock.isOperationReady(batchedOperationID)).toBe(false)
    expect(await baseTest.bind.timelock.isOperationDone(batchedOperationID)).toBe(false)
  }

  afterAll(async () => {
    if (process.env['COVERAGE'] === 'true') {
      await baseTest.generateCoverageArtifacts()
    }
  })
})

describe('MCMS - RBACTimelockScheduleTest', () => {
  let baseTest: BaseTestSetup

  beforeAll(async () => {
    baseTest = await BaseTestSetup.beforeAll('schedule')
  })

  beforeEach(async () => {
    await baseTest.beforeEach()
  })

  it('should fail if non-proposer tries to schedule', async () => {
    const call = {
      target: baseTest.bind.counter.address,
      value: toNano('0.05'),
      data: counter.builder.message.in.increaseCount.encode({ queryId: 1n }).asCell(),
    }
    const calls = BaseTestSetup.singletonCalls(call)

    const scheduleBody = rbactl.builder.message.in.scheduleBatch
      .encode({
        queryId: 1n,
        calls,
        predecessor: BaseTestSetup.NO_PREDECESSOR,
        salt: BaseTestSetup.EMPTY_SALT,
        delay: BaseTestSetup.MIN_DELAY,
      })
      .asCell()

    // Try to schedule with a non-proposer account (should fail)
    const result = await baseTest.bind.timelock.sendInternal(
      baseTest.acc.executorOne.getSender(),
      toNano('0.05'),
      scheduleBody,
    )

    expect(result.transactions).toHaveTransaction({
      from: baseTest.acc.executorOne.address,
      to: baseTest.bind.timelock.address,
      success: false,
      exitCode: ac.Error.UnauthorizedAccount,
    })
  })

  it('should fail if scheduling a blocked function', async () => {
    // Block the increment function selector
    const blockBody = rbactl.builder.message.in.blockFunctionSelector
      .encode({
        queryId: 1n,
        selector: counter.opcodes.in.IncreaseCount,
      })
      .asCell()

    await baseTest.bind.timelock.sendInternal(
      baseTest.acc.admin.getSender(),
      toNano('0.05'),
      blockBody,
    )

    // Try to schedule the blocked function
    const call = {
      target: baseTest.bind.counter.address,
      value: toNano('0.05'),
      data: counter.builder.message.in.increaseCount.encode({ queryId: 1n }).asCell(),
    }
    const calls = BaseTestSetup.singletonCalls(call)

    const scheduleBody = rbactl.builder.message.in.scheduleBatch
      .encode({
        queryId: 1n,
        calls,
        predecessor: BaseTestSetup.NO_PREDECESSOR,
        salt: BaseTestSetup.EMPTY_SALT,
        delay: BaseTestSetup.MIN_DELAY,
      })
      .asCell()

    const result = await baseTest.bind.timelock.sendInternal(
      baseTest.acc.proposerOne.getSender(),
      toNano('0.05'),
      scheduleBody,
    )

    expect(result.transactions).toHaveTransaction({
      from: baseTest.acc.proposerOne.address,
      to: baseTest.bind.timelock.address,
      success: false,
      exitCode: rbactl.Error.SelectorIsBlocked,
    })
  })

  it('should fail if operation already scheduled', async () => {
    const call = {
      target: baseTest.bind.counter.address,
      value: toNano('0.05'),
      data: counter.builder.message.in.increaseCount.encode({ queryId: 1n }).asCell(),
    }
    const calls = BaseTestSetup.singletonCalls(call)

    const scheduleBody = rbactl.builder.message.in.scheduleBatch
      .encode({
        queryId: 1n,
        calls,
        predecessor: BaseTestSetup.NO_PREDECESSOR,
        salt: BaseTestSetup.EMPTY_SALT,
        delay: BaseTestSetup.MIN_DELAY,
      })
      .asCell()

    // Schedule operation first time
    const firstResult = await baseTest.bind.timelock.sendInternal(
      baseTest.acc.proposerOne.getSender(),
      toNano('0.05'),
      scheduleBody,
    )

    expect(firstResult.transactions).toHaveTransaction({
      from: baseTest.acc.proposerOne.address,
      to: baseTest.bind.timelock.address,
      success: true,
    })

    // Try to schedule the same operation again (should fail)
    const secondResult = await baseTest.bind.timelock.sendInternal(
      baseTest.acc.proposerOne.getSender(),
      toNano('0.05'),
      scheduleBody,
    )

    expect(secondResult.transactions).toHaveTransaction({
      from: baseTest.acc.proposerOne.address,
      to: baseTest.bind.timelock.address,
      success: false,
      exitCode: rbactl.Error.OperationAlreadyScheduled,
    })
  })

  it('should fail if delay is less than minimum delay', async () => {
    const call = {
      target: baseTest.bind.counter.address,
      value: toNano('0.05'),
      data: counter.builder.message.in.increaseCount.encode({ queryId: 1n }).asCell(),
    }
    const calls = BaseTestSetup.singletonCalls(call)

    const scheduleBody = rbactl.builder.message.in.scheduleBatch
      .encode({
        queryId: 1n,
        calls,
        predecessor: BaseTestSetup.NO_PREDECESSOR,
        salt: BaseTestSetup.EMPTY_SALT,
        delay: BaseTestSetup.MIN_DELAY - 1, // Less than minimum delay
      })
      .asCell()

    const result = await baseTest.bind.timelock.sendInternal(
      baseTest.acc.proposerOne.getSender(),
      toNano('0.05'),
      scheduleBody,
    )

    expect(result.transactions).toHaveTransaction({
      from: baseTest.acc.proposerOne.address,
      to: baseTest.bind.timelock.address,
      success: false,
      exitCode: rbactl.Error.InsufficientDelay,
    })
  })

  it('should allow proposer to schedule operation', async () => {
    await scheduleOperation(baseTest.acc.proposerOne)
  })

  it('should allow admin to schedule operation', async () => {
    await scheduleOperation(baseTest.acc.admin)
  })

  async function scheduleOperation(scheduler: SandboxContract<TreasuryContract>) {
    const call = {
      target: baseTest.bind.counter.address,
      value: toNano('0.05'),
      data: counter.builder.message.in.increaseCount.encode({ queryId: 1n }).asCell(),
    }
    const calls = BaseTestSetup.singletonCalls(call)

    const scheduleBody = rbactl.builder.message.in.scheduleBatch
      .encode({
        queryId: 1n,
        calls,
        predecessor: BaseTestSetup.NO_PREDECESSOR,
        salt: BaseTestSetup.EMPTY_SALT,
        delay: BaseTestSetup.MIN_DELAY,
      })
      .asCell()

    const result = await baseTest.bind.timelock.sendInternal(
      scheduler.getSender(),
      toNano('0.05'),
      scheduleBody,
    )

    expect(result.transactions).toHaveTransaction({
      from: scheduler.address,
      to: baseTest.bind.timelock.address,
      success: true,
    })

    // Get operation ID and verify it exists
    const operationBatch: rbactl.OperationBatch = {
      calls,
      predecessor: BaseTestSetup.NO_PREDECESSOR,
      salt: BaseTestSetup.EMPTY_SALT,
    }
    const operationID = await baseTest.bind.timelock.getHashOperationBatch(operationBatch)

    expect(await baseTest.bind.timelock.isOperation(operationID)).toBe(true)
  }

  afterAll(async () => {
    if (process.env['COVERAGE'] === 'true') {
      await baseTest.generateCoverageArtifacts()
    }
  })
})
