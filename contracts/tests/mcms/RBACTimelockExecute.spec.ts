import '@ton/test-utils'
import { toNano, beginCell, Cell } from '@ton/core'
import { internal, SandboxContract, SendMessageResult, TreasuryContract } from '@ton/sandbox'

import * as rbactl from '../../testing/helpers/mcms/RBACTimelock'
import { Timelock_BounceHandled } from '@chainlink/ton-mcms-contracts/bindings/Timelock'
import * as counter from '../../testing/helpers/examples/Counter'
import * as ac from '../../testing/helpers/lib/access/AccessControl'

import { BaseTestSetup } from './BaseTest'
import { asSnakedCell, generateRandomContractId } from '../../testing/helpers/common/utils'

describe('MCMS - RBACTimelockExecuteTest', () => {
  let baseTest: BaseTestSetup
  let counterTwo: SandboxContract<counter.ContractClient>

  beforeAll(async () => {
    baseTest = await BaseTestSetup.beforeAll('execute')
  })

  beforeEach(async () => {
    await baseTest.beforeEach()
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

  describe('Bypasser Execute Batch Tests', () => {
    it('should fail if non-bypasser tries to execute batch', async () => {
      const calls = BaseTestSetup.singletonCalls({
        target: baseTest.bind.counter.address,
        value: toNano('0.05'),
        data: counter.builder.message.in.increaseCount.encode({ queryId: 1n }).asCell(),
      })

      const body = rbactl.builder.message.in.bypasserExecuteBatch
        .encode({
          queryId: 1n,
          calls,
        })
        .asCell()

      // Try with proposer role (should fail)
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

    it('should reject a bypasser batch of 127 calls', async () => {
      const calls: rbactl.Call[] = Array.from({ length: rbactl.MAX_BATCH_CALLS + 1 }, (_, i) => ({
        target: baseTest.bind.counter.address,
        value: toNano('0.02'),
        data: counter.builder.message.in.increaseCount.encode({ queryId: BigInt(i + 1) }).asCell(),
      }))
      const encodedCalls = asSnakedCell<rbactl.Call>(calls, (c) =>
        rbactl.builder.data.call.encode(c),
      )

      const body = rbactl.builder.message.in.bypasserExecuteBatch
        .encode({
          queryId: 1n,
          calls: encodedCalls,
        })
        .asCell()

      const result = await baseTest.bind.timelock.sendInternal(
        baseTest.acc.bypasserOne.getSender(),
        toNano('1'),
        body,
      )

      expect(result.transactions).toHaveTransaction({
        from: baseTest.acc.bypasserOne.address,
        to: baseTest.bind.timelock.address,
        success: false,
        exitCode: rbactl.Error.BatchTooLarge,
      })
      expect(await baseTest.bind.counter.getValue()).toEqual(0)
    })

    it('should fail if one target reverts (invalid call)', async () => {
      // Create a call with invalid data that will cause failure
      const invalidCall: rbactl.Call = {
        target: baseTest.bind.counter.address,
        value: toNano('0.05'),
        data: beginCell().storeUint(0x99999999, 32).endCell(), // Invalid opcode
      }
      const calls = BaseTestSetup.singletonCalls(invalidCall)

      const body = rbactl.builder.message.in.bypasserExecuteBatch
        .encode({
          queryId: 1n,
          calls,
        })
        .asCell()

      const result = await baseTest.bind.timelock.sendInternal(
        baseTest.acc.admin.getSender(),
        toNano('0.15'), // need 0.1 TON extra to reserve for rent
        body,
      )

      expect(result.transactions).toHaveTransaction({
        from: baseTest.acc.admin.address,
        to: baseTest.bind.timelock.address,
        success: true,
      })

      expect(result.transactions).toHaveTransaction({
        from: baseTest.bind.timelock.address,
        to: baseTest.bind.counter.address,
        success: false,
      })

      expect(result.transactions).toHaveTransaction({
        from: baseTest.bind.counter.address,
        to: baseTest.bind.timelock.address,
        success: true,
        inMessageBounced: true,
      })
    })

    it('should allow bypasser to execute batch operations', async () => {
      await shouldAllowToExecuteBatchOperation(baseTest.acc.bypasserOne)
    })

    it('should allow admin to execute batch operations', async () => {
      await shouldAllowToExecuteBatchOperation(baseTest.acc.admin)
    })

    async function shouldAllowToExecuteBatchOperation(signer: SandboxContract<TreasuryContract>) {
      const calls = [
        {
          // Increment counter
          target: baseTest.bind.counter.address,
          value: toNano('0.05'),
          data: counter.builder.message.in.increaseCount.encode({ queryId: 1n }).asCell(),
        },
        {
          // Set counterTwo
          target: counterTwo.address,
          value: toNano('0.05'),
          data: counter.builder.message.in.setCount
            .encode({
              queryId: 1n,
              newCount: 10,
            })
            .asCell(),
        },
      ]
      const encodedCalls = asSnakedCell<rbactl.Call>(calls, (c) =>
        rbactl.builder.data.call.encode(c).asCell().asBuilder(),
      )
      const executeMsg = rbactl.builder.message.in.bypasserExecuteBatch
        .encode({
          queryId: 1n,
          calls: encodedCalls,
        })
        .asCell()

      const result = await baseTest.bind.timelock.sendInternal(
        signer.getSender(),
        toNano('1'),
        executeMsg,
      )

      expect(result.transactions).toHaveTransaction({
        from: signer.address,
        to: baseTest.bind.timelock.address,
        success: true,
      })

      // Check for Timelock_BypasserCallExecuted events
      const externalsFromTimelock = result.externals.filter((e) => {
        return e.info.src.equals(baseTest.bind.timelock.address)
      })

      expect(externalsFromTimelock).toHaveLength(calls.length)

      for (const [index, bypasserExecutedExternal] of externalsFromTimelock.entries()) {
        expect(bypasserExecutedExternal.info.dest?.value.toString(16)).toEqual(
          rbactl.opcodes.out.BypasserCallExecuted.toString(16),
        )

        const opcode = bypasserExecutedExternal.body.beginParse().preloadUint(32)
        const bypasserExecutedEvent = rbactl.builder.message.out.bypasserCallExecuted.load(
          bypasserExecutedExternal.body.beginParse(),
        )

        expect(opcode.toString(16)).toEqual(rbactl.opcodes.out.BypasserCallExecuted.toString(16))
        expect(bypasserExecutedEvent.queryId).toEqual(1)
        expect(bypasserExecutedEvent.index).toEqual(index)
        expect(bypasserExecutedEvent.target).toEqual(
          [baseTest.bind.counter.address, counterTwo.address][index],
        )
        expect(bypasserExecutedEvent.value).toEqual(toNano('0.05'))
        expect(bypasserExecutedEvent.data).toEqual(calls[index].data)
      }

      // Verify counter was incremented
      expect(result.transactions).toHaveTransaction({
        from: baseTest.bind.timelock.address,
        to: baseTest.bind.counter.address,
        success: true,
        op: counter.opcodes.in.IncreaseCount,
      })
      expect(await baseTest.bind.counter.getValue()).toEqual(1)

      // Verify counterTwo was set
      expect(result.transactions).toHaveTransaction({
        from: baseTest.bind.timelock.address,
        to: counterTwo.address,
        success: true,
        op: counter.opcodes.in.SetCount,
      })
      expect(await counterTwo.getValue()).toEqual(10)
    }
  })

  describe('Regular Execute Batch Tests', () => {
    it('should fail if non-executor tries to execute batch', async () => {
      const calls = BaseTestSetup.singletonCalls({
        target: baseTest.bind.counter.address,
        value: toNano('0.05'),
        data: counter.builder.message.in.increaseCount.encode({ queryId: 1n }).asCell(),
      })

      const body = rbactl.builder.message.in.executeBatch
        .encode({
          queryId: 1n,
          calls,
          predecessor: BaseTestSetup.NO_PREDECESSOR,
          salt: BaseTestSetup.EMPTY_SALT,
        })
        .asCell()

      // Try with proposer role (should fail)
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

    it('should fail if operation is not ready', async () => {
      const calls = BaseTestSetup.singletonCalls({
        target: baseTest.bind.counter.address,
        value: toNano('0.05'),
        data: counter.builder.message.in.increaseCount.encode({ queryId: 1n }).asCell(),
      })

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

      expect(scheduleResult.transactions).toHaveTransaction({
        from: baseTest.acc.proposerOne.address,
        to: baseTest.bind.timelock.address,
        success: true,
      })

      // Try to execute before delay is met (only advance a short time)
      baseTest.warpTime(BaseTestSetup.MIN_DELAY - 2 * 24 * 60 * 60) // 2 days short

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
        toNano('1'),
        executeBody,
      )

      expect(result.transactions).toHaveTransaction({
        from: baseTest.acc.executorOne.address,
        to: baseTest.bind.timelock.address,
        success: false,
        exitCode: rbactl.Error.OperationNotReady,
      })
    })

    it('should fail if predecessor operation not executed', async () => {
      const predecessorCall: rbactl.Call = {
        target: baseTest.bind.counter.address,
        value: toNano('0.05'),
        data: counter.builder.message.in.increaseCount.encode({ queryId: 1n }).asCell(),
      }
      const predecessorCalls = BaseTestSetup.singletonCalls(predecessorCall)

      {
        // Schedule predecessor operation
        const scheduleCall = rbactl.builder.message.in.scheduleBatch
          .encode({
            queryId: 1n,
            calls: predecessorCalls,
            predecessor: BaseTestSetup.NO_PREDECESSOR,
            salt: BaseTestSetup.EMPTY_SALT,
            delay: BaseTestSetup.MIN_DELAY,
          })
          .asCell()

        await baseTest.bind.timelock.sendInternal(
          baseTest.acc.proposerOne.getSender(),
          toNano('0.05'),
          scheduleCall,
        )
      }

      // Get predecessor operation ID
      const predecessorBatch: rbactl.OperationBatch = {
        calls: predecessorCalls,
        predecessor: BaseTestSetup.NO_PREDECESSOR,
        salt: BaseTestSetup.EMPTY_SALT,
      }
      const predecessorId = await baseTest.bind.timelock.getHashOperationBatch(predecessorBatch)

      // Schedule dependent operation
      const dependentCall: rbactl.Call = {
        target: baseTest.bind.counter.address,
        value: toNano('0.05'),
        data: counter.builder.message.in.setCount
          .encode({
            queryId: 2n,
            newCount: 5,
          })
          .asCell(),
      }
      const dependentCalls = BaseTestSetup.singletonCalls(dependentCall)

      {
        const scheduleBody = rbactl.builder.message.in.scheduleBatch
          .encode({
            queryId: 2n,
            calls: dependentCalls,
            predecessor: predecessorId,
            salt: BaseTestSetup.EMPTY_SALT,
            delay: BaseTestSetup.MIN_DELAY,
          })
          .asCell()

        await baseTest.bind.timelock.sendInternal(
          baseTest.acc.proposerOne.getSender(),
          toNano('0.05'),
          scheduleBody,
        )
      }

      // Wait for delay but don't execute predecessor
      baseTest.warpTime(BaseTestSetup.MIN_DELAY + 2 * 24 * 60 * 60) // 2 days extra

      // Try to execute dependent operation (should fail)
      const executeBody = rbactl.builder.message.in.executeBatch
        .encode({
          queryId: 3n,
          calls: dependentCalls,
          predecessor: predecessorId,
          salt: BaseTestSetup.EMPTY_SALT,
        })
        .asCell()

      const result = await baseTest.bind.timelock.sendInternal(
        baseTest.acc.executorOne.getSender(),
        toNano('1'),
        executeBody,
      )

      expect(result.transactions).toHaveTransaction({
        from: baseTest.acc.executorOne.address,
        to: baseTest.bind.timelock.address,
        success: false,
        exitCode: rbactl.Error.OperationMissingDependency,
      })
    })

    it('should fail if one target call fails', async () => {
      // Create a call with invalid data
      const invalidCall: rbactl.Call = {
        target: baseTest.bind.counter.address,
        value: toNano('0.05'),
        data: beginCell().storeUint(0x99999999, 32).endCell(), // Invalid opcode
      }
      const calls = BaseTestSetup.singletonCalls(invalidCall)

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

      await baseTest.bind.timelock.sendInternal(
        baseTest.acc.proposerOne.getSender(),
        toNano('0.05'),
        scheduleBody,
      )

      // Wait for delay
      baseTest.warpTime(BaseTestSetup.MIN_DELAY + 2 * 24 * 60 * 60)

      // Try to execute (should fail due to invalid call)
      const executeBody = rbactl.builder.message.in.executeBatch
        .encode({
          queryId: 2n,
          calls,
          predecessor: BaseTestSetup.NO_PREDECESSOR,
          salt: BaseTestSetup.EMPTY_SALT,
        })
        .asCell()

      const result = await baseTest.bind.timelock.sendInternal(
        baseTest.acc.executorOne.getSender(),
        toNano('1'),
        executeBody,
      )

      expect(result.transactions).toHaveTransaction({
        from: baseTest.acc.executorOne.address,
        to: baseTest.bind.timelock.address,
        success: true,
      })

      expect(result.transactions).toHaveTransaction({
        from: baseTest.bind.timelock.address,
        to: baseTest.bind.counter.address,
        success: false,
      })

      expect(result.transactions).toHaveTransaction({
        from: baseTest.bind.counter.address,
        to: baseTest.bind.timelock.address,
        success: true,
        inMessageBounced: true,
      })
      expectBounceHandledOpcode(result, 0x99999999)

      // Verify operation was marked as error
      const operationBatch: rbactl.OperationBatch = {
        calls,
        predecessor: BaseTestSetup.NO_PREDECESSOR,
        salt: BaseTestSetup.EMPTY_SALT,
      }
      const operationId = await baseTest.bind.timelock.getHashOperationBatch(operationBatch)
      const timestamp = await baseTest.bind.timelock.getTimestamp(operationId)
      expect(timestamp).toEqual(rbactl.ERROR_TIMESTAMP)
    })

    it('does not mark a later op as error on a late bounce from an identical earlier op', async () => {
      const call: rbactl.Call = {
        target: baseTest.bind.counter.address,
        value: toNano('0.05'),
        data: counter.builder.message.in.increaseCount.encode({ queryId: 1n }).asCell(),
      }
      const calls = BaseTestSetup.singletonCalls(call)

      const batchOne: rbactl.OperationBatch = {
        calls,
        predecessor: BaseTestSetup.NO_PREDECESSOR,
        salt: 1n,
      }
      const batchTwo: rbactl.OperationBatch = {
        calls,
        predecessor: BaseTestSetup.NO_PREDECESSOR,
        salt: 2n,
      }

      await scheduleBatch(batchOne, 1n)
      await scheduleBatch(batchTwo, 2n)
      baseTest.warpTime(BaseTestSetup.MIN_DELAY + 1)

      const idOne = await baseTest.bind.timelock.getHashOperationBatch(batchOne)
      const idTwo = await baseTest.bind.timelock.getHashOperationBatch(batchTwo)

      await executeBatch(batchOne, 3n)
      await executeBatch(batchTwo, 4n)

      const pending = await baseTest.bind.timelock.getOpPendingInfo()
      expect(pending.opPendingId).toEqual(idTwo)
      expect(pending.opPendingExecutionLt).toBeGreaterThan(0n)

      // Simulate a bounce from batch one arriving after batch two executed.
      const result = await baseTest.blockchain.sendMessage(
        internal({
          from: baseTest.bind.counter.address,
          to: baseTest.bind.timelock.address,
          value: toNano('0.1'),
          bounced: true,
          body: buildRichBounce(call.data, pending.opPendingExecutionLt - 1n),
        }),
      )

      expect(result.transactions).toHaveTransaction({
        from: baseTest.bind.counter.address,
        to: baseTest.bind.timelock.address,
        success: true,
      })

      expect(await baseTest.bind.timelock.getTimestamp(idOne)).toEqual(rbactl.DONE_TIMESTAMP)
      expect(await baseTest.bind.timelock.getTimestamp(idTwo)).toEqual(rbactl.DONE_TIMESTAMP)
    })

    it('marks the pending op as error on a late bounce from the current op', async () => {
      const call: rbactl.Call = {
        target: baseTest.bind.counter.address,
        value: toNano('0.05'),
        data: counter.builder.message.in.increaseCount.encode({ queryId: 1n }).asCell(),
      }
      const calls = BaseTestSetup.singletonCalls(call)

      const batch: rbactl.OperationBatch = {
        calls,
        predecessor: BaseTestSetup.NO_PREDECESSOR,
        salt: 1n,
      }

      await scheduleBatch(batch, 1n)
      baseTest.warpTime(BaseTestSetup.MIN_DELAY + 1)
      await executeBatch(batch, 2n)

      const id = await baseTest.bind.timelock.getHashOperationBatch(batch)
      const pending = await baseTest.bind.timelock.getOpPendingInfo()
      expect(pending.opPendingId).toEqual(id)
      expect(pending.opPendingExecutionLt).toBeGreaterThan(0n)

      // Move past the finalization window before the current op's bounce arrives.
      baseTest.warpTime(1)

      const result = await baseTest.blockchain.sendMessage(
        internal({
          from: baseTest.bind.counter.address,
          to: baseTest.bind.timelock.address,
          value: toNano('0.1'),
          bounced: true,
          body: buildRichBounce(call.data, pending.opPendingExecutionLt + 1n),
        }),
      )

      expect(result.transactions).toHaveTransaction({
        from: baseTest.bind.counter.address,
        to: baseTest.bind.timelock.address,
        success: true,
      })

      // The late bounce belongs to the current op and must not be ignored.
      expect(await baseTest.bind.timelock.getTimestamp(id)).toEqual(rbactl.ERROR_TIMESTAMP)
    })

    it('ignores an unexpected non-rich bounce', async () => {
      const call: rbactl.Call = {
        target: baseTest.bind.counter.address,
        value: toNano('0.05'),
        data: counter.builder.message.in.setCount.encode({ queryId: 1n, newCount: 10 }).asCell(),
      }
      const calls = BaseTestSetup.singletonCalls(call)
      const operationBatch: rbactl.OperationBatch = {
        calls,
        predecessor: BaseTestSetup.NO_PREDECESSOR,
        salt: BaseTestSetup.EMPTY_SALT,
      }

      await scheduleBatch(operationBatch, 1n)
      baseTest.warpTime(BaseTestSetup.MIN_DELAY + 1)
      await executeBatch(operationBatch, 2n)

      const operationId = await baseTest.bind.timelock.getHashOperationBatch(operationBatch)
      expect(await baseTest.bind.timelock.getTimestamp(operationId)).toEqual(rbactl.DONE_TIMESTAMP)

      const bits = Math.min(256, call.data.bits.length)
      const shortBody = beginCell()
        .storeUint(0xffffffff, 32)
        .storeBits(call.data.beginParse().loadBits(bits))
        .endCell()

      const result = await baseTest.blockchain.sendMessage(
        internal({
          from: baseTest.bind.counter.address,
          to: baseTest.bind.timelock.address,
          value: toNano('0.1'),
          bounced: true,
          body: shortBody,
        }),
      )

      expect(result.transactions).toHaveTransaction({
        from: baseTest.bind.counter.address,
        to: baseTest.bind.timelock.address,
        success: true,
      })

      const emptyBounce = await baseTest.blockchain.sendMessage(
        internal({
          from: baseTest.bind.counter.address,
          to: baseTest.bind.timelock.address,
          value: toNano('0.1'),
          bounced: true,
          body: beginCell().storeUint(0xffffffff, 32).endCell(),
        }),
      )
      expectBounceHandledOpcode(emptyBounce, null)

      expect(await baseTest.bind.timelock.getTimestamp(operationId)).toEqual(rbactl.DONE_TIMESTAMP)
    })

    it('does not mark a pending op as error when a bypass call bounces', async () => {
      const call: rbactl.Call = {
        target: baseTest.bind.counter.address,
        value: toNano('0.05'),
        data: counter.builder.message.in.increaseCount.encode({ queryId: 0n }).asCell(),
      }
      const operationBatch: rbactl.OperationBatch = {
        calls: BaseTestSetup.singletonCalls(call),
        predecessor: BaseTestSetup.NO_PREDECESSOR,
        salt: BaseTestSetup.EMPTY_SALT,
      }

      await scheduleBatch(operationBatch, 1n)
      baseTest.warpTime(BaseTestSetup.MIN_DELAY + 1)
      await executeBatch(operationBatch, 2n)

      const operationId = await baseTest.bind.timelock.getHashOperationBatch(operationBatch)
      expect(await baseTest.bind.timelock.getTimestamp(operationId)).toEqual(rbactl.DONE_TIMESTAMP)

      const invalidCall: rbactl.Call = {
        target: baseTest.bind.counter.address,
        value: toNano('0.05'),
        data: beginCell().storeUint(0x99999999, 32).endCell(),
      }
      const body = rbactl.builder.message.in.bypasserExecuteBatch
        .encode({ queryId: 3n, calls: BaseTestSetup.singletonCalls(invalidCall) })
        .asCell()

      const result = await baseTest.bind.timelock.sendInternal(
        baseTest.acc.bypasserOne.getSender(),
        toNano('0.15'),
        body,
      )

      expect(result.transactions).toHaveTransaction({
        from: baseTest.bind.timelock.address,
        to: baseTest.bind.counter.address,
        success: false,
      })

      expect(result.transactions).toHaveTransaction({
        from: baseTest.bind.counter.address,
        to: baseTest.bind.timelock.address,
        success: true,
        inMessageBounced: true,
      })
      expectBounceHandledOpcode(result, 0x99999999)

      expect(await baseTest.bind.timelock.getTimestamp(operationId)).toEqual(rbactl.DONE_TIMESTAMP)
      expect((await baseTest.bind.timelock.getOpPendingInfo()).opPendingId).toEqual(operationId)
    })

    function expectBounceHandledOpcode(result: SendMessageResult, expected: number | null) {
      const event = result.externals.find(
        (e) =>
          e.info.src.equals(baseTest.bind.timelock.address) &&
          e.info.dest?.value === BigInt(rbactl.opcodes.out.BounceHandled),
      )
      expect(event).toBeDefined()
      const opcode = Timelock_BounceHandled.fromSlice(event!.body.beginParse()).opcode
      if (expected === null) {
        expect(opcode).toBeNull()
      } else {
        expect(opcode).toEqual(BigInt(expected))
      }
    }

    async function scheduleBatch(operationBatch: rbactl.OperationBatch, queryId: bigint) {
      const body = rbactl.builder.message.in.scheduleBatch
        .encode({
          queryId,
          calls: operationBatch.calls,
          predecessor: operationBatch.predecessor,
          salt: operationBatch.salt,
          delay: BaseTestSetup.MIN_DELAY,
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
        success: true,
      })
    }

    async function executeBatch(operationBatch: rbactl.OperationBatch, queryId: bigint) {
      const body = rbactl.builder.message.in.executeBatch
        .encode({
          queryId,
          calls: operationBatch.calls,
          predecessor: operationBatch.predecessor,
          salt: operationBatch.salt,
        })
        .asCell()

      const result = await baseTest.bind.timelock.sendInternal(
        baseTest.acc.executorOne.getSender(),
        toNano('1'),
        body,
      )

      expect(result.transactions).toHaveTransaction({
        from: baseTest.acc.executorOne.address,
        to: baseTest.bind.timelock.address,
        success: true,
      })
    }

    function buildRichBounce(originalBody: Cell, createdLt: bigint): Cell {
      const originalInfo = beginCell()
        .storeCoins(toNano('0.05'))
        .storeDict(null)
        .storeUint(createdLt, 64)
        .storeUint(0, 32)
        .endCell()

      return beginCell()
        .storeUint(0xfffffffe, 32)
        .storeRef(originalBody)
        .storeRef(originalInfo)
        .storeUint(1, 8) // bouncedByPhase
        .storeInt(47, 32) // exitCode
        .storeBit(false) // no compute phase
        .endCell()
    }

    it('should allow executor to execute scheduled operation', async () => {
      await executeOperationTest(baseTest.acc.executorOne)
    })

    it('should allow admin to execute scheduled operation', async () => {
      await executeOperationTest(baseTest.acc.admin)
    })

    async function executeOperationTest(executor: SandboxContract<TreasuryContract>) {
      const setCountCall: rbactl.Call = {
        target: baseTest.bind.counter.address,
        value: toNano('0.05'),
        data: counter.builder.message.in.setCount
          .encode({
            queryId: 1n,
            newCount: 10,
          })
          .asCell(),
      }
      const calls = BaseTestSetup.singletonCalls(setCountCall)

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

      await baseTest.bind.timelock.sendInternal(
        baseTest.acc.proposerOne.getSender(),
        toNano('0.05'),
        scheduleBody,
      )

      // Wait for delay
      baseTest.warpTime(BaseTestSetup.MIN_DELAY + 1)

      // Execute operation
      const executeBody = rbactl.builder.message.in.executeBatch
        .encode({
          queryId: 2n,
          calls,
          predecessor: BaseTestSetup.NO_PREDECESSOR,
          salt: BaseTestSetup.EMPTY_SALT,
        })
        .asCell()

      const result = await baseTest.bind.timelock.sendInternal(
        executor.getSender(),
        toNano('0.1'),
        executeBody,
      )

      expect(result.transactions).toHaveTransaction({
        from: executor.address,
        to: baseTest.bind.timelock.address,
        success: true,
      })

      // Check for Timelock_CallExecuted events
      const externalsFromTimelock = result.externals.filter((e) => {
        return e.info.src.equals(baseTest.bind.timelock.address)
      })

      expect(externalsFromTimelock).toHaveLength(1) // One call in the batch

      const callExecutedExternal = externalsFromTimelock[0]
      expect(callExecutedExternal.info.dest?.value.toString(16)).toEqual(
        rbactl.opcodes.out.CallExecuted.toString(16),
      )

      const opcode = callExecutedExternal.body.beginParse().preloadUint(32)
      const callExecutedEvent = rbactl.builder.message.out.callExecuted.load(
        callExecutedExternal.body.beginParse(),
      )

      expect(opcode.toString(16)).toEqual(rbactl.opcodes.out.CallExecuted.toString(16))
      expect(callExecutedEvent.queryId).toEqual(2)
      expect(callExecutedEvent.index).toEqual(0)
      expect(callExecutedEvent.target).toEqual(baseTest.bind.counter.address)
      expect(callExecutedEvent.value).toEqual(toNano('0.05'))
      expect(callExecutedEvent.data).toEqual(setCountCall.data)

      // Verify operation was marked as done
      const operationBatch: rbactl.OperationBatch = {
        calls,
        predecessor: BaseTestSetup.NO_PREDECESSOR,
        salt: BaseTestSetup.EMPTY_SALT,
      }
      const operationId = await baseTest.bind.timelock.getHashOperationBatch(operationBatch)

      // Verify the operation ID in the event matches
      expect(callExecutedEvent.id).toEqual(operationId)
      const timestamp = await baseTest.bind.timelock.getTimestamp(operationId)
      expect(timestamp).toEqual(rbactl.DONE_TIMESTAMP)

      // Verify counter value was set
      expect(await baseTest.bind.counter.getValue()).toEqual(10)
    }
  })

  // Notice: no CallProxy on TON, we use the ExecutorRoleCheck flag
  describe('~~Call Proxy~~/ExecutorRoleCheck Execute Tests', () => {
    it('should execute by anybody if ExecutorRoleCheck flag is disabled', async () => {
      const incrementCall: rbactl.Call = {
        target: baseTest.bind.counter.address,
        value: toNano('0.12'),
        data: counter.builder.message.in.increaseCount.encode({ queryId: 1n }).asCell(),
      }
      const calls = BaseTestSetup.singletonCalls(incrementCall)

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

      await baseTest.bind.timelock.sendInternal(
        baseTest.acc.proposerOne.getSender(),
        toNano('0.05'),
        scheduleBody,
      )

      // Wait for delay
      baseTest.warpTime(BaseTestSetup.MIN_DELAY + 1)

      // Update ExecutorRoleCheck to disabled
      expect(await baseTest.bind.timelock.isExecutorRoleCheckEnabled()).toBeTruthy()

      await baseTest.bind.timelock.sendInternal(
        baseTest.acc.admin.getSender(),
        toNano('0.05'),
        rbactl.builder.message.in.updateExecutorRoleCheck
          .encode({
            queryId: 2n,
            enabled: false,
          })
          .asCell(),
      )

      expect(await baseTest.bind.timelock.isExecutorRoleCheckEnabled()).toBeFalsy()

      const executeBody = rbactl.builder.message.in.executeBatch
        .encode({
          queryId: 2n,
          calls,
          predecessor: BaseTestSetup.NO_PREDECESSOR,
          salt: BaseTestSetup.EMPTY_SALT,
        })
        .asCell()

      // Execute via an account without the executor role
      const r = await baseTest.bind.timelock.sendInternal(
        baseTest.acc.proposerOne.getSender(), // External caller
        toNano('0.2'),
        executeBody,
      )

      expect(r.transactions).toHaveTransaction({
        from: baseTest.acc.proposerOne.address,
        to: baseTest.bind.timelock.address,
        success: true,
      })

      // Verify counter was incremented
      expect(await baseTest.bind.counter.getValue()).toEqual(1)
    })

    it('should fail to execute by anybody if ExecutorRoleCheck flag is disabled', async () => {
      const incrementCall: rbactl.Call = {
        target: baseTest.bind.counter.address,
        value: toNano('0.05'),
        data: counter.builder.message.in.increaseCount.encode({ queryId: 1n }).asCell(),
      }
      const calls = BaseTestSetup.singletonCalls(incrementCall)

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

      await baseTest.bind.timelock.sendInternal(
        baseTest.acc.proposerOne.getSender(),
        toNano('0.05'),
        scheduleBody,
      )

      // Wait for delay
      baseTest.warpTime(BaseTestSetup.MIN_DELAY + 1)

      // Try to execute without disabling ExecutorRoleCheck
      expect(await baseTest.bind.timelock.isExecutorRoleCheckEnabled()).toBeTruthy()

      const executeBody = rbactl.builder.message.in.executeBatch
        .encode({
          queryId: 2n,
          calls,
          predecessor: BaseTestSetup.NO_PREDECESSOR,
          salt: BaseTestSetup.EMPTY_SALT,
        })
        .asCell()

      const r = await baseTest.bind.timelock.sendInternal(
        baseTest.acc.proposerOne.getSender(),
        toNano('1'),
        executeBody,
      )

      // The sender should fail to execute because it doesn't have executor role
      expect(r.transactions).toHaveTransaction({
        from: baseTest.acc.proposerOne.address,
        to: baseTest.bind.timelock.address,
        success: false,
        exitCode: ac.Error.UnauthorizedAccount,
      })
    })
  })

  afterAll(async () => {
    if (process.env['COVERAGE'] === 'true') {
      await baseTest.generateCoverageArtifacts()
    }
  })
})
