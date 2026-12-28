import { Blockchain, SandboxContract, SendMessageResult, TreasuryContract } from '@ton/sandbox'
import { Address, beginCell, Cell, toNano } from '@ton/core'
import '@ton/test-utils'

import { FeeTokens } from '@chainlink/ton-ccip-contracts'
import { getValidatedFee } from '../../../../testing/helpers/ccip/ccipSend/fee'
import { contractCode } from '../../../../testing/helpers/common/codeLoader'
import { FromBuffer } from '../../../../testing/helpers/ccip/CrossChainAddressCodec'
import * as deployable from '../../../../testing/helpers/lib/Deployable'
import * as fq from '@chainlink/ton-ccip-contracts/bindings/FeeQuoter'
import * as or from '@chainlink/ton-ccip-contracts/bindings/OnRamp'
import * as rt from '@chainlink/ton-ccip-contracts/bindings/Router'
import { Costs, getSenderAccountCost } from '../../../../testing/helpers/ccip/Router'
import { Costs as RegistryCosts } from '../../../../testing/helpers/ccip/TokenAdminRegistry'
import * as tar from '@chainlink/ton-ccip-contracts/bindings/TokenAdminRegistry'
import * as tp from '@chainlink/ton-ccip-contracts/bindings/pool/TokenPool'
import { JettonWallet } from '@chainlink/ton-ccip-contracts/bindings/cct/JettonWallet'
import { setup } from '../../../ccip/router/Router.Setup'
import { ChainFamilySelectors, ChainSelectors } from '../../../utils/Selectors'
import EVM_ADDRESS from '../../../utils/evmAddress'
import { AddressBook, BalanceRule, GasReport, gasReportConfig } from '../../utils'
import {
  createExtraArgs,
  createMaxContext,
  createPayloadBytes,
  HARD_MAX_DATA_BYTES,
  SEND_DATA_SIZE_SWEEP,
} from '../messaging/config'
import { deployTokenWithPool, POOL_KINDS, TokenWithPool } from './pools'
import { onRampRetains } from '../onRampRetains'
import { Namespaces } from '@chainlink/ton-contracts/bindings/lib/Deployable'
import { deployable as deployableLib } from '@chainlink/ton-contracts'

const DEST_CHAIN_SELECTOR = ChainSelectors.testselectors.CHAINSEL_EVM_TEST_90000001
const TOKEN_AMOUNT = toNano('5')

const jestConsole = console

