import {
  Blockchain,
  createShardAccount,
  SandboxContract,
  SendMessageResult,
  TreasuryContract,
} from '@ton/sandbox'
import { Address, beginCell, Cell, toNano } from '@ton/core'
import { findTransactionRequired } from '@ton/test-utils'
import { crc32 } from 'zlib'

import { generateRandomTonAddress } from '../../../testing/helpers/common/utils'
import * as coverage from '../../coverage/coverage'

import * as of from '@chainlink/ton-ccip-contracts/bindings/OffRamp'
import * as rx from '@chainlink/ton-ccip-contracts/bindings/ReceiveExecutor'
import { TransferNotificationForRecipient } from '@chainlink/ton-ccip-contracts/bindings/pool/TokenPool'
import { Jetton_ForwardPayloadWrap } from '@chainlink/ton-ccip-contracts/bindings/account/DepositAccount'
import { JettonLockBox_Withdraw } from '@chainlink/ton-ccip-contracts/bindings/pool/JettonLockBox'
import { contractCode } from '../../../testing/helpers/common/codeLoader'
import {
  createTestMessage,
  createTestMessageWithToken,
  setupTestReceiveExecutor,
} from './ReceiveExecutor.Setup'
import {
  Costs as OffRampCosts,
  OFFRAMP_NOTIFY_COST,
  OFFRAMP_RELEASE_OR_MINT_COST,
  Costs,
} from '../../../testing/helpers/ccip/OffRamp'
import { Costs as RegistryCosts } from '../../../testing/helpers/ccip/TokenAdminRegistry'
import { snakeData } from '../../utils/snakeData'

const toMessageRef = ({
  messageId,
  sourceChainSelector,
  sequenceNumber,
}: rx.RampMessageHeader): rx.RampMessageRef =>
  rx.RampMessageRef.create({ messageId, sourceChainSelector, sequenceNumber })

// What a registry reply carries back: the query value minus the registry's fees.
const REGISTRY_REPLY_VALUE = toNano('0.006')

/** A realistic admission below the 0.1005 TON test destGasAmount, so the check is exercised. */
const TEST_ADMISSION = rx.TokenPool_AdmissionBudget.create({
  lockOrBurn: toNano('0.1'),
  releaseOrMint: toNano('0.1'),
})

