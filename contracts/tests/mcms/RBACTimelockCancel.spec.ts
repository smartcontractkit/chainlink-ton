import '@ton/test-utils'

import { Address, toNano } from '@ton/core'
import { SandboxContract, TreasuryContract } from '@ton/sandbox'

import { rbactl } from '../../testing/helpers/mcms'
import * as counter from '../../testing/helpers/examples/Counter'

import { BaseTestSetup, TestCode } from './BaseTest'

describe('MCMS - RBACTimelockCancelTest', () => {
  let baseTest: BaseTestSetup

  beforeAll(async () => {
    baseTest = await BaseTestSetup.beforeAll('cancel')
  })

  beforeEach(async () => {
    await baseTest.beforeEach()
  })

  it('should fail if non-canceller tries to cancel', async () => {
    // Try to cancel with executor role (should fail)
    const body = rbactl.builder.message.in.cancel
      .encode({
        queryId: 1n,
        id: BaseTestSetup.EMPTY_SALT,
      })
      .asCell()

    const result = await baseTest.bind.timelock.sendInternal(
      baseTest.acc.executorOne.getSender(),
      toNano('0.05'),
      body,
    )

    expect(result.transactions).toHaveTransaction({
      from: baseTest.acc.executorOne.address,
      to: baseTest.bind.timelock.address,
      success: false,
    })
  })

  it('should not be able to cancel finished operation', async () => {
    const call = {
      target: baseTest.bind.counter.address,
      value: toNano('0.12'),
      data: counter.builder.message.in.increaseCount.encode({ queryId: 1n }).asCell(),
    }
    const calls = BaseTestSetup.singletonCalls(call)

    // Schedule operation
    {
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
        success: true,
      })
    }

    // Wait for delay
    baseTest.warpTime(BaseTestSetup.MIN_DELAY + 1)

    // Execute operation
    {
      const executeBody = rbactl.builder.message.in.executeBatch
        .encode({
          queryId: 1n,
          calls,
          predecessor: BaseTestSetup.NO_PREDECESSOR,
          salt: BaseTestSetup.EMPTY_SALT,
        })
        .asCell()

      const result = await baseTest.bind.timelock.sendInternal(
        baseTest.acc.executorOne.getSender(),
        toNano('0.2'),
        executeBody,
      )

      expect(result.transactions).toHaveTransaction({
        from: baseTest.acc.executorOne.address,
        to: baseTest.bind.timelock.address,
        success: true,
      })

      // Verify counter was incremented
      expect(await baseTest.bind.counter.getValue()).toEqual(1)
    }

    // Get operation ID
    const operationBatch: rbactl.OperationBatch = {
      calls,
      predecessor: BaseTestSetup.NO_PREDECESSOR,
      salt: BaseTestSetup.EMPTY_SALT,
    }
    const operationID = await baseTest.bind.timelock.getHashOperationBatch(operationBatch)

    // Try to cancel finished operation (should fail)
    {
      const cancelBody = rbactl.builder.message.in.cancel
        .encode({
          queryId: 1n,
          id: operationID,
        })
        .asCell()

      const result = await baseTest.bind.timelock.sendInternal(
        baseTest.acc.cancellerOne.getSender(),
        toNano('0.05'),
        cancelBody,
      )

      expect(result.transactions).toHaveTransaction({
        from: baseTest.acc.cancellerOne.address,
        to: baseTest.bind.timelock.address,
        success: false,
      })
    }
  })

  it('should allow canceller to cancel operation', async () => {
    await cancelOperation(baseTest.acc.cancellerOne)
  })

  it('should allow admin to cancel operation', async () => {
    await cancelOperation(baseTest.acc.admin)
  })

  async function cancelOperation(canceller: SandboxContract<TreasuryContract>) {
    const call = {
      target: baseTest.bind.counter.address,
      value: toNano('0.05'),
      data: counter.builder.message.in.increaseCount.encode({ queryId: 1n }).asCell(),
    }
    const calls = BaseTestSetup.singletonCalls(call)

    // Schedule operation
    const scheduleBody = rbactl.builder.message.in.scheduleBatch
      .encode({
        queryId: 1n,
        calls,
        predecessor: BaseTestSetup.NO_PREDECESSOR,
        salt: BaseTestSetup.EMPTY_SALT,
        delay: BaseTestSetup.MIN_DELAY,
      })
      .asCell()

    const scheduleResult = await baseTest.bind.timelock.sendInternal(
      baseTest.acc.proposerOne.getSender(),
      toNano('0.05'),
      scheduleBody,
    )

    // Verify schedule was successful
    expect(scheduleResult.transactions).toHaveTransaction({
      from: baseTest.acc.proposerOne.address,
      to: baseTest.bind.timelock.address,
      success: true,
    })

    // Get operation ID
    const operationBatch: rbactl.OperationBatch = {
      calls,
      predecessor: BaseTestSetup.NO_PREDECESSOR,
      salt: BaseTestSetup.EMPTY_SALT,
    }
    const operationId = await baseTest.bind.timelock.getHashOperationBatch(operationBatch)

    // Verify operation exists
    expect(await baseTest.bind.timelock.isOperation(operationId)).toBe(true)

    // Cancel operation
    const cancelBody = rbactl.builder.message.in.cancel
      .encode({
        queryId: 1n,
        id: operationId,
      })
      .asCell()

    const cancelResult = await baseTest.bind.timelock.sendInternal(
      canceller.getSender(),
      toNano('0.05'),
      cancelBody,
    )

    expect(cancelResult.transactions).toHaveTransaction({
      from: canceller.address,
      to: baseTest.bind.timelock.address,
      success: true,
    })

    // Check for Cancelled confirmation
    const cancelTx = cancelResult.transactions.filter((t) => {
      const src = t.inMessage?.info.src! as Address
      return src && src.equals(baseTest.bind.timelock.address)
    })

    expect(cancelTx).toHaveLength(1)
    expect(cancelTx[0].inMessage).toBeDefined()

    const cancelMsg = cancelTx[0].inMessage!
    const opcode = cancelMsg.body.beginParse().preloadUint(32)
    const cancelledConfirmation = rbactl.builder.message.out.cancelled.load(
      cancelMsg.body.beginParse(),
    )

    expect(opcode.toString(16)).toEqual(rbactl.opcodes.out.Cancelled.toString(16))
    expect(cancelledConfirmation.queryId).toEqual(1)
    expect(cancelledConfirmation.id).toEqual(operationId)

    // Verify operation no longer exists
    expect(await baseTest.bind.timelock.isOperation(operationId)).toBe(false)
  }

  afterAll(async () => {
    if (process.env['COVERAGE'] === 'true') {
      await baseTest.generateCoverageArtifacts()
    }
  })
})
