import '@ton/test-utils'
import { internal, SendMessageResult } from '@ton/sandbox'
import { beginCell, Cell, toNano } from '@ton/core'

import * as mcms from '../../testing/helpers/mcms/MCMS'
import { merkleProof } from '../../testing/helpers/mcms/utils'
import { MCMS_BounceHandled } from '@chainlink/ton-mcms-contracts/bindings/MCMS'

import { MCMSBaseSetRootAndExecuteTestSetup, MCMSTestCode } from './ManyChainMultiSigBaseTest'

describe('MCMS - ManyChainMultiSigExecuteTest', () => {
  let baseTest: MCMSBaseSetRootAndExecuteTestSetup

  beforeAll(async () => {
    baseTest = await MCMSBaseSetRootAndExecuteTestSetup.beforeAll('execute')
  })

  beforeEach(async () => {
    await baseTest.beforeEach()
  })

  it('should revert when post-op count reached', async () => {
    // Fund for value op
    await baseTest.bind.mcms.sendInternal(
      baseTest.acc.deployer.getSender(),
      toNano('10'),
      Cell.EMPTY,
    )

    await baseTest.recreateTestOpsNoRevertingOp()
    await baseTest.executeOperationsUpTo(MCMSBaseSetRootAndExecuteTestSetup.OPS_NUM)

    // Verify we've reached the post-op count
    const currentOpCount = await baseTest.bind.mcms.getOpCount()
    expect(Number(currentOpCount)).toEqual(MCMSBaseSetRootAndExecuteTestSetup.OPS_NUM)

    // Now try to execute one more operation - should fail with PostOpCountReached
    // Use any operation and proof - they won't even be checked
    const fakeOp = baseTest.testOps[0]

    const executeBody = mcms.builder.message.in.execute
      .encode({
        queryId: 999n,
        op: mcms.builder.data.op.encode(fakeOp).asCell(),
        proof: [], // fakeProof
      })
      .asCell()

    const result = await baseTest.bind.mcms.sendInternal(
      baseTest.acc.deployer.getSender(),
      toNano('1'),
      executeBody,
    )

    expect(result.transactions).toHaveTransaction({
      from: baseTest.acc.deployer.address,
      to: baseTest.bind.mcms.address,
      success: false,
      exitCode: mcms.Error.PostOpCountReached,
    })
  })

  it('should revert on bad proof', async () => {
    // Modify the first op by incrementing value
    const modifiedOp = { ...baseTest.testOps[0] }
    modifiedOp.value = modifiedOp.value + 1n

    // Try with empty proof first
    const executeBody1 = mcms.builder.message.in.execute
      .encode({
        queryId: 1n,
        op: mcms.builder.data.op.encode(modifiedOp).asCell(),
        proof: [], // emptyProof
      })
      .asCell()

    const result1 = await baseTest.bind.mcms.sendInternal(
      baseTest.acc.deployer.getSender(),
      toNano('1'),
      executeBody1,
    )

    expect(result1.transactions).toHaveTransaction({
      from: baseTest.acc.deployer.address,
      to: baseTest.bind.mcms.address,
      success: false,
      exitCode: mcms.Error.ProofCannotBeVerified,
    })

    // Send a proof for the original op before the modification - should still fail
    const originalProof = baseTest.getProofForOp(0)

    const executeBody2 = mcms.builder.message.in.execute
      .encode({
        queryId: 2n,
        op: mcms.builder.data.op.encode(modifiedOp).asCell(),
        proof: originalProof,
      })
      .asCell()

    const result2 = await baseTest.bind.mcms.sendInternal(
      baseTest.acc.deployer.getSender(),
      toNano('1'),
      executeBody2,
    )

    expect(result2.transactions).toHaveTransaction({
      from: baseTest.acc.deployer.address,
      to: baseTest.bind.mcms.address,
      success: false,
      exitCode: mcms.Error.ProofCannotBeVerified,
    })
  })

  it('should revert on bad op data', async () => {
    // Create a dummy proof (5 elements as in original test)
    const dummyProof = [1n, 2n, 3n, 4n, 5n]

    // Test 1: Wrong chain ID
    const wrongChainIdOp = { ...baseTest.testOps[0] }
    wrongChainIdOp.chainId = wrongChainIdOp.chainId + 1n

    const executeBody1 = mcms.builder.message.in.execute
      .encode({
        queryId: 1n,
        op: mcms.builder.data.op.encode(wrongChainIdOp).asCell(),
        proof: dummyProof,
      })
      .asCell()

    const result1 = await baseTest.bind.mcms.sendInternal(
      baseTest.acc.deployer.getSender(),
      toNano('1'),
      executeBody1,
    )

    expect(result1.transactions).toHaveTransaction({
      from: baseTest.acc.deployer.address,
      to: baseTest.bind.mcms.address,
      success: false,
      exitCode: mcms.Error.WrongChainId,
    })

    // Test 2: Wrong multiSig address
    const wrongMultiSigOp = { ...baseTest.testOps[0] }
    wrongMultiSigOp.multiSig = baseTest.acc.multisigOwner.address

    const executeBody2 = mcms.builder.message.in.execute
      .encode({
        queryId: 2n,
        op: mcms.builder.data.op.encode(wrongMultiSigOp).asCell(),
        proof: dummyProof,
      })
      .asCell()

    const result2 = await baseTest.bind.mcms.sendInternal(
      baseTest.acc.deployer.getSender(),
      toNano('1'),
      executeBody2,
    )

    expect(result2.transactions).toHaveTransaction({
      from: baseTest.acc.deployer.address,
      to: baseTest.bind.mcms.address,
      success: false,
      exitCode: mcms.Error.WrongMultiSig,
    })

    // Test 3: Wrong nonce
    const wrongNonceOp = { ...baseTest.testOps[0] }
    wrongNonceOp.nonce = wrongNonceOp.nonce + 1n

    const executeBody3 = mcms.builder.message.in.execute
      .encode({
        queryId: 3n,
        op: mcms.builder.data.op.encode(wrongNonceOp).asCell(),
        proof: dummyProof,
      })
      .asCell()

    const result3 = await baseTest.bind.mcms.sendInternal(
      baseTest.acc.deployer.getSender(),
      toNano('1'),
      executeBody3,
    )

    expect(result3.transactions).toHaveTransaction({
      from: baseTest.acc.deployer.address,
      to: baseTest.bind.mcms.address,
      success: false,
      exitCode: mcms.Error.WrongNonce,
    })

    // Test 4: Expired root (advance time past validUntil)
    baseTest.warpTime(Number(MCMSBaseSetRootAndExecuteTestSetup.TEST_VALID_UNTIL) + 1)

    const executeBody4 = mcms.builder.message.in.execute
      .encode({
        queryId: 4n,
        op: mcms.builder.data.op.encode(baseTest.testOps[0]).asCell(),
        proof: dummyProof,
      })
      .asCell()

    const result4 = await baseTest.bind.mcms.sendInternal(
      baseTest.acc.deployer.getSender(),
      toNano('1'),
      executeBody4,
    )

    expect(result4.transactions).toHaveTransaction({
      from: baseTest.acc.deployer.address,
      to: baseTest.bind.mcms.address,
      success: false,
      exitCode: mcms.Error.RootExpired,
    })
  })

  it('should execute ops in order', async () => {
    // Execute first operation
    const proof1 = baseTest.getProofForOp(0)

    const executeBody1 = mcms.builder.message.in.execute
      .encode({
        queryId: 1n,
        op: mcms.builder.data.op.encode(baseTest.testOps[0]).asCell(),
        proof: proof1,
      })
      .asCell()

    const result1 = await baseTest.bind.mcms.sendInternal(
      baseTest.acc.deployer.getSender(),
      toNano('1'),
      executeBody1,
    )

    expect(result1.transactions).toHaveTransaction({
      from: baseTest.acc.deployer.address,
      to: baseTest.bind.mcms.address,
      success: true,
    })

    // Check that the op count was incremented
    const opCount1 = await baseTest.bind.mcms.getOpCount()
    expect(opCount1).toEqual(baseTest.testOps[0].nonce + 1n)

    // Try to re-execute the same op - should fail with WrongNonce
    const result1Retry = await baseTest.bind.mcms.sendInternal(
      baseTest.acc.deployer.getSender(),
      toNano('1'),
      executeBody1,
    )

    expect(result1Retry.transactions).toHaveTransaction({
      from: baseTest.acc.deployer.address,
      to: baseTest.bind.mcms.address,
      success: false,
      exitCode: mcms.Error.WrongNonce,
    })

    // Try to execute the third op instead of the second - should fail with WrongNonce
    const proof3 = baseTest.getProofForOp(2)

    const executeBody3 = mcms.builder.message.in.execute
      .encode({
        queryId: 3n,
        op: mcms.builder.data.op.encode(baseTest.testOps[2]).asCell(),
        proof: proof3,
      })
      .asCell()

    const result3Early = await baseTest.bind.mcms.sendInternal(
      baseTest.acc.deployer.getSender(),
      toNano('1'),
      executeBody3,
    )

    expect(result3Early.transactions).toHaveTransaction({
      from: baseTest.acc.deployer.address,
      to: baseTest.bind.mcms.address,
      success: false,
      exitCode: mcms.Error.WrongNonce,
    })

    // Execute the second op correctly
    const proof2 = baseTest.getProofForOp(1)

    const executeBody2 = mcms.builder.message.in.execute
      .encode({
        queryId: 2n,
        op: mcms.builder.data.op.encode(baseTest.testOps[1]).asCell(),
        proof: proof2,
      })
      .asCell()

    const result2 = await baseTest.bind.mcms.sendInternal(
      baseTest.acc.deployer.getSender(),
      toNano('1'),
      executeBody2,
    )

    expect(result2.transactions).toHaveTransaction({
      from: baseTest.acc.deployer.address,
      to: baseTest.bind.mcms.address,
      success: true,
    })

    // Check that the op count was incremented again
    const opCount2 = await baseTest.bind.mcms.getOpCount()
    expect(opCount2).toEqual(baseTest.testOps[1].nonce + 1n)
  })

  it('should revert on failed op', async () => {
    // Execute operations up to the reverting op index
    await baseTest.executeOperationsUpTo(MCMSBaseSetRootAndExecuteTestSetup.REVERTING_OP_INDEX)

    // Verify we're at the correct op count
    let currentOpCount = await baseTest.bind.mcms.getOpCount()
    expect(currentOpCount).toEqual(BigInt(MCMSBaseSetRootAndExecuteTestSetup.REVERTING_OP_INDEX))

    // Now try to execute the reverting operation
    const proof = baseTest.getProofForOp(MCMSBaseSetRootAndExecuteTestSetup.REVERTING_OP_INDEX)

    const executeBody = mcms.builder.message.in.execute
      .encode({
        queryId: BigInt(MCMSBaseSetRootAndExecuteTestSetup.REVERTING_OP_INDEX + 1),
        op: mcms.builder.data.op
          .encode(baseTest.testOps[MCMSBaseSetRootAndExecuteTestSetup.REVERTING_OP_INDEX])
          .asCell(),
        proof,
      })
      .asCell()

    const result = await baseTest.bind.mcms.sendInternal(
      baseTest.acc.deployer.getSender(),
      toNano('1'),
      executeBody,
    )

    // This is the failure of the counter
    expect(result.transactions).toHaveTransaction({
      from: baseTest.bind.mcms.address,
      to: baseTest.bind.counter.address,
      success: false,
      exitCode: 0xffff, // Unknown opcode
    })

    // TODO[TEST]: check emit or reply with the failed error

    // Verify we're (back) at the correct op count, the error was handled and we can retry
    currentOpCount = await baseTest.bind.mcms.getOpCount()
    expect(currentOpCount).toEqual(BigInt(MCMSBaseSetRootAndExecuteTestSetup.REVERTING_OP_INDEX))

    // Check OpPendingInfo is cleared after a bounce
    const opPendingInfo = await baseTest.bind.mcms.getOpPendingInfo()
    expect(opPendingInfo).toBeDefined()
    expect(opPendingInfo.validAfter).toBeGreaterThan(0)
    expect(opPendingInfo.opPendingReceiver).toEqual(null)
    expect(opPendingInfo.opPendingExecutionLt).toEqual(0n)
  })

  it('should handle value operations correctly - insufficient balance', async () => {
    await baseTest.recreateTestOpsNoRevertingOp()

    // Check that MCMS contract has minimal balance initially
    const mcmsContract = await baseTest.blockchain.getContract(baseTest.bind.mcms.address)
    expect(mcmsContract.balance).toBeLessThanOrEqual(toNano('2')) // Should be very low (just deployment funds)

    // Execute operations up to the value operation index
    await baseTest.executeOperationsUpTo(MCMSBaseSetRootAndExecuteTestSetup.VALUE_OP_INDEX)

    // Verify we're at the correct op count
    const currentOpCount = await baseTest.bind.mcms.getOpCount()
    expect(currentOpCount).toEqual(BigInt(MCMSBaseSetRootAndExecuteTestSetup.VALUE_OP_INDEX))

    // Check that MCMS contract still has balance left
    // Notice: each operation adds 1 TON and executes using 0.10 TON
    expect(mcmsContract.balance).toBeLessThanOrEqual(toNano('8')) // 2 + MCMSBaseSetRootAndExecuteTestSetup.VALUE_OP_INDEX

    // Try to execute value operation without sufficient balance
    const proof = baseTest.getProofForOp(MCMSBaseSetRootAndExecuteTestSetup.VALUE_OP_INDEX)

    const executeBody = mcms.builder.message.in.execute
      .encode({
        queryId: BigInt(MCMSBaseSetRootAndExecuteTestSetup.VALUE_OP_INDEX + 1),
        op: mcms.builder.data.op
          .encode(baseTest.testOps[MCMSBaseSetRootAndExecuteTestSetup.VALUE_OP_INDEX])
          .asCell(),
        proof,
      })
      .asCell()

    const result = await baseTest.bind.mcms.sendInternal(
      baseTest.acc.deployer.getSender(),
      toNano('1'),
      executeBody,
    )

    // Should fail due to insufficient balance
    expect(result.transactions).toHaveTransaction({
      from: baseTest.acc.deployer.address,
      to: baseTest.bind.mcms.address,
      success: false,
      // Error will depend on TON's insufficient balance handling
    })
  })

  it('should handle value operations correctly - with sufficient balance', async () => {
    await baseTest.recreateTestOpsNoRevertingOp()

    // Execute operations up to the value operation index
    await baseTest.executeOperationsUpTo(MCMSBaseSetRootAndExecuteTestSetup.VALUE_OP_INDEX)

    // Get the target address balance before executing the value operation
    const valueOp = baseTest.testOps[MCMSBaseSetRootAndExecuteTestSetup.VALUE_OP_INDEX]
    const targetContractBefore = await baseTest.blockchain.getContract(valueOp.to)
    const targetBalanceBefore = targetContractBefore.balance

    // Execute the value operation
    const proof = baseTest.getProofForOp(MCMSBaseSetRootAndExecuteTestSetup.VALUE_OP_INDEX)

    const executeBody = mcms.builder.message.in.execute
      .encode({
        queryId: BigInt(MCMSBaseSetRootAndExecuteTestSetup.VALUE_OP_INDEX + 1),
        op: mcms.builder.data.op
          .encode(baseTest.testOps[MCMSBaseSetRootAndExecuteTestSetup.VALUE_OP_INDEX])
          .asCell(),
        proof,
      })
      .asCell()

    // TopUp contract before execution operation
    await baseTest.bind.mcms.sendInternal(
      baseTest.acc.deployer.getSender(),
      toNano('10'),
      Cell.EMPTY,
    )

    const result = await baseTest.bind.mcms.sendInternal(
      baseTest.acc.deployer.getSender(),
      toNano('0.05'), // to cover execution fee
      executeBody,
    )

    // Should succeed
    expect(result.transactions).toHaveTransaction({
      from: baseTest.acc.deployer.address,
      to: baseTest.bind.mcms.address,
      success: true,
    })

    // Check that value was transferred to the target
    const targetContractAfter = await baseTest.blockchain.getContract(valueOp.to)
    const targetBalanceAfter = targetContractAfter.balance
    expect(targetBalanceAfter).toBeGreaterThan(targetBalanceBefore)

    // Verify the specific amount was transferred (0.1 TON)
    const expectedTransfer = toNano('0.1')
    expect(targetBalanceAfter).toBeGreaterThanOrEqual(
      targetBalanceBefore + expectedTransfer - toNano('0.01'),
    ) // Allow for small gas fees
  })

  afterAll(async () => {
    if (process.env['COVERAGE'] === 'true') {
      await baseTest.generateCoverageArtifacts()
    }
  })

  it('does not roll back a later op on a late bounce from an identical earlier op', async () => {
    // Make op 1 and op 2 carry identical payloads so only the message identity can
    // distinguish them.
    baseTest.testOps[1].data = baseTest.testOps[2].data
    baseTest.testOps[1].value = baseTest.testOps[2].value
    await baseTest.setInitialRoot(
      baseTest.createTestRootMetadata(0n, BigInt(MCMSBaseSetRootAndExecuteTestSetup.OPS_NUM), true),
    )

    const finalizationTimeout = 200
    await baseTest.executeOperationsUpTo(3, finalizationTimeout)
    expect(await baseTest.bind.mcms.getOpCount()).toEqual(3n)

    const pending = await baseTest.bind.mcms.getOpPendingInfo()
    expect(pending.opPendingReceiver).not.toBeNull()

    // Simulate a bounce from op 1 arriving after op 2 executed. Its createdLt
    // predates op 2's execute transaction.
    const lateCreatedLt = pending.opPendingExecutionLt - 1n
    const result = await baseTest.blockchain.sendMessage(
      internal({
        from: baseTest.bind.counter.address,
        to: baseTest.bind.mcms.address,
        value: toNano('0.1'),
        bounced: true,
        body: buildRichBounce(baseTest.testOps[1].data, lateCreatedLt),
      }),
    )

    expect(result.transactions).toHaveTransaction({
      from: baseTest.bind.counter.address,
      to: baseTest.bind.mcms.address,
      success: true,
    })
    expectBounceHandledOpcode(result, baseTest.testOps[1].data.beginParse().preloadUint(32))

    // The late bounce must not roll back opCount.
    expect(await baseTest.bind.mcms.getOpCount()).toEqual(3n)

    // The root must be expired instead.
    const [, validUntil] = await baseTest.bind.mcms.getRoot()
    expect(validUntil).toEqual(BigInt(baseTest.blockchain.now!) - 1n)

    // Already-executed op 2 cannot be re-executed.
    const execBody = mcms.builder.message.in.execute
      .encode({
        queryId: 99n,
        op: mcms.builder.data.op.encode(baseTest.testOps[2]).asCell(),
        proof: baseTest.getProofForOp(2),
      })
      .asCell()
    const retry = await baseTest.bind.mcms.sendInternal(
      baseTest.acc.deployer.getSender(),
      toNano('0.05'),
      execBody,
    )
    expect(retry.transactions).toHaveTransaction({
      from: baseTest.acc.deployer.address,
      to: baseTest.bind.mcms.address,
      success: false,
      exitCode: mcms.Error.RootExpired,
    })
  })

  async function assertLateAttributableBounceRetries(overridePreviousRoot: boolean) {
    const finalizationTimeout = 200

    if (overridePreviousRoot) {
      // The default root has overridePreviousRoot=false; install one that overrides.
      await baseTest.setInitialRoot(
        baseTest.createTestRootMetadata(
          0n,
          BigInt(MCMSBaseSetRootAndExecuteTestSetup.OPS_NUM),
          true,
        ),
      )
    }

    await baseTest.executeOperationsUpTo(1, finalizationTimeout)
    expect(await baseTest.bind.mcms.getOpCount()).toEqual(1n)

    const pending = await baseTest.bind.mcms.getOpPendingInfo()
    expect(pending.opPendingReceiver).not.toBeNull()
    expect(pending.opPendingExecutionLt).toBeGreaterThan(0n)

    // The op is optimistically final once the finalization window has elapsed.
    baseTest.warpTime(finalizationTimeout + 1)

    // A rich bounce from the pending op's receiver, sent after the op executed. This is
    // attributable to the pending op even though it arrives after validAfter.
    const result = await baseTest.blockchain.sendMessage(
      internal({
        from: baseTest.bind.counter.address,
        to: baseTest.bind.mcms.address,
        value: toNano('0.1'),
        bounced: true,
        body: buildRichBounce(baseTest.testOps[0].data, pending.opPendingExecutionLt + 1n),
      }),
    )

    expect(result.transactions).toHaveTransaction({
      from: baseTest.bind.counter.address,
      to: baseTest.bind.mcms.address,
      success: true,
    })

    const event = getBounceHandled(result)
    expect(event.opcode).toEqual(BigInt(baseTest.testOps[0].data.beginParse().preloadUint(32)))
    expect(event.matchesPendingOp).toBe(true)
    expect(event.rootExpired).toBe(false)

    // Late-but-attributable bounces are retried: no successor op has executed, so the
    // optimistic opCount is rolled back and the root is left valid.
    expect(await baseTest.bind.mcms.getOpCount()).toEqual(0n)
    const pendingAfter = await baseTest.bind.mcms.getOpPendingInfo()
    expect(pendingAfter.opPendingReceiver).toBeNull()
    expect(pendingAfter.opPendingExecutionLt).toEqual(0n)
    const [, validUntil] = await baseTest.bind.mcms.getRoot()
    expect(validUntil).toEqual(MCMSBaseSetRootAndExecuteTestSetup.TEST_VALID_UNTIL)

    // The same op can now be executed again.
    const retry = await baseTest.bind.mcms.sendInternal(
      baseTest.acc.deployer.getSender(),
      toNano('0.05'),
      mcms.builder.message.in.execute
        .encode({
          queryId: 99n,
          op: mcms.builder.data.op.encode(baseTest.testOps[0]).asCell(),
          proof: baseTest.getProofForOp(0),
        })
        .asCell(),
    )
    expect(retry.transactions).toHaveTransaction({
      from: baseTest.acc.deployer.address,
      to: baseTest.bind.mcms.address,
      success: true,
    })
    expect(await baseTest.bind.mcms.getOpCount()).toEqual(1n)
  }

  it('retries a late bounce from the current op under an override root', async () => {
    await assertLateAttributableBounceRetries(true)
  })

  it('retries a late bounce from the current op without an override root', async () => {
    await assertLateAttributableBounceRetries(false)
  })

  it('stales a root signed with the pre-bounce opCount after a late rollback', async () => {
    // Install a one-op root (override is only needed to replace the snapshot's 7-op root).
    // After op 0 executes, opCount == postOpCount == 1, so it is the tail op.
    baseTest.testOps = baseTest.createTestOps(1, false)
    await baseTest.setInitialRoot(baseTest.createTestRootMetadata(0n, 1n, true))
    await baseTest.executeOperationsUpTo(1)
    expect(await baseTest.bind.mcms.getOpCount()).toEqual(1n)

    const pending = await baseTest.bind.mcms.getOpPendingInfo()
    expect(pending.opPendingReceiver).not.toBeNull()

    // Past validAfter, sign the next root with preOpCount = 1, as tooling would after
    // observing opCount == 1.
    baseTest.warpTime(1)
    const signers = baseTest.testSigners.map((s) => s.keyPair)
    const nextMeta = baseTest.createTestRootMetadata(1n, 3n, false)
    const nextOps = baseTest.createTestOps(2, false, 1)
    const [nextSetRoot] = merkleProof.build(
      signers,
      MCMSBaseSetRootAndExecuteTestSetup.TEST_VALID_UNTIL,
      nextMeta,
      nextOps,
    )

    // The late-but-attributable bounce rolls opCount back to 0.
    const bounce = await baseTest.blockchain.sendMessage(
      internal({
        from: baseTest.bind.counter.address,
        to: baseTest.bind.mcms.address,
        value: toNano('0.1'),
        bounced: true,
        body: buildRichBounce(baseTest.testOps[0].data, pending.opPendingExecutionLt + 1n),
      }),
    )
    expect(bounce.transactions).toHaveTransaction({
      from: baseTest.bind.counter.address,
      to: baseTest.bind.mcms.address,
      success: true,
    })
    const event = getBounceHandled(bounce)
    expect(event.matchesPendingOp).toBe(true)
    expect(event.rootExpired).toBe(false)
    expect(await baseTest.bind.mcms.getOpCount()).toEqual(0n)

    // The already-signed non-override root is stale.
    const rejected = await baseTest.bind.mcms.sendInternal(
      baseTest.acc.deployer.getSender(),
      toNano('0.05'),
      mcms.builder.message.in.setRoot.encode(nextSetRoot).asCell(),
    )
    expect(rejected.transactions).toHaveTransaction({
      from: baseTest.acc.deployer.address,
      to: baseTest.bind.mcms.address,
      success: false,
      exitCode: mcms.Error.PendingOps,
    })

    // Override skips PendingOps but still requires preOpCount == opCount.
    const [overrideSetRoot] = merkleProof.build(
      signers,
      MCMSBaseSetRootAndExecuteTestSetup.TEST_VALID_UNTIL,
      baseTest.createTestRootMetadata(1n, 3n, true),
      nextOps,
    )
    const rejectedOverride = await baseTest.bind.mcms.sendInternal(
      baseTest.acc.deployer.getSender(),
      toNano('0.05'),
      mcms.builder.message.in.setRoot.encode(overrideSetRoot).asCell(),
    )
    expect(rejectedOverride.transactions).toHaveTransaction({
      from: baseTest.acc.deployer.address,
      to: baseTest.bind.mcms.address,
      success: false,
      exitCode: mcms.Error.WrongPreOpCount,
    })

    // Recovery: an override root with preOpCount equal to the rolled-back opCount (0) is accepted.
    const recoveryOps = baseTest.createTestOps(3, false, 0)
    const [recoverySetRoot] = merkleProof.build(
      signers,
      MCMSBaseSetRootAndExecuteTestSetup.TEST_VALID_UNTIL,
      baseTest.createTestRootMetadata(0n, 3n, true),
      recoveryOps,
    )
    const recovered = await baseTest.bind.mcms.sendInternal(
      baseTest.acc.deployer.getSender(),
      toNano('0.05'),
      mcms.builder.message.in.setRoot.encode(recoverySetRoot).asCell(),
    )
    expect(recovered.transactions).toHaveTransaction({
      from: baseTest.acc.deployer.address,
      to: baseTest.bind.mcms.address,
      success: true,
    })
    expect(await baseTest.bind.mcms.getOpCount()).toEqual(0n)
  })

  function getBounceHandled(result: SendMessageResult) {
    const event = result.externals.find(
      (e) =>
        e.info.src.equals(baseTest.bind.mcms.address) &&
        e.info.dest?.value === BigInt(mcms.opcodes.out.BounceHandled),
    )
    expect(event).toBeDefined()
    return MCMS_BounceHandled.fromSlice(event!.body.beginParse())
  }

  function expectBounceHandledOpcode(result: SendMessageResult, expected: number) {
    expect(getBounceHandled(result).opcode).toEqual(BigInt(expected))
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
})