describe('ReceiveExecutor - Execution', () => {
  // Here we can test backwards compatibility with new message format by running the same tests with different versions of the code
  let blockchain: Blockchain
  let deployer: SandboxContract<TreasuryContract>
  let nonOwner: SandboxContract<TreasuryContract>
  let receiveExecutorCode: Cell
  let defaultInitExecute: {
    messageRef: rx.RampMessageRef
    effectiveGasLimit: bigint
    excesses: rx.ReceiveExecutor_Excesses
  }

  beforeAll(async () => {
    blockchain = await Blockchain.create()
    if (process.env['COVERAGE'] === 'true') {
      blockchain.enableCoverage()
      blockchain.verbosity.print = false
      blockchain.verbosity.vmLogs = 'vm_logs_verbose'
    }
    blockchain.now = 10000
    deployer = await blockchain.treasury('deployer')
    nonOwner = await blockchain.treasury('nonOwner')
    receiveExecutorCode = await contractCode.ccip.local('ReceiveExecutor')
  })

  /**
   * Runs `fn` while the owner (the OffRamp in these tests) rejects every message, then restores
   * it. Inside `fn`, send as the owner with `blockchain.sender(deployer.address)`.
   */
  async function withRejectingOwner<T>(fn: () => Promise<T>): Promise<T> {
    const owner = await blockchain.getContract(deployer.address)
    const ownerAccount = owner.account
    await blockchain.setShardAccount(
      deployer.address,
      createShardAccount({
        address: deployer.address,
        code: await contractCode.ccip.local('tests.mock.Bouncer'),
        data: Cell.EMPTY,
        balance: owner.balance,
      }),
    )
    try {
      return await fn()
    } finally {
      await blockchain.setShardAccount(deployer.address, ownerAccount)
    }
  }

  /**
   * Sends the bounce that `to` received in `result` once more. The executor has already left the
   * step the bounce belongs to, so it must reject the copy.
   */
  async function replayBounce(result: SendMessageResult, to: Address) {
    const bounce = findTransactionRequired(result.transactions, {
      to,
      inMessageBounced: true,
      success: true,
    })
    return blockchain.sendMessage(bounce.inMessage!)
  }

  describe('ReceiveExecutor - Arbitrary Messaging', () => {
    let receiveExecutor: SandboxContract<rx.ReceiveExecutor>
    let arbMessage: of.Any2TVMRampMessage

    beforeEach(async () => {
      arbMessage = createTestMessage({ receiver: deployer.address })
      receiveExecutor = await setupTestReceiveExecutor(
        blockchain,
        deployer,
        receiveExecutorCode,
        arbMessage,
      )

      defaultInitExecute = {
        messageRef: toMessageRef(arbMessage.header),
        effectiveGasLimit: arbMessage.gasLimit,
        excesses: rx.ReceiveExecutor_Excesses.create({
          to: deployer.address,
          includesInitValue: true,
        }),
      }
    })

    async function transitionToExecuteState() {
      const result = await receiveExecutor.sendReceiveExecutorInitExecute(
        deployer.getSender(),
        toNano('0.05'),
        {
          ...defaultInitExecute,
          root: deployer.address,
        },
      )
      expect(result.transactions).toHaveTransaction({
        from: deployer.address,
        to: receiveExecutor.address,
        success: true,
        op: rx.ReceiveExecutor_InitExecute.PREFIX,
      })
      return result
    }

    // --- InitExecute Tests ---

    it('should execute InitExecute and send DispatchValidated to owner', async () => {
      const result = await transitionToExecuteState()
      expect(result.transactions).toHaveTransaction({
        from: receiveExecutor.address,
        to: deployer.address,
        success: true,
        op: of.OffRamp_DispatchValidated.PREFIX,
      })
    })

    it('should execute InitExecute with effectiveGasLimit', async () => {
      const result = await receiveExecutor.sendReceiveExecutorInitExecute(
        deployer.getSender(),
        OffRampCosts.initExec(false) + toNano('0.01'),
        {
          ...defaultInitExecute,
          root: deployer.address,
          effectiveGasLimit: toNano('0.01'),
        },
      )
      expect(result.transactions).toHaveTransaction({
        from: deployer.address,
        to: receiveExecutor.address,
        success: true,
        op: rx.ReceiveExecutor_InitExecute.PREFIX,
      })
      expect(result.transactions).toHaveTransaction({
        from: receiveExecutor.address,
        to: deployer.address,
        success: true,
        op: of.OffRamp_DispatchValidated.PREFIX,
      })
    })

    it('should reject InitExecute from non-owner', async () => {
      const result = await receiveExecutor.sendReceiveExecutorInitExecute(
        nonOwner.getSender(),
        toNano('0.05'),
        {
          ...defaultInitExecute,
          root: deployer.address,
        },
      )
      expect(result.transactions).toHaveTransaction({
        from: nonOwner.address,
        to: receiveExecutor.address,
        exitCode: rx.ReceiveExecutor.Errors['ReceiveExecutor_Error.Unauthorized'],
        success: false,
      })
    })

    // --- Confirm Tests ---

    it('should handle Confirm and send NotifySuccess to owner', async () => {
      await transitionToExecuteState()
      const result = await receiveExecutor.sendReceiveExecutorCCIPReceiveConfirm(
        deployer.getSender(),
        toNano('0.05'),
        {
          receiver: deployer.address,
          execId: 0n, // unused by the executor
        },
      )
      expect(result.transactions).toHaveTransaction({
        from: deployer.address,
        to: receiveExecutor.address,
        success: true,
        op: rx.ReceiveExecutor_CCIPReceiveConfirm.PREFIX,
      })
      expect(result.transactions).toHaveTransaction({
        from: receiveExecutor.address,
        to: deployer.address,
        success: true,
        op: crc32('OffRamp_NotifySuccess'),
      })
    })

    it('should reject Confirm from non-owner', async () => {
      const result = await receiveExecutor.sendReceiveExecutorCCIPReceiveConfirm(
        nonOwner.getSender(),
        toNano('0.05'),
        {
          receiver: deployer.address,
          execId: 0n, // unused by the executor
        },
      )
      expect(result.transactions).toHaveTransaction({
        from: nonOwner.address,
        to: receiveExecutor.address,
        exitCode: rx.ReceiveExecutor.Errors['ReceiveExecutor_Error.Unauthorized'],
        success: false,
      })
    })

    it('should reject Confirm when state is not Execute', async () => {
      const result = await receiveExecutor.sendReceiveExecutorCCIPReceiveConfirm(
        deployer.getSender(),
        toNano('0.05'),
        {
          receiver: deployer.address,
          execId: 0n, // unused by the executor
        },
      )
      expect(result.transactions).toHaveTransaction({
        from: deployer.address,
        to: receiveExecutor.address,
        exitCode:
          rx.ReceiveExecutor.Errors['ReceiveExecutor_Error.UpdatingStateOfNonExecutedMessage'],
        success: false,
      })
    })

    it('should reject Confirm with wrong receiver', async () => {
      await transitionToExecuteState()
      const wrongReceiver = await generateRandomTonAddress()
      const result = await receiveExecutor.sendReceiveExecutorCCIPReceiveConfirm(
        deployer.getSender(),
        toNano('0.05'),
        {
          receiver: wrongReceiver,
          execId: 0n, // unused by the executor
        },
      )
      expect(result.transactions).toHaveTransaction({
        from: deployer.address,
        to: receiveExecutor.address,
        exitCode:
          rx.ReceiveExecutor.Errors['ReceiveExecutor_Error.NotificationFromInvalidReceiver'],
        success: false,
      })
    })

    // --- Bounced Tests ---

    it('should send NotifyFailure when the OffRamp bounces DispatchValidated, and dispatch again on retry', async () => {
      const result = await withRejectingOwner(() =>
        receiveExecutor.sendReceiveExecutorInitExecute(
          blockchain.sender(deployer.address),
          toNano('0.05'),
          { ...defaultInitExecute, root: deployer.address },
        ),
      )
      expect(result.transactions).toHaveTransaction({
        from: receiveExecutor.address,
        to: deployer.address,
        success: false,
        op: of.OffRamp_DispatchValidated.PREFIX,
      })
      expect(result.transactions).toHaveTransaction({
        from: deployer.address,
        to: receiveExecutor.address,
        success: true,
        op: 0xfffffffe,
      })
      expect(result.transactions).toHaveTransaction({
        from: receiveExecutor.address,
        to: deployer.address,
        op: of.OffRamp_NotifyFailure.PREFIX,
        inMessageBounceable: false,
      })

      // ExecuteFailed: the retry dispatches again.
      const retry = await transitionToExecuteState()
      expect(retry.transactions).toHaveTransaction({
        from: receiveExecutor.address,
        to: deployer.address,
        success: true,
        op: of.OffRamp_DispatchValidated.PREFIX,
      })
    })

    it('should reject a DispatchValidated bounce once the execution has failed', async () => {
      const first = await withRejectingOwner(() =>
        receiveExecutor.sendReceiveExecutorInitExecute(
          blockchain.sender(deployer.address),
          toNano('0.05'),
          { ...defaultInitExecute, root: deployer.address },
        ),
      )
      const result = await replayBounce(first, receiveExecutor.address)
      expect(result.transactions).toHaveTransaction({
        from: deployer.address,
        to: receiveExecutor.address,
        exitCode:
          rx.ReceiveExecutor.Errors['ReceiveExecutor_Error.UpdatingStateOfNonExecutedMessage'],
        success: false,
      })
    })

    it('should handle Bounced and send NotifyFailure to owner', async () => {
      await transitionToExecuteState()
      const result = await receiveExecutor.sendReceiveExecutorCCIPReceiveFailed(
        deployer.getSender(),
        toNano('0.05'),
        {
          receiver: deployer.address,
          errorCode: null,
        },
      )
      expect(result.transactions).toHaveTransaction({
        from: deployer.address,
        to: receiveExecutor.address,
        success: true,
        op: rx.ReceiveExecutor_CCIPReceiveFailed.PREFIX,
      })
      expect(result.transactions).toHaveTransaction({
        from: receiveExecutor.address,
        to: deployer.address,
        success: true,
        op: of.OffRamp_NotifyFailure.PREFIX,
        body(body) {
          if (!body) return false
          const msg = of.OffRamp_NotifyFailure.fromSlice(body.beginParse())
          return msg.errorCode === rx.ReceiveExecutor_FailureErrors.ReceiverBounced
        },
      })
    })

    it.each([
      ['zero', 0n],
      ['a positive exit code', 22127n],
      ['a negative exit code (OOG)', -14n],
    ])(
      'should preserve the supplied errorCode (%s) in NotifyFailure',
      async (_label, errorCode) => {
        await transitionToExecuteState()
        const result = await receiveExecutor.sendReceiveExecutorCCIPReceiveFailed(
          deployer.getSender(),
          toNano('0.05'),
          {
            receiver: deployer.address,
            errorCode,
          },
        )
        expect(result.transactions).toHaveTransaction({
          from: receiveExecutor.address,
          to: deployer.address,
          success: true,
          op: of.OffRamp_NotifyFailure.PREFIX,
          body(body) {
            if (!body) return false
            const msg = of.OffRamp_NotifyFailure.fromSlice(body.beginParse())
            return msg.errorCode === errorCode
          },
        })
      },
    )

    it('should reject Bounced from non-owner', async () => {
      const result = await receiveExecutor.sendReceiveExecutorCCIPReceiveFailed(
        nonOwner.getSender(),
        toNano('0.05'),
        {
          receiver: deployer.address,
          errorCode: null,
        },
      )
      expect(result.transactions).toHaveTransaction({
        from: nonOwner.address,
        to: receiveExecutor.address,
        exitCode: rx.ReceiveExecutor.Errors['ReceiveExecutor_Error.Unauthorized'],
        success: false,
      })
    })

    it('should reject Bounced when state is not Execute', async () => {
      const result = await receiveExecutor.sendReceiveExecutorCCIPReceiveFailed(
        deployer.getSender(),
        toNano('0.05'),
        {
          receiver: deployer.address,
          errorCode: null,
        },
      )
      expect(result.transactions).toHaveTransaction({
        from: deployer.address,
        to: receiveExecutor.address,
        exitCode:
          rx.ReceiveExecutor.Errors['ReceiveExecutor_Error.UpdatingStateOfNonExecutedMessage'],
        success: false,
      })
    })

    it('should reject Bounced with wrong receiver', async () => {
      await transitionToExecuteState()
      const wrongReceiver = await generateRandomTonAddress()
      const result = await receiveExecutor.sendReceiveExecutorCCIPReceiveFailed(
        deployer.getSender(),
        toNano('0.05'),
        {
          receiver: wrongReceiver,
          errorCode: null,
        },
      )
      expect(result.transactions).toHaveTransaction({
        from: deployer.address,
        to: receiveExecutor.address,
        exitCode:
          rx.ReceiveExecutor.Errors['ReceiveExecutor_Error.NotificationFromInvalidReceiver'],
        success: false,
      })
    })
  })

  // --- Token Transfer Tests ---

  describe('ReceiveExecutor - Token Transfers', () => {
    let tokenAdminRegistry: SandboxContract<TreasuryContract>
    let tokenPool: SandboxContract<TreasuryContract>
    // The receiver's Router-owned deposit account and its jetton wallet for the transferred token.
    let receiverAccount: SandboxContract<TreasuryContract>

    let messageWithTT: of.Any2TVMRampMessage

    beforeEach(async () => {
      tokenAdminRegistry = await blockchain.treasury('tokenAdminRegistry')
      tokenPool = await blockchain.treasury('tokenPool')
      receiverAccount = await blockchain.treasury('receiverAccount')
    })

    const tokenTransferOf = (
      transfer: of.Any2TVMTokenTransfer = messageWithTT.tokenAmounts![0],
      registry: Address = tokenAdminRegistry.address,
    ) =>
      rx.ReceiveExecutor_TokenTransfer.create({
        tokenAdminRegistry: registry,
        receiverAccount: receiverAccount.address,
        transfer,
      })

    const initExecute = (
      executor: SandboxContract<rx.ReceiveExecutor>,
      tokenTransfer = tokenTransferOf(),
      value = toNano('1'),
    ) =>
      executor.sendReceiveExecutorInitExecute(deployer.getSender(), value, {
        ...defaultInitExecute,
        root: deployer.address,
        tokenTransfer,
      })

    /** InitExecute -> queries the TokenAdminRegistry. */
    async function initExecuteQueriesRegistry(executor: SandboxContract<rx.ReceiveExecutor>) {
      const result = await initExecute(executor)
      expect(result.transactions).toHaveTransaction({
        from: executor.address,
        to: tokenAdminRegistry.address,
        success: true,
        op: rx.TokenAdminRegistry_GetTokenInfo.PREFIX,
        value: RegistryCosts.getTokenInfo,
      })
      return result
    }

    /** TokenAdminRegistry returns a token pool and its transfer initiator -> sends ReleaseOrMint. */
    async function returnTokenInfoWithPool(
      executor: SandboxContract<rx.ReceiveExecutor>,
      pool: Address = tokenPool.address,
      transferInitiator: Address | null = pool,
    ) {
      const result = await executor.sendTokenAdminRegistryTokenInfo(
        tokenAdminRegistry.getSender(),
        REGISTRY_REPLY_VALUE,
        {
          token: messageWithTT.tokenAmounts![0].token,
          version: 1n,
          poolInfo: rx.TokenAdminRegistry_PoolInfo.create({
            tokenPool: pool,
            transferInitiator,
            admission: TEST_ADMISSION,
          }),
        },
      )
      expect(result.transactions).toHaveTransaction({
        from: executor.address,
        to: deployer.address,
        success: true,
        op: of.OffRamp_ReleaseOrMint.PREFIX,
      })
      return result
    }

    async function transitionToReleaseOrMint(
      executor: SandboxContract<rx.ReceiveExecutor>,
      transferInitiator: Address | null = tokenPool.address,
    ) {
      await initExecuteQueriesRegistry(executor)
      return returnTokenInfoWithPool(executor, tokenPool.address, transferInitiator)
    }

    /** A jetton notification forwarded by a deposit account (`via`). */
    /** Builds the lockbox-authored delivery context carried by a real LR delivery. */
    const lockboxForwardPayload = (
      amount: bigint,
      overrides: {
        initiator?: Address
        queryId?: bigint
        amount?: bigint
        recipient?: Address
        token?: Address
      } = {},
    ) => {
      const withdraw = JettonLockBox_Withdraw.create({
        queryId: overrides.queryId ?? 0n,
        token: overrides.token ?? messageWithTT.tokenAmounts![0].token,
        remoteChainSelector: messageWithTT.header.sourceChainSelector,
        amount: overrides.amount ?? amount,
        recipient: overrides.recipient ?? receiverAccount.address,
        extra: null,
      })
      return beginCell()
        .storeMaybeRef(
          Jetton_ForwardPayloadWrap.toCell(
            Jetton_ForwardPayloadWrap.create({
              initiator: overrides.initiator ?? tokenPool.address,
              context: JettonLockBox_Withdraw.toCell(withdraw),
              forwardPayload: null,
            }),
          ),
        )
        .endCell()
        .asSlice()
    }

    const forwardNotification = (
      executor: SandboxContract<rx.ReceiveExecutor>,
      amount: bigint,
      opts: {
        via?: SandboxContract<TreasuryContract>
        initiator?: Address | null
        /** The pool the executor resolved from TAR (the wrap initiator). */
        pool?: Address
        forwardPayload?: ReturnType<typeof lockboxForwardPayload>
      } = {},
    ) =>
      executor.sendDepositAccountForwardNotification(
        (opts.via ?? receiverAccount).getSender(),
        toNano('0.05'),
        {
          notification: TransferNotificationForRecipient.create({
            queryId: 0n,
            jettonAmount: amount,
            transferInitiator: opts.initiator === undefined ? tokenPool.address : opts.initiator,
            forwardPayload:
              opts.forwardPayload ??
              (opts.initiator === null
                ? beginCell().storeMaybeRef(null).asSlice()
                : lockboxForwardPayload(amount, { initiator: opts.pool })),
          }),
        },
      )

    const expectDelivered = (
      delivered: of.OffRamp_DeliveredTransfer | null | undefined,
      amount: bigint,
    ): boolean => {
      if (!delivered) return false
      const transfer = delivered.transfer
      return (
        delivered.tokenPool.equals(tokenPool.address) &&
        transfer.amount === amount &&
        transfer.localToken.equals(messageWithTT.tokenAmounts![0].token) &&
        transfer.receiver.equals(messageWithTT.receiver) &&
        transfer.remoteChainSelector === messageWithTT.header.sourceChainSelector
      )
    }

    describe('ReceiveExecutor - Pure Token Transfers (No data)', () => {
      let receiveExecutorWithToken: SandboxContract<rx.ReceiveExecutor>

      beforeEach(async () => {
        messageWithTT = createTestMessageWithToken({ receiver: deployer.address })
        receiveExecutorWithToken = await setupTestReceiveExecutor(
          blockchain,
          deployer,
          receiveExecutorCode,
          messageWithTT,
        )
        defaultInitExecute = {
          messageRef: toMessageRef(messageWithTT.header),
          effectiveGasLimit: messageWithTT.gasLimit,
          excesses: rx.ReceiveExecutor_Excesses.create({
            to: deployer.address,
            includesInitValue: true,
          }),
        }
      })

      // --- InitExecute with token transfer ---

      it('should query TokenAdminRegistry when InitExecute has a token transfer', async () => {
        await initExecuteQueriesRegistry(receiveExecutorWithToken)
      })

      it('should reject InitExecute with token transfer from non-owner', async () => {
        const result = await receiveExecutorWithToken.sendReceiveExecutorInitExecute(
          nonOwner.getSender(),
          toNano('0.05'),
          {
            ...defaultInitExecute,
            root: deployer.address,
            tokenTransfer: tokenTransferOf(),
          },
        )
        expect(result.transactions).toHaveTransaction({
          from: nonOwner.address,
          to: receiveExecutorWithToken.address,
          exitCode: rx.ReceiveExecutor.Errors['ReceiveExecutor_Error.Unauthorized'],
          success: false,
        })
      })

      it('should reject InitExecute while the release/mint is in progress', async () => {
        await transitionToReleaseOrMint(receiveExecutorWithToken)
        const result = await initExecute(receiveExecutorWithToken)
        expect(result.transactions).toHaveTransaction({
          from: deployer.address,
          to: receiveExecutorWithToken.address,
          exitCode: rx.ReceiveExecutor.Errors['ReceiveExecutor_Error.ExecutionAlreadyInProgress'],
          success: false,
        })
      })

      // --- TokenAdminRegistry response ---

      it('should send ReleaseOrMint when TokenAdminRegistry returns a token pool', async () => {
        await initExecuteQueriesRegistry(receiveExecutorWithToken)
        const result = await returnTokenInfoWithPool(receiveExecutorWithToken)
        expect(result.transactions).toHaveTransaction({
          from: receiveExecutorWithToken.address,
          to: deployer.address,
          op: of.OffRamp_ReleaseOrMint.PREFIX,
          body(body) {
            if (!body) return false
            const msg = of.OffRamp_ReleaseOrMint.fromSlice(body.beginParse())
            const details = msg.request.transfer.details
            return (
              msg.tokenPool.equals(tokenPool.address) &&
              details.receiver.equals(messageWithTT.receiver) &&
              details.amount === messageWithTT.tokenAmounts![0].amount &&
              details.localToken.equals(messageWithTT.tokenAmounts![0].token)
            )
          },
        })
      })

      it('should send NotifyFailure when destGasAmount is below the pool release admission', async () => {
        await initExecuteQueriesRegistry(receiveExecutorWithToken)
        const result = await receiveExecutorWithToken.sendTokenAdminRegistryTokenInfo(
          tokenAdminRegistry.getSender(),
          toNano('0.05'),
          {
            token: messageWithTT.tokenAmounts![0].token,
            version: 1n,
            poolInfo: rx.TokenAdminRegistry_PoolInfo.create({
              tokenPool: tokenPool.address,
              transferInitiator: tokenPool.address,
              admission: rx.TokenPool_AdmissionBudget.create({
                lockOrBurn: 0n,
                releaseOrMint: toNano('1'),
              }),
            }),
          },
        )
        expect(result.transactions).toHaveTransaction({
          from: receiveExecutorWithToken.address,
          to: deployer.address,
          op: of.OffRamp_NotifyFailure.PREFIX,
          body(body) {
            if (!body) return false
            const msg = of.OffRamp_NotifyFailure.fromSlice(body.beginParse())
            return msg.errorCode === rx.ReceiveExecutor_FailureErrors.TokenAdmissionNotMet
          },
        })
        expect(result.transactions).not.toHaveTransaction({
          from: receiveExecutorWithToken.address,
          to: deployer.address,
          op: of.OffRamp_ReleaseOrMint.PREFIX,
        })
      })

      it('should send NotifyFailure when TokenAdminRegistry returns no token pool', async () => {
        await initExecuteQueriesRegistry(receiveExecutorWithToken)
        const result = await receiveExecutorWithToken.sendTokenAdminRegistryTokenInfo(
          tokenAdminRegistry.getSender(),
          REGISTRY_REPLY_VALUE,
          {
            token: messageWithTT.tokenAmounts![0].token,
            version: 1n,
            poolInfo: null,
          },
        )
        expect(result.transactions).toHaveTransaction({
          from: tokenAdminRegistry.address,
          to: receiveExecutorWithToken.address,
          success: true,
          op: rx.TokenAdminRegistry_TokenInfo.PREFIX,
        })
        expect(result.transactions).toHaveTransaction({
          from: receiveExecutorWithToken.address,
          to: deployer.address,
          success: true,
          op: of.OffRamp_NotifyFailure.PREFIX,
          value: (v) => v! >= OFFRAMP_NOTIFY_COST,
          body(body) {
            if (!body) return false
            const msg = of.OffRamp_NotifyFailure.fromSlice(body.beginParse())
            return msg.errorCode === rx.ReceiveExecutor_FailureErrors.TokenNotEnabledInTokenRegistry
          },
        })
        expect((await blockchain.getContract(receiveExecutorWithToken.address)).balance).toBe(
          Costs.executorDeployment,
        )
      })

      it('should send NotifyFailure when TokenAdminRegistry reports the token is not registered', async () => {
        await initExecuteQueriesRegistry(receiveExecutorWithToken)
        const result = await receiveExecutorWithToken.sendTokenAdminRegistryGetTokenInfoFailed(
          tokenAdminRegistry.getSender(),
          REGISTRY_REPLY_VALUE,
          { token: messageWithTT.tokenAmounts![0].token },
        )
        expect(result.transactions).toHaveTransaction({
          from: tokenAdminRegistry.address,
          to: receiveExecutorWithToken.address,
          success: true,
          op: rx.TokenAdminRegistry_GetTokenInfoFailed.PREFIX,
        })
        expect(result.transactions).toHaveTransaction({
          from: receiveExecutorWithToken.address,
          to: deployer.address,
          success: true,
          op: of.OffRamp_NotifyFailure.PREFIX,
          value: (v) => v! >= OFFRAMP_NOTIFY_COST,
          body(body) {
            if (!body) return false
            const msg = of.OffRamp_NotifyFailure.fromSlice(body.beginParse())
            return msg.errorCode === rx.ReceiveExecutor_FailureErrors.TokenNotEnabledInTokenRegistry
          },
        })
        expect((await blockchain.getContract(receiveExecutorWithToken.address)).balance).toBe(
          Costs.executorDeployment,
        )
      })

      it('should reject GetTokenInfoFailed from non-tokenAdminRegistry', async () => {
        await initExecuteQueriesRegistry(receiveExecutorWithToken)
        const result = await receiveExecutorWithToken.sendTokenAdminRegistryGetTokenInfoFailed(
          nonOwner.getSender(),
          toNano('0.05'),
          { token: messageWithTT.tokenAmounts![0].token },
        )
        expect(result.transactions).toHaveTransaction({
          from: nonOwner.address,
          to: receiveExecutorWithToken.address,
          exitCode: rx.ReceiveExecutor.Errors['ReceiveExecutor_Error.Unauthorized'],
          success: false,
        })
      })

      it('should reject TokenInfo from non-tokenAdminRegistry', async () => {
        await initExecuteQueriesRegistry(receiveExecutorWithToken)
        const result = await receiveExecutorWithToken.sendTokenAdminRegistryTokenInfo(
          nonOwner.getSender(),
          toNano('0.05'),
          {
            token: messageWithTT.tokenAmounts![0].token,
            version: 1n,
            poolInfo: rx.TokenAdminRegistry_PoolInfo.create({
              tokenPool: tokenPool.address,
              transferInitiator: tokenPool.address,
              admission: TEST_ADMISSION,
            }),
          },
        )
        expect(result.transactions).toHaveTransaction({
          from: nonOwner.address,
          to: receiveExecutorWithToken.address,
          exitCode: rx.ReceiveExecutor.Errors['ReceiveExecutor_Error.Unauthorized'],
          success: false,
        })
      })

      it('should reject TokenInfo when state is not TokenAdminRegistryQuery', async () => {
        const result = await receiveExecutorWithToken.sendTokenAdminRegistryTokenInfo(
          tokenAdminRegistry.getSender(),
          toNano('0.05'),
          {
            token: messageWithTT.tokenAmounts![0].token,
            version: 1n,
            poolInfo: rx.TokenAdminRegistry_PoolInfo.create({
              tokenPool: tokenPool.address,
              transferInitiator: tokenPool.address,
              admission: TEST_ADMISSION,
            }),
          },
        )
        expect(result.transactions).toHaveTransaction({
          from: tokenAdminRegistry.address,
          to: receiveExecutorWithToken.address,
          exitCode:
            rx.ReceiveExecutor.Errors['ReceiveExecutor_Error.TokenAdminRegistryUnexpectedResponse'],
          success: false,
        })
      })

      it('should send NotifyFailure when the TokenAdminRegistry query bounces, and re-query it on retry', async () => {
        // No contract lives at the registry address, so the bounceable query bounces back.
        const missingRegistry = await generateRandomTonAddress()
        const result = await initExecute(
          receiveExecutorWithToken,
          tokenTransferOf(undefined, missingRegistry),
        )
        expect(result.transactions).toHaveTransaction({
          from: missingRegistry,
          to: receiveExecutorWithToken.address,
          inMessageBounced: true,
          success: true,
        })
        expect(result.transactions).toHaveTransaction({
          from: receiveExecutorWithToken.address,
          to: deployer.address,
          success: true,
          op: of.OffRamp_NotifyFailure.PREFIX,
        })

        // The registry is fixed on the first execution: the retry queries the stored one again.
        const retry = await initExecute(receiveExecutorWithToken)
        expect(retry.transactions).toHaveTransaction({
          from: receiveExecutorWithToken.address,
          to: missingRegistry,
          op: rx.TokenAdminRegistry_GetTokenInfo.PREFIX,
        })
      })

      it('should reject a TokenAdminRegistry query bounce once the query has failed', async () => {
        const missingRegistry = await generateRandomTonAddress()
        const first = await initExecute(
          receiveExecutorWithToken,
          tokenTransferOf(undefined, missingRegistry),
        )
        const result = await replayBounce(first, receiveExecutorWithToken.address)
        expect(result.transactions).toHaveTransaction({
          from: missingRegistry,
          to: receiveExecutorWithToken.address,
          exitCode:
            rx.ReceiveExecutor.Errors['ReceiveExecutor_Error.TokenAdminRegistryUnexpectedResponse'],
          success: false,
        })
      })

      it('should send NotifyFailure when the OffRamp bounces ReleaseOrMint, and re-query on retry', async () => {
        await initExecuteQueriesRegistry(receiveExecutorWithToken)

        const result = await withRejectingOwner(() =>
          receiveExecutorWithToken.sendTokenAdminRegistryTokenInfo(
            tokenAdminRegistry.getSender(),
            REGISTRY_REPLY_VALUE,
            {
              token: messageWithTT.tokenAmounts![0].token,
              version: 1n,
              poolInfo: rx.TokenAdminRegistry_PoolInfo.create({
                tokenPool: tokenPool.address,
                transferInitiator: tokenPool.address,
                admission: TEST_ADMISSION,
              }),
            },
          ),
        )
        expect(result.transactions).toHaveTransaction({
          from: receiveExecutorWithToken.address,
          to: deployer.address,
          success: false,
          op: of.OffRamp_ReleaseOrMint.PREFIX,
        })
        expect(result.transactions).toHaveTransaction({
          from: deployer.address,
          to: receiveExecutorWithToken.address,
          success: true,
          op: 0xfffffffe,
        })
        expect(result.transactions).toHaveTransaction({
          from: receiveExecutorWithToken.address,
          to: deployer.address,
          op: of.OffRamp_NotifyFailure.PREFIX,
          inMessageBounceable: false,
        })

        // ReleaseOrMintFailed: the retry restarts from the registry query.
        await transitionToReleaseOrMint(receiveExecutorWithToken)
      })

      it('should reject a ReleaseOrMint bounce once the release/mint has failed', async () => {
        await initExecuteQueriesRegistry(receiveExecutorWithToken)
        const first = await withRejectingOwner(() =>
          receiveExecutorWithToken.sendTokenAdminRegistryTokenInfo(
            tokenAdminRegistry.getSender(),
            REGISTRY_REPLY_VALUE,
            {
              token: messageWithTT.tokenAmounts![0].token,
              version: 1n,
              poolInfo: rx.TokenAdminRegistry_PoolInfo.create({
                tokenPool: tokenPool.address,
                transferInitiator: tokenPool.address,
                admission: TEST_ADMISSION,
              }),
            },
          ),
        )
        const result = await replayBounce(first, receiveExecutorWithToken.address)
        expect(result.transactions).toHaveTransaction({
          from: deployer.address,
          to: receiveExecutorWithToken.address,
          exitCode: rx.ReceiveExecutor.Errors['ReceiveExecutor_Error.TokenPoolUnexpectedResponse'],
          success: false,
        })
      })

      // --- Delivery to the receiver's deposit account ---

      it('should send NotifySuccess carrying the delivered transfer once the account receives the amount', async () => {
        await transitionToReleaseOrMint(receiveExecutorWithToken)
        const amount = messageWithTT.tokenAmounts![0].amount
        const result = await forwardNotification(receiveExecutorWithToken, amount)
        expect(result.transactions).toHaveTransaction({
          from: receiverAccount.address,
          to: receiveExecutorWithToken.address,
          success: true,
          op: rx.DepositAccount_ForwardNotification.PREFIX,
        })
        expect(result.transactions).toHaveTransaction({
          from: receiveExecutorWithToken.address,
          to: deployer.address,
          success: true,
          op: of.OffRamp_NotifySuccess.PREFIX,
          body(body) {
            if (!body) return false
            const msg = of.OffRamp_NotifySuccess.fromSlice(body.beginParse())
            return expectDelivered(msg.delivered, amount)
          },
        })
        // Token-only messages report the delivery through NotifySuccess only.
        expect(result.transactions).not.toHaveTransaction({
          op: of.OffRamp_TokenTransferDelivered.PREFIX,
        })
        // gasLimit == 0: the message is finalized without being executed.
        expect(result.transactions).not.toHaveTransaction({
          from: receiveExecutorWithToken.address,
          op: of.OffRamp_DispatchValidated.PREFIX,
        })
      })

      it('should execute the message when gasLimit > 0 even without data', async () => {
        // Deploy an executor for a message with no data but a non-zero gasLimit.
        messageWithTT = createTestMessageWithToken({
          receiver: deployer.address,
          gasLimit: toNano('0.03'),
        })
        const receiveExecutorGas = await setupTestReceiveExecutor(
          blockchain,
          deployer,
          receiveExecutorCode,
          messageWithTT,
        )
        defaultInitExecute = {
          messageRef: toMessageRef(messageWithTT.header),
          effectiveGasLimit: messageWithTT.gasLimit,
          excesses: rx.ReceiveExecutor_Excesses.create({
            to: deployer.address,
            includesInitValue: true,
          }),
        }

        await transitionToReleaseOrMint(receiveExecutorGas)
        const result = await forwardNotification(
          receiveExecutorGas,
          messageWithTT.tokenAmounts![0].amount,
        )
        expect(result.transactions).toHaveTransaction({
          from: receiveExecutorGas.address,
          to: deployer.address,
          success: true,
          op: of.OffRamp_DispatchValidated.PREFIX,
        })
      })

      it('should report the received amount as delivered, whatever the transferred amount was', async () => {
        await transitionToReleaseOrMint(receiveExecutorWithToken)
        const received = messageWithTT.tokenAmounts![0].amount * 1000n - 1n
        const result = await forwardNotification(receiveExecutorWithToken, received)
        expect(result.transactions).toHaveTransaction({
          from: receiveExecutorWithToken.address,
          to: deployer.address,
          success: true,
          op: of.OffRamp_NotifySuccess.PREFIX,
          body(body) {
            if (!body) return false
            const msg = of.OffRamp_NotifySuccess.fromSlice(body.beginParse())
            return expectDelivered(msg.delivered, received)
          },
        })
      })

      it('should only accept ReleaseOrMintFinalized from the selected pool', async () => {
        await transitionToReleaseOrMint(receiveExecutorWithToken)
        const amount = messageWithTT.tokenAmounts![0].amount
        await forwardNotification(receiveExecutorWithToken, amount)

        const out = rx.TokenPool_ReleaseOrMintOutV1.create({ destinationAmount: amount })
        const spoofed = await receiveExecutorWithToken.sendTokenPoolReleaseOrMintFinalized(
          nonOwner.getSender(),
          toNano('0.05'),
          { queryId: 0n, out },
        )
        expect(spoofed.transactions).toHaveTransaction({
          from: nonOwner.address,
          to: receiveExecutorWithToken.address,
          exitCode: rx.ReceiveExecutor.Errors['ReceiveExecutor_Error.Unauthorized'],
          success: false,
        })

        const genuine = await receiveExecutorWithToken.sendTokenPoolReleaseOrMintFinalized(
          tokenPool.getSender(),
          toNano('0.05'),
          { queryId: 0n, out },
        )
        expect(genuine.transactions).toHaveTransaction({
          from: tokenPool.address,
          to: receiveExecutorWithToken.address,
          success: true,
        })
        expect(genuine.transactions).toHaveTransaction({
          from: receiveExecutorWithToken.address,
          to: deployer.address,
          success: true,
          body: (body) => !!body && body.beginParse().remainingBits === 0,
        })
      })

      it('should reject notifications not forwarded by the receiver account', async () => {
        await transitionToReleaseOrMint(receiveExecutorWithToken)
        const amount = messageWithTT.tokenAmounts![0].amount
        const spoofed = await forwardNotification(receiveExecutorWithToken, amount, {
          via: nonOwner,
        })
        expect(spoofed.transactions).toHaveTransaction({
          from: nonOwner.address,
          to: receiveExecutorWithToken.address,
          exitCode:
            rx.ReceiveExecutor.Errors['ReceiveExecutor_Error.UnexpectedDepositNotification'],
          success: false,
        })
        expect(spoofed.transactions).not.toHaveTransaction({
          from: receiveExecutorWithToken.address,
          op: of.OffRamp_NotifySuccess.PREFIX,
        })

        // The spoofed amount was not counted: the genuine delivery alone completes the transfer.
        const genuine = await forwardNotification(receiveExecutorWithToken, amount)
        expect(genuine.transactions).toHaveTransaction({
          from: receiveExecutorWithToken.address,
          op: of.OffRamp_NotifySuccess.PREFIX,
        })
      })

      it('should reject notifications from a transfer initiator other than the registered one', async () => {
        await transitionToReleaseOrMint(receiveExecutorWithToken)
        const amount = messageWithTT.tokenAmounts![0].amount
        for (const initiator of [nonOwner.address, null]) {
          const result = await forwardNotification(receiveExecutorWithToken, amount, { initiator })
          expect(result.transactions).toHaveTransaction({
            from: receiverAccount.address,
            to: receiveExecutorWithToken.address,
            exitCode:
              rx.ReceiveExecutor.Errors['ReceiveExecutor_Error.UnexpectedDepositNotification'],
            success: false,
          })
          expect(result.transactions).not.toHaveTransaction({
            from: receiveExecutorWithToken.address,
            op: of.OffRamp_NotifySuccess.PREFIX,
          })
        }

        const genuine = await forwardNotification(receiveExecutorWithToken, amount)
        expect(genuine.transactions).toHaveTransaction({
          from: receiveExecutorWithToken.address,
          op: of.OffRamp_NotifySuccess.PREFIX,
        })
      })

      it('should reject a custody delivery that is not tagged by the selected pool', async () => {
        const custody = await blockchain.treasury('custody')
        await transitionToReleaseOrMint(receiveExecutorWithToken, custody.address)
        const amount = messageWithTT.tokenAmounts![0].amount

        // The custody contract produced the transfer, but its wrap names a different pool.
        const spoof = await forwardNotification(receiveExecutorWithToken, amount, {
          initiator: custody.address,
          forwardPayload: lockboxForwardPayload(amount, { initiator: nonOwner.address }),
        })
        expect(spoof.transactions).toHaveTransaction({
          from: receiverAccount.address,
          to: receiveExecutorWithToken.address,
          exitCode:
            rx.ReceiveExecutor.Errors['ReceiveExecutor_Error.UnexpectedDepositNotification'],
          success: false,
        })
        expect(spoof.transactions).not.toHaveTransaction({
          from: receiveExecutorWithToken.address,
          op: of.OffRamp_NotifySuccess.PREFIX,
        })

        // The genuine custody delivery is tagged with the selected pool.
        const genuine = await forwardNotification(receiveExecutorWithToken, amount, {
          initiator: custody.address,
        })
        expect(genuine.transactions).toHaveTransaction({
          from: receiveExecutorWithToken.address,
          op: of.OffRamp_NotifySuccess.PREFIX,
        })
      })

      it('should match the transfer initiator registered in the TokenAdminRegistry instead of the pool', async () => {
        const lockbox = await blockchain.treasury('lockbox')
        await transitionToReleaseOrMint(receiveExecutorWithToken, lockbox.address)
        const amount = messageWithTT.tokenAmounts![0].amount

        const fromPool = await forwardNotification(receiveExecutorWithToken, amount)
        expect(fromPool.transactions).not.toHaveTransaction({
          from: receiveExecutorWithToken.address,
          op: of.OffRamp_NotifySuccess.PREFIX,
        })

        const fromLockbox = await forwardNotification(receiveExecutorWithToken, amount, {
          initiator: lockbox.address,
        })
        expect(fromLockbox.transactions).toHaveTransaction({
          from: receiveExecutorWithToken.address,
          op: of.OffRamp_NotifySuccess.PREFIX,
        })
      })

      it('should only accept a delivery without transfer initiator when the pool mints', async () => {
        await transitionToReleaseOrMint(receiveExecutorWithToken, null)
        const amount = messageWithTT.tokenAmounts![0].amount

        const withInitiator = await forwardNotification(receiveExecutorWithToken, amount)
        expect(withInitiator.transactions).not.toHaveTransaction({
          from: receiveExecutorWithToken.address,
          op: of.OffRamp_NotifySuccess.PREFIX,
        })

        const minted = await forwardNotification(receiveExecutorWithToken, amount, {
          initiator: null,
        })
        expect(minted.transactions).toHaveTransaction({
          from: receiveExecutorWithToken.address,
          op: of.OffRamp_NotifySuccess.PREFIX,
        })
      })

      it('should reject notifications before the release/mint was sent', async () => {
        await initExecuteQueriesRegistry(receiveExecutorWithToken)
        const result = await forwardNotification(
          receiveExecutorWithToken,
          messageWithTT.tokenAmounts![0].amount,
        )
        expect(result.transactions).toHaveTransaction({
          from: receiverAccount.address,
          to: receiveExecutorWithToken.address,
          exitCode:
            rx.ReceiveExecutor.Errors['ReceiveExecutor_Error.UnexpectedDepositNotification'],
          success: false,
        })
        expect(result.transactions).not.toHaveTransaction({
          from: receiveExecutorWithToken.address,
          op: of.OffRamp_NotifySuccess.PREFIX,
        })
      })

      it('should reject notifications after the transfer was delivered', async () => {
        await transitionToReleaseOrMint(receiveExecutorWithToken)
        const amount = messageWithTT.tokenAmounts![0].amount
        await forwardNotification(receiveExecutorWithToken, amount)
        const again = await forwardNotification(receiveExecutorWithToken, amount)
        expect(again.transactions).toHaveTransaction({
          from: receiverAccount.address,
          to: receiveExecutorWithToken.address,
          exitCode:
            rx.ReceiveExecutor.Errors['ReceiveExecutor_Error.UnexpectedDepositNotification'],
          success: false,
        })
        expect(again.transactions).not.toHaveTransaction({
          from: receiveExecutorWithToken.address,
          op: of.OffRamp_NotifySuccess.PREFIX,
        })
      })

      // --- TokenPool release/mint failure ---

      it('should send NotifyFailure when ReleaseOrMintFailure', async () => {
        await transitionToReleaseOrMint(receiveExecutorWithToken)
        const result = await receiveExecutorWithToken.sendTokenPoolReleaseOrMintFailure(
          tokenPool.getSender(),
          toNano('0.05'),
          {
            errorCode: 1n,
          },
        )
        expect(result.transactions).toHaveTransaction({
          from: receiveExecutorWithToken.address,
          to: deployer.address,
          success: true,
          op: of.OffRamp_NotifyFailure.PREFIX,
        })
      })

      it('should reject ReleaseOrMintFailure from non-tokenPool', async () => {
        await transitionToReleaseOrMint(receiveExecutorWithToken)
        const result = await receiveExecutorWithToken.sendTokenPoolReleaseOrMintFailure(
          nonOwner.getSender(),
          toNano('0.05'),
          {
            errorCode: 1n,
          },
        )
        expect(result.transactions).toHaveTransaction({
          from: nonOwner.address,
          to: receiveExecutorWithToken.address,
          exitCode: rx.ReceiveExecutor.Errors['ReceiveExecutor_Error.Unauthorized'],
          success: false,
        })
      })

      it('should reject ReleaseOrMintFailure when state is not TokenTransfer', async () => {
        const result = await receiveExecutorWithToken.sendTokenPoolReleaseOrMintFailure(
          tokenPool.getSender(),
          toNano('0.05'),
          {
            errorCode: 1n,
          },
        )
        expect(result.transactions).toHaveTransaction({
          from: tokenPool.address,
          to: receiveExecutorWithToken.address,
          exitCode: rx.ReceiveExecutor.Errors['ReceiveExecutor_Error.TokenPoolUnexpectedResponse'],
          success: false,
        })
      })

      // --- ReleaseOrMintBounced (from owner) ---

      it('should send NotifyFailure when ReleaseOrMintBounced', async () => {
        await transitionToReleaseOrMint(receiveExecutorWithToken)
        const result = await receiveExecutorWithToken.sendReceiveExecutorReleaseOrMintFailed(
          deployer.getSender(),
          toNano('0.05'),
          {
            errorCode: 1n,
          },
        )
        expect(result.transactions).toHaveTransaction({
          from: deployer.address,
          to: receiveExecutorWithToken.address,
          success: true,
          op: rx.ReceiveExecutor_ReleaseOrMintFailed.PREFIX,
        })
        expect(result.transactions).toHaveTransaction({
          from: receiveExecutorWithToken.address,
          to: deployer.address,
          success: true,
          op: of.OffRamp_NotifyFailure.PREFIX,
          body(body) {
            if (!body) return false
            const msg = of.OffRamp_NotifyFailure.fromSlice(body.beginParse())
            return msg.errorCode === 1n
          },
        })
      })

      it('should reject ReleaseOrMintBounced from non-owner', async () => {
        await transitionToReleaseOrMint(receiveExecutorWithToken)
        const result = await receiveExecutorWithToken.sendReceiveExecutorReleaseOrMintFailed(
          nonOwner.getSender(),
          toNano('0.05'),
          {
            errorCode: 1n,
          },
        )
        expect(result.transactions).toHaveTransaction({
          from: nonOwner.address,
          to: receiveExecutorWithToken.address,
          exitCode: rx.ReceiveExecutor.Errors['ReceiveExecutor_Error.Unauthorized'],
          success: false,
        })
      })

      it('should reject ReleaseOrMintBounced when state is not ReleaseOrMint', async () => {
        const result = await receiveExecutorWithToken.sendReceiveExecutorReleaseOrMintFailed(
          deployer.getSender(),
          toNano('0.05'),
          {
            errorCode: 1n,
          },
        )
        expect(result.transactions).toHaveTransaction({
          from: deployer.address,
          to: receiveExecutorWithToken.address,
          exitCode: rx.ReceiveExecutor.Errors['ReceiveExecutor_Error.TokenPoolUnexpectedResponse'],
          success: false,
        })
      })

      // --- Retry flows ---

      it('should re-query TokenAdminRegistry when retrying from TokenAdminRegistryQueryFailed', async () => {
        // First query fails because no token pool is returned.
        await initExecuteQueriesRegistry(receiveExecutorWithToken)
        await receiveExecutorWithToken.sendTokenAdminRegistryTokenInfo(
          tokenAdminRegistry.getSender(),
          toNano('0.05'),
          {
            token: messageWithTT.tokenAmounts![0].token,
            version: 1n,
            poolInfo: null,
          },
        )

        // Retry InitExecute: should query TokenAdminRegistry again.
        await initExecuteQueriesRegistry(receiveExecutorWithToken)
      })

      it('should re-query TokenAdminRegistry when retrying from ReleaseOrMintFailed', async () => {
        // First transfer fails.
        await transitionToReleaseOrMint(receiveExecutorWithToken)
        await receiveExecutorWithToken.sendTokenPoolReleaseOrMintFailure(
          tokenPool.getSender(),
          toNano('0.05'),
          {
            errorCode: 1n,
          },
        )

        // Retry InitExecute: should query TokenAdminRegistry again.
        await transitionToReleaseOrMint(receiveExecutorWithToken)

        const delivered = await forwardNotification(
          receiveExecutorWithToken,
          messageWithTT.tokenAmounts![0].amount,
        )
        expect(delivered.transactions).toHaveTransaction({
          from: receiveExecutorWithToken.address,
          to: deployer.address,
          op: of.OffRamp_NotifySuccess.PREFIX,
        })
      })

      // --- gasOverride with token transfers ---

      it('should use tokenGasOverride for releaseOrMint when greater than destGasAmount', async () => {
        messageWithTT = createTestMessageWithToken({
          receiver: deployer.address,
          destGasAmount: toNano('0.1'),
        })
        // Deploy a ReceiveExecutor with a token transfer that has a realistic destGasAmount.
        const receiveExecutorLowGas = await setupTestReceiveExecutor(
          blockchain,
          deployer,
          receiveExecutorCode,
          messageWithTT,
        )

        // InitExecute with a gasOverride that has a higher tokenGasOverride.
        const tokenGasOverride = messageWithTT.tokenAmounts![0].destGasAmount + toNano('0.01')
        await receiveExecutorLowGas.sendReceiveExecutorInitExecute(
          deployer.getSender(),
          toNano('1'),
          {
            ...defaultInitExecute,
            root: deployer.address,
            tokenTransfer: tokenTransferOf({
              ...messageWithTT.tokenAmounts![0],
              destGasAmount: tokenGasOverride,
            }),
            effectiveGasLimit: toNano('0.01'),
          },
        )
        const result = await returnTokenInfoWithPool(receiveExecutorLowGas)

        // The ReleaseOrMint message should be sent successfully.
        expect(result.transactions).toHaveTransaction({
          from: receiveExecutorLowGas.address,
          to: deployer.address,
          success: true,
          op: of.OffRamp_ReleaseOrMint.PREFIX,
          value: tokenGasOverride + OFFRAMP_RELEASE_OR_MINT_COST, // The value sent should be more than tokenGasOverride.
          body(x) {
            if (x == undefined) throw new Error('ReleaseOrMint body is undefined')
            const msg = of.OffRamp_ReleaseOrMint.fromSlice(x.beginParse())
            expect(msg.destGasAmount).toEqual(tokenGasOverride) // The destGasAmount should be the tokenGasOverride.
            return true
          },
        })
      })

      it('should use destGasAmount for releaseOrMint when tokenGasOverride is lower', async () => {
        const destGasAmount = toNano('0.1')
        messageWithTT = createTestMessageWithToken({ receiver: deployer.address, destGasAmount })
        const receiveExecutorHighGas = await setupTestReceiveExecutor(
          blockchain,
          deployer,
          receiveExecutorCode,
          messageWithTT,
        )

        // InitExecute with a gasOverride that has a lower tokenGasOverride.
        await receiveExecutorHighGas.sendReceiveExecutorInitExecute(
          deployer.getSender(),
          toNano('1'),
          {
            ...defaultInitExecute,
            root: deployer.address,
            tokenTransfer: tokenTransferOf(),
            effectiveGasLimit: destGasAmount - toNano('0.001'),
          },
        )
        const result = await returnTokenInfoWithPool(receiveExecutorHighGas)

        // The ReleaseOrMint message should be sent successfully.
        expect(result.transactions).toHaveTransaction({
          from: receiveExecutorHighGas.address,
          to: deployer.address,
          success: true,
          op: of.OffRamp_ReleaseOrMint.PREFIX,
          value: destGasAmount + OFFRAMP_RELEASE_OR_MINT_COST, // The value sent should be more than destGasAmount.
          body(x) {
            if (x == undefined) throw new Error('ReleaseOrMint body is undefined')
            const msg = of.OffRamp_ReleaseOrMint.fromSlice(x.beginParse())
            expect(msg.destGasAmount).toEqual(destGasAmount) // The destGasAmount should be the destGasAmount.
            return true
          },
        })
      })
    })

    describe('ReceiveExecutor - PTT', () => {
      let receiveExecutorPtt: SandboxContract<rx.ReceiveExecutor>

      beforeEach(async () => {
        messageWithTT = createTestMessageWithToken({
          receiver: deployer.address,
          data: snakeData('0xdeadbeef'),
          gasLimit: toNano('0.03'),
        })
        receiveExecutorPtt = await setupTestReceiveExecutor(
          blockchain,
          deployer,
          receiveExecutorCode,
          messageWithTT,
        )

        defaultInitExecute = {
          messageRef: toMessageRef(messageWithTT.header),
          effectiveGasLimit: messageWithTT.gasLimit,
          excesses: rx.ReceiveExecutor_Excesses.create({
            to: deployer.address,
            includesInitValue: true,
          }),
        }
      })

      /** The receiver account receives the full amount -> the message is executed. */
      async function deliverAndExecute() {
        const result = await forwardNotification(
          receiveExecutorPtt,
          messageWithTT.tokenAmounts![0].amount,
        )
        expect(result.transactions).toHaveTransaction({
          from: receiveExecutorPtt.address,
          to: deployer.address,
          success: true,
          op: of.OffRamp_DispatchValidated.PREFIX,
        })
        return result
      }

      // A PTT message carries both a token transfer and data, so after the token
      // transfer completes the message is executed (DispatchValidated) instead of
      // being finalized with NotifySuccess.
      async function transitionToPttExecute() {
        await transitionToReleaseOrMint(receiveExecutorPtt)
        return deliverAndExecute()
      }

      it('should execute the message after the token transfer completes', async () => {
        const result = await transitionToPttExecute()
        expect(result.transactions).not.toHaveTransaction({
          from: receiveExecutorPtt.address,
          op: of.OffRamp_NotifySuccess.PREFIX,
        })
      })

      it('should report the delivery to the OffRamp independently of the execution', async () => {
        const result = await transitionToPttExecute()
        expect(result.transactions).toHaveTransaction({
          from: receiveExecutorPtt.address,
          to: deployer.address,
          success: true,
          op: of.OffRamp_TokenTransferDelivered.PREFIX,
          body(body) {
            if (!body) return false
            const msg = of.OffRamp_TokenTransferDelivered.fromSlice(body.beginParse())
            return expectDelivered(msg.delivered, messageWithTT.tokenAmounts![0].amount)
          },
        })
      })

      it('should attempt execution when gasLimit is 0 but data is present', async () => {
        // Deploy an executor for a message with data but a zero gasLimit: the
        // dispatch is still attempted (only empty data AND zero gas skips it).
        // The OffRamp then rejects it for gas below minGasLimit — that blocking
        // is covered by the OffRamp e2e suite.
        messageWithTT = createTestMessageWithToken({
          receiver: deployer.address,
          data: snakeData('0xdeadbeef'),
          gasLimit: 0n,
        })
        receiveExecutorPtt = await setupTestReceiveExecutor(
          blockchain,
          deployer,
          receiveExecutorCode,
          messageWithTT,
        )
        defaultInitExecute = {
          messageRef: toMessageRef(messageWithTT.header),
          effectiveGasLimit: messageWithTT.gasLimit,
          excesses: rx.ReceiveExecutor_Excesses.create({
            to: deployer.address,
            includesInitValue: true,
          }),
        }

        await transitionToReleaseOrMint(receiveExecutorPtt)
        const result = await forwardNotification(
          receiveExecutorPtt,
          messageWithTT.tokenAmounts![0].amount,
        )
        expect(result.transactions).toHaveTransaction({
          from: receiveExecutorPtt.address,
          to: deployer.address,
          success: true,
          op: of.OffRamp_DispatchValidated.PREFIX,
        })
        expect(result.transactions).not.toHaveTransaction({
          from: receiveExecutorPtt.address,
          op: of.OffRamp_NotifySuccess.PREFIX,
        })
      })

      it('should dispatch the delivered amount instead of the source amount', async () => {
        const sourceAmount = 10n ** 18n
        const destinationAmount = 10n ** 9n
        const token = (await blockchain.treasury('localToken')).address
        messageWithTT = createTestMessageWithToken({
          receiver: deployer.address,
          data: snakeData('0xdeadbeef'),
          amount: sourceAmount,
          token,
          gasLimit: toNano('0.03'),
        })
        receiveExecutorPtt = await setupTestReceiveExecutor(
          blockchain,
          deployer,
          receiveExecutorCode,
          messageWithTT,
        )
        defaultInitExecute = {
          ...defaultInitExecute,
          messageRef: toMessageRef(messageWithTT.header),
        }

        await transitionToReleaseOrMint(receiveExecutorPtt)
        const result = await forwardNotification(receiveExecutorPtt, destinationAmount)
        expect(result.transactions).toHaveTransaction({
          from: receiveExecutorPtt.address,
          to: deployer.address,
          success: true,
          op: of.OffRamp_DispatchValidated.PREFIX,
          body: (body) => {
            const msg = of.OffRamp_DispatchValidated.fromSlice(body!.beginParse())
            return (
              msg.tokenAmounts?.length === 1 &&
              msg.tokenAmounts[0].amount === destinationAmount &&
              msg.tokenAmounts[0].token.equals(token)
            )
          },
        })
      })

      it('should send NotifySuccess without a delivery on Confirm after PTT execution', async () => {
        await transitionToPttExecute()
        const result = await receiveExecutorPtt.sendReceiveExecutorCCIPReceiveConfirm(
          deployer.getSender(),
          toNano('0.05'),
          {
            receiver: deployer.address,
            execId: 0n, // unused by the executor
          },
        )
        expect(result.transactions).toHaveTransaction({
          from: receiveExecutorPtt.address,
          to: deployer.address,
          success: true,
          op: of.OffRamp_NotifySuccess.PREFIX,
          body(body) {
            if (!body) return false
            return of.OffRamp_NotifySuccess.fromSlice(body.beginParse()).delivered == null
          },
        })
      })

      it('should send NotifyFailure on Bounced after PTT execution', async () => {
        await transitionToPttExecute()
        const result = await receiveExecutorPtt.sendReceiveExecutorCCIPReceiveFailed(
          deployer.getSender(),
          toNano('0.05'),
          {
            receiver: deployer.address,
            errorCode: null,
          },
        )
        expect(result.transactions).toHaveTransaction({
          from: receiveExecutorPtt.address,
          to: deployer.address,
          success: true,
          op: of.OffRamp_NotifyFailure.PREFIX,
        })
      })

      it('should retry the message execution without re-reporting the delivery when retrying from ExecuteFailed', async () => {
        // Execute the message, then bounce it to set ExecuteFailed.
        await transitionToPttExecute()
        await receiveExecutorPtt.sendReceiveExecutorCCIPReceiveFailed(
          deployer.getSender(),
          toNano('0.05'),
          {
            receiver: deployer.address,
            errorCode: null,
          },
        )

        // Retry InitExecute: token transfer is already done (TokenTransferSuccess),
        // so it should re-execute the message (DispatchValidated).
        const result = await initExecute(receiveExecutorPtt)
        expect(result.transactions).toHaveTransaction({
          from: receiveExecutorPtt.address,
          to: deployer.address,
          success: true,
          op: of.OffRamp_DispatchValidated.PREFIX,
        })
        expect(result.transactions).not.toHaveTransaction({
          op: of.OffRamp_TokenTransferDelivered.PREFIX,
        })
      })

      // --- PTT retry flows ---
      // When a PTT message fails during the token transfer phase, the retry must
      // resume the token transfer AND then continue to execute the message.

      it('should retry both token transfer and execution when retrying from TokenAdminRegistryQueryFailed', async () => {
        // First query fails because no token pool is returned.
        await initExecuteQueriesRegistry(receiveExecutorPtt)
        await receiveExecutorPtt.sendTokenAdminRegistryTokenInfo(
          tokenAdminRegistry.getSender(),
          toNano('0.05'),
          {
            token: messageWithTT.tokenAmounts![0].token,
            version: 1n,
            poolInfo: null,
          },
        )

        // Retry InitExecute: should re-query TokenAdminRegistry, then resume the
        // token transfer and finally execute the message.
        await transitionToReleaseOrMint(receiveExecutorPtt)
        await deliverAndExecute()
      })

      it('should retry both token transfer and execution when retrying from ReleaseOrMintFailed', async () => {
        // First transfer fails.
        await transitionToReleaseOrMint(receiveExecutorPtt)
        await receiveExecutorPtt.sendTokenPoolReleaseOrMintFailure(
          tokenPool.getSender(),
          toNano('0.05'),
          {
            errorCode: 1n,
          },
        )

        // Retry InitExecute: should re-query TokenAdminRegistry, then execute the message.
        await transitionToReleaseOrMint(receiveExecutorPtt)
        await deliverAndExecute()
      })

      it('should use the current registry pool when retrying from ReleaseOrMintFailed', async () => {
        await transitionToReleaseOrMint(receiveExecutorPtt)
        await receiveExecutorPtt.sendTokenPoolReleaseOrMintFailure(
          tokenPool.getSender(),
          toNano('0.05'),
          {
            errorCode: 1n,
          },
        )

        // Token admin re-points the registry entry to a new pool.
        const newTokenPool = await blockchain.treasury('newTokenPool')
        await initExecuteQueriesRegistry(receiveExecutorPtt)
        const returnResult = await returnTokenInfoWithPool(receiveExecutorPtt, newTokenPool.address)
        expect(returnResult.transactions).toHaveTransaction({
          from: receiveExecutorPtt.address,
          to: deployer.address,
          success: true,
          op: of.OffRamp_ReleaseOrMint.PREFIX,
          body: (body) => {
            const msg = of.OffRamp_ReleaseOrMint.fromSlice(body!.beginParse())
            return msg.tokenPool.equals(newTokenPool.address)
          },
        })

        // A transfer initiated by the stale pool is no longer matched.
        const staleResult = await forwardNotification(
          receiveExecutorPtt,
          messageWithTT.tokenAmounts![0].amount,
        )
        expect(staleResult.transactions).not.toHaveTransaction({
          from: receiveExecutorPtt.address,
          op: of.OffRamp_DispatchValidated.PREFIX,
        })

        const finishedResult = await forwardNotification(
          receiveExecutorPtt,
          messageWithTT.tokenAmounts![0].amount,
          { initiator: newTokenPool.address, pool: newTokenPool.address },
        )
        expect(finishedResult.transactions).toHaveTransaction({
          from: receiveExecutorPtt.address,
          to: deployer.address,
          success: true,
          op: of.OffRamp_DispatchValidated.PREFIX,
        })
      })
    })
  })

  afterAll(async () => {
    if (process.env['COVERAGE'] === 'true') {
      // Skip coverage for old version
      const testSuitePrefix = 'receive_executor_unit_tests'
      await coverage.generateCoverageArtifacts(blockchain, testSuitePrefix, [
        {
          code: receiveExecutorCode,
          name: 'receive_executor',
        },
      ])
    }
  })
})
