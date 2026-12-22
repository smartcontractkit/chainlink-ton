import '@ton/test-utils'
import { Blockchain, SandboxContract, TreasuryContract } from '@ton/sandbox'
import { Address, beginCell, Cell, toNano } from '@ton/core'

import * as coverage from '../../coverage/coverage'
import { contractCode } from '../../../testing/helpers/common/codeLoader'
import * as rt from '@chainlink/ton-ccip-contracts/bindings/Router'
import * as deposit from '@chainlink/ton-ccip-contracts/bindings/account/DepositAccount'
import * as dep from '../../../testing/helpers/lib/Deployable'
import EVM_ADDRESS from '../../utils/evmAddress'
import { ChainSelectors } from '../../utils/Selectors'
import { setup, contractsCoverageConfig } from './Router.Setup'
import { Namespaces } from '@chainlink/ton-contracts/bindings/lib/Deployable'
import { deployable } from '@chainlink/ton-contracts'

const relayValue = toNano('1')

// Router_Error.DepositAccountWalletUnavailable is only reported as an exit code, never thrown, so
// the generated Errors map omits it.
const DEPOSIT_ACCOUNT_WALLET_UNAVAILABLE =
  rt.Router.Errors['Router_Error.SenderIsNotSenderAccount'] + 1

describe('Router.relayReleaseOrMint', () => {
  let blockchain: Blockchain
  let deployer: SandboxContract<TreasuryContract>
  let receiver: SandboxContract<TreasuryContract>
  let attacker: SandboxContract<TreasuryContract>
  let tokenPool: SandboxContract<TreasuryContract>
  let executor: SandboxContract<TreasuryContract>
  let router: SandboxContract<rt.Router>
  let feeQuoter: SandboxContract<TreasuryContract>
  let onRamp: SandboxContract<TreasuryContract>
  let offRamp: SandboxContract<TreasuryContract>
  let deployableCode: Cell
  let token: Address
  let otherToken: Address
  let tokenMaster: SandboxContract<TreasuryContract>
  let otherTokenMaster: SandboxContract<TreasuryContract>

  const sourceChainSelector = ChainSelectors.testselectors.CHAINSEL_EVM_TEST_90000001

  beforeAll(async () => {
    blockchain = await Blockchain.create()
    feeQuoter = await blockchain.treasury('feeQuoter')
    onRamp = await blockchain.treasury('onRamp')
    offRamp = await blockchain.treasury('offRamp')
    deployableCode = await contractCode.ccip.local('Deployable')
  })

  beforeEach(async () => {
    ;({ deployer, receiver, router } = await setup(blockchain, { feeQuoter, onRamp, offRamp }))
    attacker = await blockchain.treasury('attacker')
    tokenPool = await blockchain.treasury('tokenPool')
    executor = await blockchain.treasury('receiveExecutor')
    tokenMaster = await blockchain.treasury('jettonMaster')
    otherTokenMaster = await blockchain.treasury('otherJettonMaster')
    token = tokenMaster.address
    otherToken = otherTokenMaster.address
  })

  // Router.receiverAccount: Deployable namespace DepositAccount, owner = Router,
  // id = (receiver, token).
  const receiverAccountFor = (user: Address = receiver.address, jetton: Address = token) =>
    deployable.deriveAddress(
      router.address,
      Namespaces.ReceiverAccount,
      beginCell().storeAddress(user).storeAddress(jetton),
      deployableCode,
    )

  const relayOf = (queryId: bigint, jetton: Address = token) =>
    rt.Router_RelayReleaseOrMint.create({
      queryId,
      sourceChainSelector,
      tokenPool: tokenPool.address,
      request: rt.TokenPool_ReleaseOrMintInV1.create({
        transfer: rt.TokenPool_Transfer.create({
          details: rt.TokenPool_TransferDetails.create({
            originalSender: EVM_ADDRESS,
            remoteChainSelector: sourceChainSelector,
            receiver: receiver.address,
            amount: 1000n,
            localToken: jetton,
          }),
        }),
        sourcePoolAddress: EVM_ADDRESS,
        sourcePoolData: null,
        offchainTokenData: null,
      }),
      requestedFinalityConfig: 0n,
      replyTo: executor.address,
      sendExcessesTo: offRamp.address,
    })

  const relay = (relayMsg: rt.Router_RelayReleaseOrMint, via = offRamp) =>
    router.sendRouterRelayReleaseOrMint(via.getSender(), relayValue, relayMsg)

  // Answers the fresh account's TEP-89 wallet query on behalf of the token.
  const answerWalletQuery = (
    account: Address,
    master: SandboxContract<TreasuryContract> = tokenMaster,
  ) =>
    blockchain
      .openContract(deposit.DepositAccount.fromAddress(account))
      .sendResponseWalletAddress(master.getSender(), toNano('0.05'), {
        queryId: 0n,
        jettonWalletAddress: generateWalletAddress(account),
        ownerAddress: null,
      })

  const generateWalletAddress = (account: Address) =>
    new Address(0, beginCell().storeAddress(account).endCell().hash())

  const relayToFreshAccount = async (relayMsg: rt.Router_RelayReleaseOrMint) => {
    const jetton = relayMsg.request.transfer.details.localToken
    await relay(relayMsg)
    return answerWalletQuery(
      receiverAccountFor(receiver.address, jetton),
      jetton.equals(token) ? tokenMaster : otherTokenMaster,
    )
  }

  const expectRelayedToPool = (
    result: Awaited<ReturnType<typeof relay>>,
    queryID: bigint,
    account: Address,
  ) =>
    expect(result.transactions).toHaveTransaction({
      from: router.address,
      to: tokenPool.address,
      op: rt.TokenPool_ReleaseOrMint.PREFIX,
      body(body) {
        if (!body) return false
        const msg = rt.TokenPool_ReleaseOrMint.fromSlice(body.beginParse())
        return (
          msg.queryId === queryID &&
          msg.delivery?.recipient.equals(account) === true &&
          msg.replyTo?.equals(executor.address) === true &&
          msg.sendExcessesTo?.equals(offRamp.address) === true
        )
      },
    })

  describe('receiver deposit account deployment', () => {
    it('exposes the derived account address via the receiverAccountAddress getter', async () => {
      const getterAddress = await router.getReceiverAccountAddress(receiver.address, token)
      expect(getterAddress.equals(receiverAccountFor())).toBe(true)
    })

    it('gives the same receiver a different deposit account per token', async () => {
      const forToken = await router.getReceiverAccountAddress(receiver.address, token)
      const forOtherToken = await router.getReceiverAccountAddress(receiver.address, otherToken)
      expect(forToken.equals(forOtherToken)).toBe(false)
    })

    it('deploys the receiver account, learns its wallet, then relays ReleaseOrMint delivering to it', async () => {
      const account = receiverAccountFor()
      const relayMsg = relayOf(1n)
      const deployment = await relay(relayMsg)

      expect(deployment.transactions).toHaveTransaction({
        from: router.address,
        to: account,
        op: dep.opcodes.in.initialize,
        deploy: true,
        success: true,
      })
      expect(deployment.transactions).toHaveTransaction({
        from: router.address,
        to: account,
        op: deposit.DepositAccount_Init.PREFIX,
        success: true,
      })
      expect(deployment.transactions).toHaveTransaction({
        from: account,
        to: token,
        op: deposit.RequestWalletAddress.PREFIX,
      })
      expect(deployment.transactions).not.toHaveTransaction({
        to: tokenPool.address,
        op: rt.TokenPool_ReleaseOrMint.PREFIX,
      })

      const result = await answerWalletQuery(account)
      // The account echoes the relay back so the Router can resume it.
      expect(result.transactions).toHaveTransaction({
        from: account,
        to: router.address,
        op: deposit.DepositAccount_Initialized.PREFIX,
        success: true,
        body(body) {
          if (!body) return false
          const reply = deposit.DepositAccount_Initialized.fromSlice(body.beginParse())
          return reply.context?.equals(rt.Router_RelayReleaseOrMint.toCell(relayMsg)) === true
        },
      })
      expectRelayedToPool(result, 1n, account)
    })

    it('initializes the account with the Router as owner, the receiver as user and sole beneficiary', async () => {
      await relayToFreshAccount(relayOf(2n))

      const account = blockchain.openContract(
        deposit.DepositAccount.fromAddress(receiverAccountFor()),
      )
      expect((await account.getOwner()).equals(router.address)).toBe(true)
      expect((await account.getUser()).equals(receiver.address)).toBe(true)
      expect((await account.getToken()).equals(token)).toBe(true)
      const beneficiaries = [...(await account.getBeneficiaries()).keys()]
      expect(beneficiaries).toHaveLength(1)
      expect(beneficiaries[0].equals(receiver.address)).toBe(true)
    })

    it('reuses an already deployed account, which returns the rejected Initialize value with the init reply', async () => {
      await relayToFreshAccount(relayOf(3n))
      const accountBalance = (await blockchain.getContract(receiverAccountFor())).balance
      const result = await relay(relayOf(4n))

      expect(result.transactions).toHaveTransaction({
        from: router.address,
        to: receiverAccountFor(),
        op: dep.opcodes.in.initialize,
        success: false,
      })
      expect(result.transactions).not.toHaveTransaction({
        from: receiverAccountFor(),
        to: router.address,
        inMessageBounced: true,
      })
      expect((await blockchain.getContract(receiverAccountFor())).balance).toBeLessThanOrEqual(
        accountBalance,
      )
      expect(result.transactions).not.toHaveTransaction({
        from: router.address,
        to: offRamp.address,
        op: rt.Router_TokenPoolReleaseOrMintFailed.PREFIX,
      })
      expectRelayedToPool(result, 4n, receiverAccountFor())
    })

    it('deploys a separate account for each token of the same receiver', async () => {
      await relayToFreshAccount(relayOf(5n))
      const otherAccount = receiverAccountFor(receiver.address, otherToken)
      const deployment = await relay(relayOf(6n, otherToken))

      expect(deployment.transactions).toHaveTransaction({
        from: router.address,
        to: otherAccount,
        op: dep.opcodes.in.initialize,
        deploy: true,
        success: true,
      })
      const result = await answerWalletQuery(otherAccount, otherTokenMaster)
      expectRelayedToPool(result, 6n, otherAccount)

      const account = blockchain.openContract(deposit.DepositAccount.fromAddress(otherAccount))
      expect((await account.getToken()).equals(otherToken)).toBe(true)
    })
  })

  describe('resuming the relay', () => {
    it('rejects a spoofed DepositAccount_Initialized carrying a relay', async () => {
      const result = await router.sendDepositAccountInitialized(
        attacker.getSender(),
        toNano('0.5'),
        {
          context: rt.Router_RelayReleaseOrMint.toCell(relayOf(10n)),
        },
      )
      expect(result.transactions).toHaveTransaction({
        from: attacker.address,
        to: router.address,
        success: false,
        exitCode: rt.Router.Errors['Router_Error.SenderIsNotDepositAccount'],
      })
      expect(result.transactions).not.toHaveTransaction({
        to: tokenPool.address,
        op: rt.TokenPool_ReleaseOrMint.PREFIX,
      })
    })

    it("rejects a reply from the receiver's account of a different token than the relayed one", async () => {
      await relayToFreshAccount(relayOf(11n))

      // The genuine (receiver, token) account replies with a relay for (receiver, otherToken).
      const result = await router.sendDepositAccountInitialized(
        blockchain.sender(receiverAccountFor()),
        toNano('0.5'),
        { context: rt.Router_RelayReleaseOrMint.toCell(relayOf(12n, otherToken)) },
      )
      expect(result.transactions).toHaveTransaction({
        to: router.address,
        success: false,
        exitCode: rt.Router.Errors['Router_Error.SenderIsNotDepositAccount'],
      })
      expect(result.transactions).not.toHaveTransaction({
        to: tokenPool.address,
        op: rt.TokenPool_ReleaseOrMint.PREFIX,
      })
    })

    it('fails the relay back to the OffRamp when the receiver account bounces the init', async () => {
      // The first relay leaves an init waiting for the wallet, so the second init bounces.
      await relay(relayOf(13n))
      const result = await relay(relayOf(14n))
      expect(result.transactions).toHaveTransaction({
        from: router.address,
        to: offRamp.address,
        op: rt.Router_TokenPoolReleaseOrMintFailed.PREFIX,
        body(body) {
          if (!body) return false
          const failed = rt.Router_TokenPoolReleaseOrMintFailed.fromSlice(body.beginParse())
          return (
            failed.queryId === 14n &&
            failed.tokenPool.equals(tokenPool.address) &&
            failed.replyTo.equals(executor.address) &&
            failed.errorCode ===
              BigInt(deposit.DepositAccount.Errors['DepositAccount_Error.InitPending'])
          )
        },
      })
      expect(result.transactions).not.toHaveTransaction({
        to: tokenPool.address,
        op: rt.TokenPool_ReleaseOrMint.PREFIX,
      })
    })

    it('fails the relay back to the OffRamp when the source chain is cursed while the account initializes', async () => {
      await relay(relayOf(16n))
      await router.sendRouterRMNRemoteCurse(deployer.getSender(), toNano('1'), {
        queryId: 0n,
        subjects: [sourceChainSelector],
      })

      const result = await answerWalletQuery(receiverAccountFor())
      expect(result.transactions).toHaveTransaction({
        from: router.address,
        to: offRamp.address,
        op: rt.Router_TokenPoolReleaseOrMintFailed.PREFIX,
        body(body) {
          if (!body) return false
          const failed = rt.Router_TokenPoolReleaseOrMintFailed.fromSlice(body.beginParse())
          return (
            failed.queryId === 16n &&
            failed.errorCode === BigInt(rt.Router.Errors['Router_Error.SubjectCursed'])
          )
        },
      })
      expect(result.transactions).not.toHaveTransaction({
        to: tokenPool.address,
        op: rt.TokenPool_ReleaseOrMint.PREFIX,
      })
    })

    it('fails the relay back to the OffRamp when the receiver account reports WalletUnavailable', async () => {
      const result = await router.sendDepositAccountWalletUnavailable(
        blockchain.sender(receiverAccountFor()),
        toNano('0.5'),
        { queryId: 15n, context: rt.Router_RelayReleaseOrMint.toCell(relayOf(15n)) },
      )
      expect(result.transactions).toHaveTransaction({
        from: router.address,
        to: offRamp.address,
        op: rt.Router_TokenPoolReleaseOrMintFailed.PREFIX,
        body(body) {
          if (!body) return false
          const failed = rt.Router_TokenPoolReleaseOrMintFailed.fromSlice(body.beginParse())
          return (
            failed.queryId === 15n &&
            failed.errorCode === BigInt(DEPOSIT_ACCOUNT_WALLET_UNAVAILABLE)
          )
        },
      })
      expect(result.transactions).not.toHaveTransaction({
        to: tokenPool.address,
        op: rt.TokenPool_ReleaseOrMint.PREFIX,
      })
    })

    it('rejects a WalletUnavailable for a relay that does not come from the receiver account', async () => {
      const result = await router.sendDepositAccountWalletUnavailable(
        attacker.getSender(),
        toNano('0.5'),
        { context: rt.Router_RelayReleaseOrMint.toCell(relayOf(14n)) },
      )
      expect(result.transactions).toHaveTransaction({
        from: attacker.address,
        to: router.address,
        success: false,
        exitCode: rt.Router.Errors['Router_Error.SenderIsNotDepositAccount'],
      })
      expect(result.transactions).not.toHaveTransaction({
        to: offRamp.address,
        op: rt.Router_TokenPoolReleaseOrMintFailed.PREFIX,
      })
    })
  })

  describe('token transfer delivery', () => {
    const delivered = (selector: bigint = sourceChainSelector) =>
      rt.TokenPool_DeliveredTransfer.create({
        remoteChainSelector: selector,
        localToken: token,
        receiver: receiver.address,
        amount: 1000n,
      })

    it('relays the OffRamp delivery confirmation to the pool', async () => {
      const result = await router.sendRouterTokenTransferDelivered(
        offRamp.getSender(),
        toNano('0.1'),
        {
          queryId: 20n,
          tokenPool: tokenPool.address,
          replyTo: receiver.address,
          transfer: delivered(),
        },
      )
      expect(result.transactions).toHaveTransaction({
        from: router.address,
        to: tokenPool.address,
        op: rt.TokenPool_ReleaseOrMintDelivered.PREFIX,
        body(body) {
          if (body?.beginParse().preloadUint(32) !== rt.TokenPool_ReleaseOrMintDelivered.PREFIX)
            return false
          const msg = rt.TokenPool_ReleaseOrMintDelivered.fromSlice(body.beginParse())
          return (
            msg.queryId === 20n &&
            msg.replyTo.equals(receiver.address) &&
            msg.transfer.amount === 1000n &&
            msg.transfer.localToken.equals(token) &&
            msg.transfer.receiver.equals(receiver.address) &&
            msg.transfer.remoteChainSelector === sourceChainSelector
          )
        },
      })
    })

    it('rejects a delivery confirmation that does not come from the OffRamp', async () => {
      const result = await router.sendRouterTokenTransferDelivered(
        attacker.getSender(),
        toNano('0.1'),
        {
          queryId: 21n,
          tokenPool: tokenPool.address,
          replyTo: receiver.address,
          transfer: delivered(),
        },
      )
      expect(result.transactions).toHaveTransaction({
        from: attacker.address,
        to: router.address,
        success: false,
        exitCode: rt.Router.Errors['Router_Error.SenderIsNotOffRamp'],
      })
      expect(result.transactions).not.toHaveTransaction({ to: tokenPool.address })
    })

    it('rejects a delivery confirmation for a source chain without an OffRamp', async () => {
      const result = await router.sendRouterTokenTransferDelivered(
        offRamp.getSender(),
        toNano('0.1'),
        {
          queryId: 22n,
          tokenPool: tokenPool.address,
          replyTo: receiver.address,
          transfer: delivered(sourceChainSelector + 1n),
        },
      )
      expect(result.transactions).toHaveTransaction({
        from: offRamp.address,
        to: router.address,
        success: false,
        exitCode: rt.Router.Errors['Router_Error.SourceChainNotEnabled'],
      })
    })
  })

  afterAll(async () => {
    if (process.env['COVERAGE'] === 'true') {
      await coverage.generateCoverageArtifacts(
        blockchain,
        'router_relayReleaseOrMint',
        await contractsCoverageConfig(),
      )
    }
  })
})
