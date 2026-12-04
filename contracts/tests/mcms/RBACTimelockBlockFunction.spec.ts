import '@ton/test-utils'

import { toNano, beginCell, Cell, Address } from '@ton/core'
import { BaseTestSetup, TestCode } from './BaseTest'

import { ac } from '../../testing/helpers/lib/access'
import { rbactl } from '../../testing/helpers/mcms'
import * as counter from '../../testing/helpers/examples/Counter'

describe('MCMS - RBACTimelockBlockFunctionTest', () => {
  let baseTest: BaseTestSetup

  beforeAll(async () => {
    baseTest = await BaseTestSetup.beforeAll('block_function')
  })

  beforeEach(async () => {
    await baseTest.beforeEach()
  })

  it('should fail if not admin tries to block function selector', async () => {
    // Try to block with proposer role (should fail)
    const body = rbactl.builder.message.in.blockFunctionSelector
      .encode({
        queryId: 1n,
        selector: counter.opcodes.in.IncreaseCount,
      })
      .asCell()

    const result = await baseTest.bind.timelock.sendInternal(
      baseTest.acc.proposerOne.getSender(),
      toNano('0.05'),
      body,
    )

    expect(result.transactions).toHaveTransaction({
      from: baseTest.acc.proposerOne.address,
      to: baseTest.bind.timelock.address,
      success: false,
      exitCode: ac.Error.UnauthorizedAccount,
    })
  })

  it('should block function selector', async () => {
    // Schedule operation should succeed first
    {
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
        success: true,
      })
    }

    // Block function selector
    {
      const blockBody = rbactl.builder.message.in.blockFunctionSelector
        .encode({
          queryId: 1n,
          selector: counter.opcodes.in.IncreaseCount,
        })
        .asCell()

      const result = await baseTest.bind.timelock.sendInternal(
        baseTest.acc.admin.getSender(),
        toNano('0.05'),
        blockBody,
      )

      expect(result.transactions).toHaveTransaction({
        from: baseTest.acc.admin.address,
        to: baseTest.bind.timelock.address,
        success: true,
      })

      // Check for FunctionSelectorBlocked confirmation
      const functionSelectorBlockedTx = result.transactions.filter((t) => {
        const src = t.inMessage?.info.src! as Address
        return src && src.equals(baseTest.bind.timelock.address)
      })

      expect(functionSelectorBlockedTx).toHaveLength(1)
      expect(functionSelectorBlockedTx[0].inMessage).toBeDefined()

      const functionSelectorBlockedMsg = functionSelectorBlockedTx[0].inMessage!
      const opcode = functionSelectorBlockedMsg.body.beginParse().preloadUint(32)
      const blockedConfirmation = rbactl.builder.message.out.functionSelectorBlocked.load(
        functionSelectorBlockedMsg.body.beginParse(),
      )

      expect(opcode.toString(16)).toEqual(rbactl.opcodes.out.FunctionSelectorBlocked.toString(16))
      expect(blockedConfirmation.queryId).toEqual(1)
      expect(blockedConfirmation.selector).toEqual(counter.opcodes.in.IncreaseCount)
    }

    // Make sure blocked function cannot be scheduled
    {
      const call = {
        target: baseTest.bind.counter.address,
        value: toNano('0.05'),
        data: counter.builder.message.in.increaseCount.encode({ queryId: 2n }).asCell(),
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
    }
  })

  it('should block zero selector (c4issue41)', async () => {
    const zeroSelector = 0x00000000

    // Block zero function selector
    {
      const blockBody = rbactl.builder.message.in.blockFunctionSelector
        .encode({
          queryId: 1n,
          selector: zeroSelector,
        })
        .asCell()

      const result = await baseTest.bind.timelock.sendInternal(
        baseTest.acc.admin.getSender(),
        toNano('0.05'),
        blockBody,
      )

      expect(result.transactions).toHaveTransaction({
        from: baseTest.acc.admin.address,
        to: baseTest.bind.timelock.address,
        success: true,
      })
    }

    // Make sure that zero selector cannot be scheduled
    {
      const call = {
        target: baseTest.bind.counter.address,
        value: toNano('0.05'),
        data: beginCell().storeUint(zeroSelector, 32).endCell(), // zero function selector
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
    }

    // Make sure that zero selector plus another zero cannot be scheduled
    {
      const call = {
        target: baseTest.bind.counter.address,
        value: toNano('0.05'),
        data: beginCell().storeUint(zeroSelector, 32).storeUint(0, 8).endCell(),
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
    }

    // Make sure that empty call *can* be scheduled
    {
      const call = {
        target: baseTest.bind.counter.address,
        value: toNano('0.05'),
        data: Cell.EMPTY,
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
        success: true,
      })
    }

    // Make sure that three zero bytes can be scheduled
    {
      const call = {
        target: baseTest.bind.counter.address,
        value: toNano('0.05'),
        data: beginCell().storeUint(0x000000, 24).endCell(), // 3 zero bytes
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
        success: true,
      })
    }
  })

  it('should unblock function selector', async () => {
    // Block Function
    {
      const blockBody = rbactl.builder.message.in.blockFunctionSelector
        .encode({
          queryId: 1n,
          selector: counter.opcodes.in.IncreaseCount,
        })
        .asCell()

      const result = await baseTest.bind.timelock.sendInternal(
        baseTest.acc.admin.getSender(),
        toNano('0.05'),
        blockBody,
      )

      expect(result.transactions).toHaveTransaction({
        from: baseTest.acc.admin.address,
        to: baseTest.bind.timelock.address,
        success: true,
      })
    }

    // Try schedule blocked function and expect it to revert
    {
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
    }

    // Unblock Function
    {
      const unblockBody = rbactl.builder.message.in.unblockFunctionSelector
        .encode({
          queryId: 1n,
          selector: counter.opcodes.in.IncreaseCount,
        })
        .asCell()

      const result = await baseTest.bind.timelock.sendInternal(
        baseTest.acc.admin.getSender(),
        toNano('0.05'),
        unblockBody,
      )

      expect(result.transactions).toHaveTransaction({
        from: baseTest.acc.admin.address,
        to: baseTest.bind.timelock.address,
        success: true,
      })

      // Check for FunctionSelectorUnblocked confirmation
      const functionSelectorUnblockedTx = result.transactions.filter((t) => {
        const src = t.inMessage?.info.src! as Address
        return src && src.equals(baseTest.bind.timelock.address)
      })

      expect(functionSelectorUnblockedTx).toHaveLength(1)
      expect(functionSelectorUnblockedTx[0].inMessage).toBeDefined()

      const functionSelectorUnblockedMsg = functionSelectorUnblockedTx[0].inMessage!
      const opcode = functionSelectorUnblockedMsg.body.beginParse().preloadUint(32)
      const unblockedConfirmation = rbactl.builder.message.out.functionSelectorUnblocked.load(
        functionSelectorUnblockedMsg.body.beginParse(),
      )

      expect(opcode.toString(16)).toEqual(rbactl.opcodes.out.FunctionSelectorUnblocked.toString(16))
      expect(unblockedConfirmation.queryId).toEqual(1)
      expect(unblockedConfirmation.selector).toEqual(counter.opcodes.in.IncreaseCount)
    }

    // Make sure unblocked function can be scheduled
    {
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
        success: true,
      })

      // Verify operation exists
      const operationBatch: rbactl.OperationBatch = {
        calls,
        predecessor: BaseTestSetup.NO_PREDECESSOR,
        salt: BaseTestSetup.EMPTY_SALT,
      }

      const operationID = await baseTest.bind.timelock.getHashOperationBatch(operationBatch)

      expect(await baseTest.bind.timelock.isOperation(operationID)).toBe(true)
    }
  })

  afterAll(async () => {
    if (process.env['COVERAGE'] === 'true') {
      await baseTest.generateCoverageArtifacts()
    }
  })
})