describe('CCIP OnRamp Token Transfer Gas Estimation', () => {
  let blockchain: Blockchain
  let report: GasReport
  let deployer: SandboxContract<TreasuryContract>
  let sender: SandboxContract<TreasuryContract>
  let router: SandboxContract<rt.Router>
  let onRamp: SandboxContract<or.OnRamp>
  let feeQuoter: SandboxContract<fq.FeeQuoter>
  let tokenAdminRegistry: SandboxContract<tar.TokenAdminRegistry>
  let deployableCode: Cell

  beforeEach(() => {
    global.console = require('console')
  })
  afterEach(() => {
    global.console = jestConsole
  })
  afterAll(() => report.finish())

  beforeAll(async () => {
    blockchain = await Blockchain.create({ config: await gasReportConfig() })
    // Frozen time: no storage fees, so per-transaction balance deltas are exact.
    blockchain.now = 1
    report = new GasReport('tokens-onramp', blockchain)
    deployer = await blockchain.treasury('deployer')
    sender = await blockchain.treasury('sender')
    deployableCode = await contractCode.ccip.local('Deployable')

    tokenAdminRegistry = blockchain.openContract(
      tar.TokenAdminRegistry.fromStorage(
        { id: 0n, ownable: tar.Ownable2Step.create({ owner: deployer.address }) },
        { overrideContractCode: await contractCode.ccip.local('TokenAdminRegistry') },
      ),
    )
    await tokenAdminRegistry.sendDeploy(deployer.getSender(), toNano('0.1'))
    ;({ router, feeQuoter, onRamp } = await setup(blockchain, {
      deployer,
      sender,
      tokenAdminRegistry: tokenAdminRegistry.address,
    }))
    blockchain.verbosity = { ...blockchain.verbosity, print: false, debugLogs: false }

    // Lift the lane limits so the data size sweep fits alongside a token transfer.
    const configResult = await feeQuoter.sendFeeQuoterUpdateDestChainConfigs(
      deployer.getSender(),
      toNano('1'),
      {
        updates: [
          fq.FeeQuoter_UpdateDestChainConfig.create({
            destChainSelector: DEST_CHAIN_SELECTOR,
            destChainConfig: fq.FeeQuoterDestChainConfig.create({
              isEnabled: true,
              maxNumberOfTokensPerMsg: 1n,
              maxDataBytes: 40000n,
              maxPerMsgGasLimit: 100000n,
              destGasOverhead: 0n,
              destGasPerPayloadByteBase: 0n,
              destGasPerPayloadByteHigh: 0n,
              destGasPerPayloadByteThreshold: 0n,
              destDataAvailabilityOverheadGas: 0n,
              destGasPerDataAvailabilityByte: 0n,
              destDataAvailabilityMultiplierBps: 0n,
              chainFamilySelector: ChainFamilySelectors.evm,
              defaultTokenFeeUsdCents: 0n,
              defaultTokenDestGasOverhead: 90000n,
              defaultTxGasLimit: 1n,
              gasMultiplierWeiPerEth: 0n,
              gasPriceStalenessThreshold: 0n,
              networkFeeUsdCents: 0n,
            }),
          }),
        ],
      },
    )
    expect(configResult.transactions).toHaveTransaction({ to: feeQuoter.address, success: true })
  })

  async function deployRegisteredToken(
    kind: (typeof POOL_KINDS)[number],
    remoteTokenAddress = FromBuffer(Buffer.concat([Buffer.alloc(12), Buffer.alloc(20, 0xab)])),
  ) {
    const token = await deployTokenWithPool({
      blockchain,
      deployer,
      kind,
      router: router.address,
      remoteChainSelector: DEST_CHAIN_SELECTOR,
      remotePoolAddress: EVM_ADDRESS,
      remoteTokenAddress,
      allowedDepositNamespaces: new Set([Namespaces.SenderAccount]),
      mints: [{ to: sender.address, amount: TOKEN_AMOUNT * 20n }],
    })

    const registration = await tokenAdminRegistry.sendTokenAdminRegistryRegisterToken(
      deployer.getSender(),
      toNano('0.2'),
      {
        tokenAddress: token.minter.address,
        tokenInfo: tar.TokenRegistry_TokenInfo.create({
          tokenPool: token.pool,
          transferInitiator: token.transferInitiator,
          version: 1n,
        }),
        administrator: deployer.address,
      },
    )
    expect(registration.transactions).toHaveTransaction({ deploy: true, success: true })

    const feeConfig = await feeQuoter.sendFeeQuoterUpdateTokenTransferFeeConfigs(
      deployer.getSender(),
      toNano('1'),
      {
        updates: new Map([
          [
            DEST_CHAIN_SELECTOR,
            fq.UpdateTokenTransferFeeConfig.create({
              add: new Map([
                [
                  token.minter.address,
                  fq.TokenTransferFeeConfig.create({
                    isEnabled: true,
                    minFeeUsdCents: 25n,
                    maxFeeUsdCents: 500n,
                    deciBps: 0n,
                    destGasOverhead: 90000n,
                    destBytesOverhead: 32n,
                  }),
                ],
              ]),
              remove: [],
            }),
          ],
        ]),
      },
    )
    expect(feeConfig.transactions).toHaveTransaction({ to: feeQuoter.address, success: true })

    return token
  }

  async function addressBook(token: TokenWithPool, user = sender) {
    const senderAccount = await router.getSenderAccountAddress(user.address, token.minter.address)
    const wallet = (owner: Address) => token.minter.getWalletAddress(owner)
    const book = new AddressBook({
      Sender: [user, 'external'],
      Router: [router, 'ccip'],
      OnRamp: [onRamp, 'ccip'],
      FeeQuoter: [feeQuoter, 'ccip'],
      SenderAccount: [senderAccount, 'ccip'],
      TokenAdminRegistry: [tokenAdminRegistry, 'registry'],
      TokenAdminRegistryEntry: [
        deployableLib.deriveAddress(
          tokenAdminRegistry.address,
          Namespaces.TokenRegistry,
          beginCell().storeAddress(token.minter.address),
          deployableCode,
        ),
        'registry',
      ],
      [`${token.kind}Pool`]: [token.pool, 'token'],
      Minter: [token.minter, 'token'],
      SenderWallet: [await wallet(user.address), 'token'],
      SenderAccountWallet: [await wallet(senderAccount), 'token'],
      PoolWallet: [await wallet(token.pool), 'token'],
    })
    if (token.lockbox) {
      book
        .set('LockBox', token.lockbox, 'token')
        .set('LockBoxWallet', await wallet(token.lockbox.address), 'token')
    }
    return { book, senderAccount }
  }

  async function deposit(token: TokenWithPool, senderAccount: Address) {
    const senderWallet = blockchain.openContract(
      JettonWallet.fromAddress(await token.minter.getWalletAddress(sender.address)),
    )
    const result = await senderWallet.sendAskToTransfer(sender.getSender(), toNano('0.2'), {
      jettonAmount: TOKEN_AMOUNT,
      transferRecipient: senderAccount,
      sendExcessesTo: sender.address,
      customPayload: null,
      forwardTonAmount: 0n,
      forwardPayload: beginCell().storeBit(false).endCell().beginParse(),
    })
    expect(result.transactions).not.toHaveTransaction({ success: false })
    return result
  }

  async function ccipSend(token: TokenWithPool, data: bigint[], amount = TOKEN_AMOUNT) {
    const msg = rt.Router_CCIPSend.create({
      queryId: 1n,
      destChainSelector: DEST_CHAIN_SELECTOR,
      receiver: EVM_ADDRESS,
      data,
      tokenAmounts: [rt.TokenAmount.create({ amount, token: token.minter.address })],
      feeToken: FeeTokens.native,
      extraArgs: rt.GenericExtraArgsV2.fromSlice(createExtraArgs().beginParse()),
    })
    const fee = await getValidatedFee(blockchain, router.address, msg)
    return router.sendRouterCCIPSend(sender.getSender(), fee + Costs.ccipSendWithTokens, msg)
  }

  function expectACK(result: SendMessageResult) {
    expect(result.transactions).toHaveTransaction({
      from: router.address,
      to: sender.address,
      op: rt.Router_CCIPSendACK.PREFIX,
    })
  }

  function expectNACK(result: SendMessageResult) {
    expect(result.transactions).toHaveTransaction({
      from: router.address,
      to: sender.address,
      op: rt.Router_CCIPSendNACK.PREFIX,
    })
    expect(result.transactions).not.toHaveTransaction({ op: rt.Router_CCIPSendACK.PREFIX })
  }

  function setOutboundCapacity(token: TokenWithPool, capacity: bigint) {
    const limit = (cap: bigint) =>
      tp.RateLimiter_Config.create({ isEnabled: true, capacity: cap, rate: cap })
    return blockchain
      .openContract(tp.TokenPool.fromAddress(token.pool))
      .sendTokenPoolSetRateLimitConfig(deployer.getSender(), toNano('0.2'), {
        updates: [
          tp.TokenPool_RateLimitConfigArgs.create({
            remoteChainSelector: DEST_CHAIN_SELECTOR,
            fastFinality: false,
            outboundRateLimiterConfig: limit(capacity),
            inboundRateLimiterConfig: limit(toNano('1000000')),
          }),
        ],
      })
  }

  function nameExecutor(result: SendMessageResult, book: AddressBook) {
    for (const tx of result.transactions) {
      const inMsg = tx.inMessage
      if (
        inMsg?.info.type === 'internal' &&
        inMsg.info.src instanceof Address &&
        inMsg.info.src.equals(onRamp.address) &&
        inMsg.body.beginParse().preloadUint(32) === deployable.opcodes.in.initializeAndSend
      ) {
        book.set('SendExecutor', inMsg.info.dest, 'ccip')
        return
      }
    }
    throw new Error('CCIPSendExecutor not found')
  }

  describe.each(POOL_KINDS)('%s pool', (kind) => {
    let token: TokenWithPool
    let book: AddressBook
    let senderAccount: Address

    beforeAll(async () => {
      token = await deployRegisteredToken(kind)
      ;({ book, senderAccount } = await addressBook(token))
    })

    // The registry query and the pool value are budgeted by their own contracts.
    const ccipSendBudget =
      Costs.ccipSendWithTokens -
      RegistryCosts.getTokenInfo -
      Costs.poolLockOrBurnAdmission -
      Costs.tokenPoolFinalization

    const sendRetains: BalanceRule[] = onRampRetains.tokenSend.successful(kind)
    const poolRejectedRetains = onRampRetains.tokenSend.poolRejected
    const withdrawFailedRetains = onRampRetains.tokenSend.withdrawFailed(kind)
    const onRampRejectedRetains = onRampRetains.tokenSend.onRampRejected(kind)
    const sendFlow = (data: bigint[]) => ({
      run: () => ccipSend(token, data),
      book,
      discover: nameExecutor,
      retains: sendRetains,
      budget: ccipSendBudget,
    })

    it('should measure Sender account deployment', async () => {
      const { result } = await report.measure(`${kind}: Get Sender Account`, {
        run: () =>
          router.sendRouterGetSenderAccount(sender.getSender(), Costs.getSenderAccount, {
            token: token.minter.address,
          }),
        book,
        retains: onRampRetains.getAccount,
        budget: Costs.getSenderAccount - Costs.depositAccountReserve,
      })
      expect(result.transactions).toHaveTransaction({
        from: router.address,
        to: senderAccount,
        deploy: true,
        success: true,
      })
    })

    it('should measure Sender account deployment with the largest context', async () => {
      const user = await blockchain.treasury(`${kind}-context-sender`)
      const { book, senderAccount } = await addressBook(token, user)
      const context = createMaxContext()
      const value = getSenderAccountCost(context)
      const { result } = await report.measure(`${kind}: Get Sender Account + Max Context`, {
        run: () =>
          router.sendRouterGetSenderAccount(user.getSender(), value, {
            token: token.minter.address,
            context,
          }),
        book,
        retains: onRampRetains.getAccount,
        budget: value - Costs.depositAccountReserve,
      })
      expect(result.transactions).toHaveTransaction({
        from: router.address,
        to: user.address,
        op: rt.Router_UseSenderAccount.PREFIX,
      })
      expect(result.transactions).toHaveTransaction({
        from: router.address,
        to: senderAccount,
        deploy: true,
        success: true,
      })
    })

    it('should measure token deposit into the Sender account', async () => {
      await report.measure(`${kind}: Token Deposit`, {
        run: () => deposit(token, senderAccount),
        book,
        retains: onRampRetains.deposit,
      })
    })

    it('should measure token transfer without data', async () => {
      const { result } = await report.measure(`${kind}: CCIPSend Token Transfer`, sendFlow([]))
      expectACK(result)
    })

    it(`should measure token transfer with ${HARD_MAX_DATA_BYTES} bytes of data`, async () => {
      await deposit(token, senderAccount)
      const { result } = await report.measure(
        `${kind}: CCIPSend Token Transfer + Max Payload`,
        sendFlow(createPayloadBytes(HARD_MAX_DATA_BYTES)),
      )
      expectACK(result)
    })

    it('should measure how the token transfer cost scales with data size', async () => {
      for (const size of SEND_DATA_SIZE_SWEEP) {
        await deposit(token, senderAccount)
        const { result } = await report.measure(
          `sweep: ${kind}: CCIPSend Token Transfer + ${size} bytes`,
          sendFlow(createPayloadBytes(size)),
        )
        expectACK(result)
      }
    })

    // The rate limit makes the pool throw, so the relay bounces back to the Router. The pool
    // abort happens before the withdraw, so the OnRamp account is never reached in this flow.
    it(`should measure a token transfer with ${HARD_MAX_DATA_BYTES} bytes of data rejected by the pool`, async () => {
      await deposit(token, senderAccount)
      await setOutboundCapacity(token, 1n)
      const { result } = await report.measure(
        `${kind}: CCIPSend Token Transfer + Max Payload rejected by pool`,
        {
          ...sendFlow(createPayloadBytes(HARD_MAX_DATA_BYTES)),
          retains: poolRejectedRetains,
          aborts: [`Router->${kind}Pool`],
        },
      )
      await setOutboundCapacity(token, toNano('1000000'))
      expect(result.transactions).toHaveTransaction({
        from: router.address,
        op: rt.Router_LockOrBurnFailed.PREFIX,
        success: true,
      })
      expectNACK(result)
    })

    // The account holds fewer jettons than the transfer, so the withdraw bounces after admission.
    it(`should measure a token transfer with ${HARD_MAX_DATA_BYTES} bytes of data whose withdraw fails`, async () => {
      const { result } = await report.measure(
        `${kind}: CCIPSend Token Transfer + Max Payload withdraw failed`,
        {
          ...sendFlow(createPayloadBytes(HARD_MAX_DATA_BYTES)),
          run: () => ccipSend(token, createPayloadBytes(HARD_MAX_DATA_BYTES), TOKEN_AMOUNT * 1000n),
          retains: withdrawFailedRetains,
          aborts: ['SenderAccount->SenderAccountWallet'],
        },
      )
      expect(result.transactions).toHaveTransaction({
        to: router.address,
        op: rt.DepositAccount_WithdrawFailed.PREFIX,
        success: true,
      })
      expectNACK(result)
    })

    // The OnRamp rejects the pool's prepared dest data after pool admission. The executor is
    // settled by the OnRamp directly and the refund-only TP notification is relayed through the
    // Router; this exercises OnRamp.settleWithdrawFailure's reserve/send ordering.
    it('should measure a token transfer rejected by OnRamp validation', async () => {
      const badToken = await deployRegisteredToken(kind, FromBuffer(Buffer.alloc(20, 0xab)))
      const { book: badBook, senderAccount: badSenderAccount } = await addressBook(badToken)
      await deposit(badToken, badSenderAccount)

      const { result } = await report.measure(
        `${kind}: CCIPSend Token Transfer rejected by OnRamp validation`,
        {
          run: () => ccipSend(badToken, createPayloadBytes(HARD_MAX_DATA_BYTES)),
          book: badBook,
          discover: nameExecutor,
          retains: onRampRejectedRetains,
          aborts: [],
        },
      )
      expect(result.transactions).toHaveTransaction({
        to: onRamp.address,
        op: or.OnRamp_ExecutorRequestsWithdraw.PREFIX,
        success: true,
      })
      expect(result.transactions).toHaveTransaction({
        from: onRamp.address,
        to: router.address,
        op: rt.Router_LockOrBurnWithdrawFailedForwardTP.PREFIX,
      })
      expectNACK(result)
    })
  })
})
