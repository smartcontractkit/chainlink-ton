import { Address, beginCell, Cell, Sender, toNano } from '@ton/core'
import { Blockchain, SandboxContract, TreasuryContract } from '@ton/sandbox'

import { generateRandomContractId } from '../../../testing/helpers/common/utils'
import { FeeTokens } from '@chainlink/ton-ccip-contracts'
import * as coverage from '../../coverage/coverage'

import * as or from '@chainlink/ton-ccip-contracts/bindings/OnRamp'
import * as ex from '@chainlink/ton-ccip-contracts/bindings/CCIPSendExecutor'
import * as rt from '@chainlink/ton-ccip-contracts/bindings/Router'
import * as tar from '@chainlink/ton-ccip-contracts/bindings/TokenAdminRegistry'
import * as dep from '../../../testing/helpers/lib/Deployable'
import { setup } from './OnRamp.Setup'
import { contractCode } from '../../../testing/helpers/common/codeLoader'
import { ChainFamilySelectors, ChainSelectors } from '../../utils/Selectors'
import EVM_ADDRESS from '../../utils/evmAddress'
import * as cca from '../../../testing/helpers/ccip/CrossChainAddressCodec'
import { onrampSendCost } from '../../../testing/helpers/ccip/OnRamp'

describe('OnRamp - executor exit', () => {
  let blockchain: Blockchain
  let deployer: SandboxContract<TreasuryContract>
  let onramp: SandboxContract<or.OnRamp>
  let senderAddress: Address
  let mockRouter: SandboxContract<TreasuryContract>
  let mockFeeQuoter: SandboxContract<TreasuryContract>
  let mockTokenRegistry: SandboxContract<TreasuryContract>
  let executorSender: Sender
  let executorAddress: Address
  let executorId: bigint

  const ccipSend = or.Router_CCIPSend.create({
    queryId: 1n,
    destChainSelector: ChainSelectors.testselectors.CHAINSEL_EVM_TEST_90000001,
    receiver: EVM_ADDRESS,
    data: [],
    tokenAmounts: [or.TokenAmount.create({ amount: 1n, token: FeeTokens.native })],
    feeToken: FeeTokens.native,
    extraArgs: or.GenericExtraArgsV2.create({
      gasLimit: 100n,
      allowOutOfOrderExecution: true,
    }),
  })

  beforeAll(async () => {
    blockchain = await Blockchain.create()
    blockchain.verbosity.debugLogs = true
    blockchain.now = 1

    if (process.env['COVERAGE'] === 'true') {
      blockchain.enableCoverage()
      blockchain.verbosity.print = false
      blockchain.verbosity.vmLogs = 'vm_logs_verbose'
    }
  })

  beforeEach(async () => {
    senderAddress = (await blockchain.treasury('sender')).address
    mockRouter = await blockchain.treasury('mockRouter')
    mockFeeQuoter = await blockchain.treasury('mockFeeQuoter')
    mockTokenRegistry = await blockchain.treasury('mockTokenRegistry')
    executorId = BigInt(generateRandomContractId())
    ;({ deployer, onramp } = await setup(blockchain, {
      config: {
        feeQuoter: mockFeeQuoter.address, // For now, fee quoter is global
      },
      tokenAdminRegistry: mockTokenRegistry.address,
    }))

    const resultUpdateDestChainConfigs = await onramp.sendOnRampUpdateDestChainConfigs(
      deployer.getSender(),
      toNano('0.5'),
      {
        updates: [
          or.OnRampUpdateDestChainConfig.create({
            destChainSelector: ChainSelectors.testselectors.CHAINSEL_EVM_TEST_90000001,
            router: mockRouter.address,
            allowlistEnabled: false,
          }),
        ],
      },
    )
    expect(resultUpdateDestChainConfigs.transactions).toHaveTransaction({
      from: deployer.address,
      to: onramp.address,
      success: true,
    })

    const result = await onramp.sendOnRampSend(mockRouter.getSender(), onrampSendCost, {
      msg: ccipSend,
      metadata: or.Metadata.create({
        sender: senderAddress,
        value: toNano('42'),
      }),
    })

    expect(result.transactions).toHaveTransaction({
      from: mockRouter.address,
      to: onramp.address,
      success: true,
      op: or.OnRamp_Send.PREFIX,
    })

    expect(result.transactions).toHaveTransaction({
      from: onramp.address,
      success: true,
      deploy: true,
      op: dep.opcodes.in.initializeAndSend,
    })

    const deployTX = result.transactions.find(
      (tx) =>
        tx.inMessage?.info.type === 'internal' && tx.inMessage.info.src.equals(onramp.address),
    )

    if (!deployTX) {
      throw new Error('Deploy transaction not found')
    }

    const deployedExecutorAddress = deployTX.inMessage?.info.dest

    if (!deployedExecutorAddress || !(deployedExecutorAddress instanceof Address)) {
      throw new Error('Executor address not found')
    }
    executorAddress = deployedExecutorAddress

    executorSender = blockchain.sender(executorAddress)
    // Read the initial data from the deploy message body itself (not the executor's
    // live storage): the real CCIPSendExecutor code now runs for real once deployed
    // and mutates its own storage as part of executing, so it no longer matches the
    // CCIPSendExecutor_InitialData layout by the time this hook returns.
    if (!deployTX.inMessage) {
      throw new Error('Deploy message not found')
    }
    const deployMessage = dep.builder.messages.in.initializeAndSend.load(
      deployTX.inMessage.body.beginParse(),
    )
    const storage = ex.CCIPSendExecutor_InitialData.fromSlice(
      deployMessage.stateInit.data.beginParse(),
    )
    executorId = storage.id
  })

  it('should return message sent to router', async () => {
    const nextSeqNum = await onramp.getExpectedNextSequenceNumber(
      ChainSelectors.testselectors.CHAINSEL_EVM_TEST_90000001,
    )
    // The success report consumes the fee the executor previously reserved on
    // the OnRamp; reserve it first (as the executor does after fee validation),
    // otherwise the report is rejected with PendingFeeReservationsUnderflow.
    const fee = 1n
    await onramp.sendOnRampExecutorReserveFee(executorSender, fee + toNano('0.05'), {
      executorId: executorId,
      fee,
    })
    expect(await onramp.getPendingFeeReservations()).toBe(fee)

    const result = await onramp.sendOnRampExecutorFinishedSuccessfully(
      executorSender,
      toNano('0.5'),
      {
        executorId: executorId,
        fee: or.Fee.create({
          feeTokenAmount: 1n,
          feeValueJuels: 1n,
        }),
        msg: ccipSend,
        metadata: or.Metadata.create({
          sender: senderAddress,
          value: 42n,
        }),
        tokenTransfer: or.OnRamp_ExecutorTokenTransfer.create({
          sourcePoolAddress: senderAddress,
          amount: 0n,
          lockOrBurnOut: or.TokenPool_LockOrBurnOutV1.create({
            destTokenAddress: EVM_ADDRESS,
            destPoolData: Cell.EMPTY,
          }),
          destExecData: Cell.EMPTY,
        }),
      },
    )

    expect(result.transactions).toHaveTransaction({
      from: onramp.address,
      to: mockRouter.address,
      success: true,
      op: rt.Router_MessageSent.PREFIX,
      body(x) {
        if (!x) return false
        const msgSent = rt.Router_MessageSent.fromSlice(x.beginParse())
        return (
          msgSent.sender.equals(senderAddress) && msgSent.queryId === BigInt(ccipSend.queryId ?? 0)
        )
      },
    })

    expect(
      await onramp.getExpectedNextSequenceNumber(
        ChainSelectors.testselectors.CHAINSEL_EVM_TEST_90000001,
      ),
    ).toBe(nextSeqNum + 1n)

    // The success report released the reservation.
    expect(await onramp.getPendingFeeReservations()).toBe(0n)
  })

  it('should return message rejected to router', async () => {
    const nextSeqNum = await onramp.getExpectedNextSequenceNumber(
      ChainSelectors.testselectors.CHAINSEL_EVM_TEST_90000001,
    )
    const originalBalance = (await blockchain.getContract(onramp.address)).balance
    const refund = toNano('0.2')
    const result = await onramp.sendOnRampExecutorFinishedWithError(executorSender, toNano('0.5'), {
      executorId: executorId,
      queryId: ccipSend.queryId,
      destChainSelector: ccipSend.destChainSelector,
      sender: senderAddress,
      errorCode: 42n,
      refund,
      failedWithdraw: null,
    })

    expect(result.transactions).toHaveTransaction({
      from: onramp.address,
      to: mockRouter.address,
      success: true,
      op: rt.Router_MessageRejected.PREFIX,
      // The reserved fee is refunded to the router on top of the remaining message value.
      value(x) {
        if (!x) return false
        return x > refund
      },
      body(x) {
        if (!x) return false
        const msgSent = rt.Router_MessageRejected.fromSlice(x.beginParse())
        return (
          msgSent.sender.equals(senderAddress) &&
          msgSent.queryId === BigInt(ccipSend.queryId ?? 0) &&
          msgSent.errorCode === 42n
        )
      },
    })
    expect(
      await onramp.getExpectedNextSequenceNumber(
        ChainSelectors.testselectors.CHAINSEL_EVM_TEST_90000001,
      ),
    ).toBe(nextSeqNum)

    const finalBalance = (await blockchain.getContract(onramp.address)).balance
    expect(finalBalance).toBe(originalBalance - refund)
  })

  it('should release the pending reservation on refund', async () => {
    // Reserve the fee directly (as the executor would), then report the error.
    const fee = toNano('0.1')
    await onramp.sendOnRampExecutorReserveFee(executorSender, fee + toNano('0.05'), {
      executorId: executorId,
      fee,
    })
    expect(await onramp.getPendingFeeReservations()).toBe(fee)

    const result = await onramp.sendOnRampExecutorFinishedWithError(executorSender, toNano('0.5'), {
      executorId: executorId,
      queryId: ccipSend.queryId,
      destChainSelector: ccipSend.destChainSelector,
      sender: senderAddress,
      errorCode: 42n,
      refund: fee,
      failedWithdraw: null,
    })
    expect(result.transactions).toHaveTransaction({
      from: onramp.address,
      to: mockRouter.address,
      success: true,
      op: rt.Router_MessageRejected.PREFIX,
    })

    // The refund released the reservation.
    expect(await onramp.getPendingFeeReservations()).toBe(0n)
  })

  it('should ask the Router to refund the pool when the executor reports a bounced withdraw', async () => {
    const fee = toNano('0.1')
    await onramp.sendOnRampExecutorReserveFee(executorSender, fee + toNano('0.05'), {
      executorId: executorId,
      fee,
    })
    const originalBalance = (await blockchain.getContract(onramp.address)).balance
    const tokenPool = (await blockchain.treasury('mockTokenPool')).address

    const forwardPayload = or.TokenPool_LockOrBurnForwardPayload.create({
      initiator: senderAddress,
      requestMsg: or.TokenPool_LockOrBurn.create({
        queryId: ccipSend.queryId,
        request: or.TokenPool_LockOrBurnInV1.create({
          transfer: or.TokenPool_Transfer.create({
            details: or.TokenPool_TransferDetails.create({
              receiver: EVM_ADDRESS,
              remoteChainSelector: ccipSend.destChainSelector,
              originalSender: senderAddress,
              amount: 1n,
              localToken: FeeTokens.native,
            }),
          }),
        }),
        requestedFinalityConfig: 0n,
        tokenArgs: null,
        replyTo: senderAddress,
        finalizationValue: toNano('0.01'),
        onRampNamespaces: new Set(),
      }),
      prepared: or.TokenPool_LockOrBurnPrepared.create({
        feeAmount: 0n,
        destTokenAmount: 1n,
        out: or.TokenPool_LockOrBurnOutV1.create({
          destTokenAddress: EVM_ADDRESS,
          destPoolData: Cell.EMPTY,
        }),
      }),
    })

    const result = await onramp.sendOnRampExecutorFinishedWithError(executorSender, toNano('0.5'), {
      executorId: executorId,
      queryId: ccipSend.queryId,
      destChainSelector: ccipSend.destChainSelector,
      sender: senderAddress,
      errorCode: 42n,
      refund: fee,
      failedWithdraw: or.Router_WithdrawRequest.create({
        senderAccount: or.Router_DepositAccountID.create({
          user: senderAddress,
          token: FeeTokens.native,
        }),
        amount: 1n,
        tokenPool,
        forwardTonAmount: 0n,
        forwardPayload,
      }),
    })

    // The pool refund goes through the Router, the only sender the pool accepts it from.
    expect(result.transactions).toHaveTransaction({
      from: onramp.address,
      to: mockRouter.address,
      success: true,
      op: rt.Router_LockOrBurnWithdrawFailedForwardTP.PREFIX,
      body(x) {
        if (!x) return false
        const refund = rt.Router_LockOrBurnWithdrawFailedForwardTP.fromSlice(x.beginParse())
        return (
          refund.queryId === BigInt(ccipSend.queryId ?? 0) &&
          refund.destChainSelector === BigInt(ccipSend.destChainSelector) &&
          refund.tokenPool.equals(tokenPool) &&
          refund.forwardPayload.prepared.destTokenAmount === 1n
        )
      },
    })
    expect(result.transactions).toHaveTransaction({
      from: onramp.address,
      to: mockRouter.address,
      success: true,
      op: rt.Router_MessageRejected.PREFIX,
      // The reserved fee is refunded on top of what is left of the message value.
      value(x) {
        if (!x) return false
        return x > fee
      },
      body(x) {
        if (!x) return false
        const rejected = rt.Router_MessageRejected.fromSlice(x.beginParse())
        return rejected.sender.equals(senderAddress) && rejected.errorCode === 42n
      },
    })

    // The inbound value paid for the pool refund: only the refunded fee left the balance.
    const finalBalance = (await blockchain.getContract(onramp.address)).balance
    expect(finalBalance).toBe(originalBalance - fee)
    expect(await onramp.getPendingFeeReservations()).toBe(0n)
  })

  describe('executor reserve fee', () => {
    it('should reserve the fee and confirm back to the executor', async () => {
      const fee = toNano('0.1')
      const onrampBalanceBefore = (await blockchain.getContract(onramp.address)).balance
      const executor = blockchain.openContract(ex.CCIPSendExecutor.fromAddress(executorAddress))

      // The mocked FeeQuoter replies with a validated fee, which makes the
      // executor request the fee reservation from the OnRamp.
      const result = await executor.sendFeeQuoterMessageValidated(
        mockFeeQuoter.getSender(),
        toNano('0.3'),
        ex.FeeQuoter_MessageValidated.create({
          fee: ex.Fee.create({ feeTokenAmount: fee, feeValueJuels: fee }),
          destOverheads: [
            ex.FeeQuoter_DestOverhead.create({
              destGasOverhead: 90_000n,
              destBytesOverhead: 0n,
            }),
          ],
          chainFamilySelector: ChainFamilySelectors.evm,
          msg: ccipSend,
        }),
      )

      // The executor asks the OnRamp to reserve the validated fee...
      expect(result.transactions).toHaveTransaction({
        from: executorAddress,
        to: onramp.address,
        success: true,
        op: or.OnRamp_ExecutorReserveFee.PREFIX,
        body(x) {
          if (!x) return false
          const reserveFee = or.OnRamp_ExecutorReserveFee.fromSlice(x.beginParse())
          return reserveFee.fee === fee && reserveFee.executorId === executorId
        },
      })

      // ...the OnRamp confirms the reservation back to the executor...
      expect(result.transactions).toHaveTransaction({
        from: onramp.address,
        to: executorAddress,
        success: true,
        op: or.OnRamp_ExecutorFeeReserved.PREFIX,
        inMessageBounceable: false,
        body(x) {
          if (!x) return false
          const confirmed = or.OnRamp_ExecutorFeeReserved.fromSlice(x.beginParse())
          return confirmed.executorId === executorId
        },
      })

      // ...and the executor continues the token-transfer flow by querying the
      // token registry (the send carries a token transfer, so the executor does
      // not finalize here).
      expect(result.transactions).toHaveTransaction({
        from: executorAddress,
        to: mockTokenRegistry.address,
        success: true,
        op: tar.TokenAdminRegistry_GetTokenInfo.PREFIX,
      })
      expect(result.transactions).not.toHaveTransaction({
        from: executorAddress,
        to: onramp.address,
        op: or.OnRamp_ExecutorFinishedSuccessfully.PREFIX,
      })

      // The reserved fee stays locked on the OnRamp: the balance grows by
      // exactly the fee amount (the emit and confirmation fees are paid from
      // the inbound message value, not from the stored balance).
      const onrampBalanceAfter = (await blockchain.getContract(onramp.address)).balance
      expect(onrampBalanceAfter).toBe(onrampBalanceBefore + fee)
    })

    it('should track pending reservations through the send lifecycle', async () => {
      // No pending reservations on a fresh contract.
      expect(await onramp.getPendingFeeReservations()).toBe(0n)

      const fee = toNano('0.1')
      const executor = blockchain.openContract(ex.CCIPSendExecutor.fromAddress(executorAddress))

      // The reservation increments the counter. The send carries a token transfer,
      // so after the confirmation the executor continues executing (tokenRegistry
      // query) and the reservation stays pending until the send finishes.
      const result = await executor.sendFeeQuoterMessageValidated(
        mockFeeQuoter.getSender(),
        toNano('0.3'),
        ex.FeeQuoter_MessageValidated.create({
          fee: ex.Fee.create({ feeTokenAmount: fee, feeValueJuels: fee }),
          msg: ccipSend,
          destOverheads: [
            ex.FeeQuoter_DestOverhead.create({ destGasOverhead: 90_000n, destBytesOverhead: 0n }),
          ],
          chainFamilySelector: ChainFamilySelectors.evm,
        }),
      )
      expect(result.transactions).toHaveTransaction({
        from: executorAddress,
        to: onramp.address,
        success: true,
        op: or.OnRamp_ExecutorReserveFee.PREFIX,
      })
      expect(await onramp.getPendingFeeReservations()).toBe(fee)

      // The executor's success report releases the reservation: the fee was
      // consumed by the send.
      await onramp.sendOnRampExecutorFinishedSuccessfully(executorSender, toNano('0.5'), {
        executorId: executorId,
        fee: or.Fee.create({ feeTokenAmount: fee, feeValueJuels: fee }),
        msg: ccipSend,
        metadata: or.Metadata.create({ sender: senderAddress, value: toNano('42') }),
        tokenTransfer: null,
      })
      expect(await onramp.getPendingFeeReservations()).toBe(0n)

      // A fabricated success report without a reservation is rejected: the fee
      // check aborts the transaction instead of underflowing the counter.
      const fabricated = await onramp.sendOnRampExecutorFinishedSuccessfully(
        executorSender,
        toNano('0.5'),
        {
          executorId: executorId,
          fee: or.Fee.create({ feeTokenAmount: fee, feeValueJuels: fee }),
          msg: ccipSend,
          metadata: or.Metadata.create({ sender: senderAddress, value: toNano('42') }),
          tokenTransfer: null,
        },
      )
      expect(fabricated.transactions).toHaveTransaction({
        from: executorSender.address,
        to: onramp.address,
        success: false,
        exitCode: or.OnRamp.Errors['OnRamp_Error.PendingFeeReservationsUnderflow'],
      })
      expect(await onramp.getPendingFeeReservations()).toBe(0n)
    })

    it('should fail to reserve fee if sender is not the executor', async () => {
      const result = await onramp.sendOnRampExecutorReserveFee(
        deployer.getSender(),
        toNano('0.5'),
        {
          executorId: executorId,
          fee: toNano('0.3'),
        },
      )

      expect(result.transactions).toHaveTransaction({
        from: deployer.address,
        to: onramp.address,
        success: false,
        exitCode: or.OnRamp.Errors['OnRamp_Error.Unauthorized'],
      })
    })

    it('should fail to reserve fee if executorId is incorrect', async () => {
      const result = await onramp.sendOnRampExecutorReserveFee(executorSender, toNano('0.5'), {
        executorId: executorId + 1n, // incorrect ID
        fee: toNano('0.3'),
      })

      expect(result.transactions).toHaveTransaction({
        from: executorSender.address,
        to: onramp.address,
        success: false,
        exitCode: or.OnRamp.Errors['OnRamp_Error.Unauthorized'],
      })
    })

    it('should bounce the reservation when the attached value cannot cover the fee', async () => {
      // The executor attaches less than the fee it asks to reserve, so the
      // RAWRESERVE action fails in the action phase and the whole transaction is
      // reverted (RESERVE_MODE_BOUNCE_ON_ACTION_FAIL).
      const fee = toNano('1')
      const result = await onramp.sendOnRampExecutorReserveFee(executorSender, fee - 1n, {
        executorId: executorId,
        fee,
      })

      expect(result.transactions).toHaveTransaction({
        from: executorSender.address,
        to: onramp.address,
        success: false,
        aborted: true,
      })

      // No confirmation may be sent when the reservation failed.
      expect(result.transactions).not.toHaveTransaction({
        from: onramp.address,
        op: or.OnRamp_ExecutorFeeReserved.PREFIX,
      })
    })
  })

  it('should reject a success report whose fee exceeds the pending reservation', async () => {
    // Reserve less than the reported fee: the success report must abort rather
    // than underflow the reservation counter.
    const reserved = toNano('0.04')
    await onramp.sendOnRampExecutorReserveFee(executorSender, reserved + toNano('0.05'), {
      executorId: executorId,
      fee: reserved,
    })
    expect(await onramp.getPendingFeeReservations()).toBe(reserved)

    const reportedFee = toNano('0.1')
    const result = await onramp.sendOnRampExecutorFinishedSuccessfully(
      executorSender,
      toNano('0.5'),
      {
        executorId: executorId,
        fee: or.Fee.create({ feeTokenAmount: reportedFee, feeValueJuels: reportedFee }),
        msg: ccipSend,
        metadata: or.Metadata.create({ sender: senderAddress, value: toNano('42') }),
        tokenTransfer: null,
      },
    )
    expect(result.transactions).toHaveTransaction({
      from: executorSender.address,
      to: onramp.address,
      success: false,
      exitCode: or.OnRamp.Errors['OnRamp_Error.PendingFeeReservationsUnderflow'],
    })

    // The aborted report left the reservation untouched.
    expect(await onramp.getPendingFeeReservations()).toBe(reserved)
  })

  it('should fail to send message sent if sender is not executor', async () => {
    const result = await onramp.sendOnRampExecutorFinishedSuccessfully(
      deployer.getSender(),
      toNano('0.5'),
      {
        executorId: executorId,
        fee: or.Fee.create({
          feeTokenAmount: 1n,
          feeValueJuels: 1n,
        }),
        msg: ccipSend,
        metadata: or.Metadata.create({
          sender: senderAddress,
          value: 42n,
        }),
        tokenTransfer: or.OnRamp_ExecutorTokenTransfer.create({
          sourcePoolAddress: senderAddress,
          amount: 0n,
          lockOrBurnOut: or.TokenPool_LockOrBurnOutV1.create({
            destTokenAddress: EVM_ADDRESS,
            destPoolData: Cell.EMPTY,
          }),
          destExecData: Cell.EMPTY,
        }),
      },
    )

    expect(result.transactions).toHaveTransaction({
      from: deployer.address,
      to: onramp.address,
      success: false,
      exitCode: or.OnRamp.Errors['OnRamp_Error.Unauthorized'],
    })
  })

  it('should fail to send message rejected if executorId is incorrect', async () => {
    const result = await onramp.sendOnRampExecutorFinishedWithError(executorSender, toNano('3'), {
      executorId: executorId + 1n, // incorrect ID
      queryId: ccipSend.queryId,
      destChainSelector: ccipSend.destChainSelector,
      sender: senderAddress,
      errorCode: 42n,
      refund: null,
      failedWithdraw: null,
    })

    expect(result.transactions).toHaveTransaction({
      from: executorSender.address,
      to: onramp.address,
      success: false,
      exitCode: or.OnRamp.Errors['OnRamp_Error.Unauthorized'],
    })
  })

  it('should fail to send message rejected if sender is not executor', async () => {
    const result = await onramp.sendOnRampExecutorFinishedWithError(
      deployer.getSender(),
      toNano('0.5'),
      {
        executorId: executorId,
        queryId: ccipSend.queryId,
        destChainSelector: ccipSend.destChainSelector,
        sender: senderAddress,
        errorCode: 42n,
        refund: null,
        failedWithdraw: null,
      },
    )

    expect(result.transactions).toHaveTransaction({
      from: deployer.address,
      to: onramp.address,
      success: false,
      exitCode: or.OnRamp.Errors['OnRamp_Error.Unauthorized'],
    })
  })

  afterAll(async () => {
    if (process.env['COVERAGE'] === 'true') {
      await coverage.generateCoverageArtifacts(blockchain, 'onramp_executor_exit', [
        {
          code: await contractCode.ccip.local('OnRamp'),
          name: 'onramp',
        },
      ])
    }
  })
})
