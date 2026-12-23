import '@ton/test-utils'
import { toNano, Cell, Address, beginCell } from '@ton/core'
import {
  Blockchain,
  BlockchainTransaction,
  SandboxContract,
  TreasuryContract,
  internal,
} from '@ton/sandbox'

import { LogTypes } from '../../../testing/helpers/ccip/Logs'
import { assertLog } from '../../Logs'
import { FeeTokens } from '@chainlink/ton-ccip-contracts'
import { Costs, createEmptyCursePolicy } from '../../../testing/helpers/ccip/Router'

import * as fq from '@chainlink/ton-ccip-contracts/bindings/FeeQuoter'
import * as or from '@chainlink/ton-ccip-contracts/bindings/OnRamp'
import * as rt from '@chainlink/ton-ccip-contracts/bindings/Router'
import * as dep from '@chainlink/ton-ccip-contracts/bindings/account/DepositAccount'
import * as exe from '@chainlink/ton-ccip-contracts/bindings/CCIPSendExecutor'
import * as deployable from '../../../testing/helpers/lib/Deployable'
import * as tr from '@chainlink/ton-ccip-contracts/bindings/TokenAdminRegistryEntry'
import * as tar from '@chainlink/ton-ccip-contracts/bindings/TokenAdminRegistry'
import * as lrp from '@chainlink/ton-ccip-contracts/bindings/pool/LockReleaseLockboxTokenPool'
import * as tp from '@chainlink/ton-ccip-contracts/bindings/pool/TokenPool'
import { JettonMinter } from '../../../testing/helpers/jetton/JettonMinter'
import * as jw from '../../../testing/helpers/jetton/JettonWallet'
import { JettonLockBox } from '@chainlink/ton-ccip-contracts/bindings/pool/JettonLockBox'
import { WGRAM_MINT_OPCODE } from '../../../testing/helpers/wgram'

import { setup } from '../router/Router.Setup'
import { getValidatedFee } from '../../../testing/helpers/ccip/ccipSend/fee'
import {
  buildJettonLockBox,
  grantLockBoxOperatorRole,
  initJettonLockBox,
  OPERATOR_ROLE_VALUE,
} from '../helpers/lockbox'
import { ContractClient as AccessControlClient } from '../../../testing/helpers/lib/access/AccessControl'
import EVM_ADDRESS from '../../utils/evmAddress'
import { ChainSelectors } from '../../utils/Selectors'
import { contractCode } from '../../../testing/helpers/common/codeLoader'
import { FromBuffer } from '../../../testing/helpers/ccip/CrossChainAddressCodec'

// Destination-chain token address the pool returns from lockOrBurn. In production this
// is configured on the pool via TokenPool_ApplyChainUpdates.
const DEST_TOKEN_ADDRESS = Buffer.from(
  '000000000000000000000000abababababababababababababababababababab',
  'hex',
)

const JETTON_CONTENT = beginCell().storeStringTail('wgram.e2e').endCell()

// Amount of wGRAM the user transfers (also the CCIP tokenAmount). Deliberately different from
// FORWARD_TON_AMOUNT so the test can prove metadata.value is the attached native TON, not the
// transferred token amount (fees are paid in native TON, not in the transferred token).
const TOKEN_AMOUNT = toNano('5')

// Native TON attached to the transfer notification, used to pay fees + execution costs.
const FORWARD_TON_AMOUNT = toNano('10')

// `RateLimiter_Error.TokenRateLimitReached`: facility id 297 × 100 + 2.
const RATE_LIMIT_REACHED = 29702n

type SendIterator = Awaited<ReturnType<Blockchain['sendMessageIter']>>

const DestChainSelector = ChainSelectors.testselectors.CHAINSEL_EVM_TEST_90000001
describe('CCIPSend with token transfer (e2e)', () => {
  let blockchain: Blockchain

  let minterCode: Cell
  let walletCode: Cell
  let lockReleaseTokenPoolCode: Cell
  let deployableCode: Cell

  let deployer: SandboxContract<TreasuryContract>
  let sender: SandboxContract<TreasuryContract>

  let minter: SandboxContract<JettonMinter>
  let jettonLockBox: SandboxContract<JettonLockBox>
  let tokenAdminRegistry: SandboxContract<tar.TokenAdminRegistry>
  let tokenRegistry: SandboxContract<tr.TokenAdminRegistryEntry>
  let tokenPool: SandboxContract<lrp.LockReleaseLockboxTokenPool>

  let router: SandboxContract<rt.Router>
  let feeQuoter: SandboxContract<fq.FeeQuoter>
  let onRamp: SandboxContract<or.OnRamp>
  let sendExecutor: SandboxContract<exe.CCIPSendExecutor>

  beforeAll(async () => {
    minterCode = await contractCode.ccip.local('wgram.JettonMinter')
    walletCode = await contractCode.ccip.local('wgram.JettonWallet')
    lockReleaseTokenPoolCode = await contractCode.ccip.local('LockReleaseLockboxTokenPool')
    deployableCode = await contractCode.ccip.local('Deployable')
  })

  beforeEach(async () => {
    blockchain = await Blockchain.create()
    blockchain.verbosity = {
      print: true,
      blockchainLogs: false,
      vmLogs: 'none',
      debugLogs: true,
    }

    deployer = await blockchain.treasury('deployer')
    sender = await blockchain.treasury('sender')

    // 1. Deploy the wGRAM jetton minter.
    minter = blockchain.openContract(
      JettonMinter.createFromConfig(
        {
          admin: null,
          transferAdmin: null,
          walletCode,
          jettonContent: JETTON_CONTENT,
          totalSupply: 0n,
        },
        minterCode,
      ),
    )
    await minter.sendTopUpTons(deployer.getSender(), toNano('0.01'))

    // 2. Mint wGRAM to the user (deploys the user's wallet with a balance).
    await mintTokens(sender.address, TOKEN_AMOUNT)

    // 3. Deploy the standalone token-admin registry before the ramps, so both
    // ramps can derive the same deterministic entry address.
    tokenAdminRegistry = blockchain.openContract(
      tar.TokenAdminRegistry.fromStorage(
        {
          id: 0n,
          ownable: tar.Ownable2Step.create({ owner: deployer.address, pendingOwner: null }),
        },
        { overrideContractCode: await contractCode.ccip.local('TokenAdminRegistry') },
      ),
    )
    const registryDeploymentResult = await tokenAdminRegistry.sendDeploy(
      deployer.getSender(),
      toNano('0.1'),
    )
    expect(registryDeploymentResult.transactions).toHaveTransaction({
      from: deployer.address,
      to: tokenAdminRegistry.address,
      deploy: true,
      success: true,
    })

    // 4. Deploy Router/feeQuoter/onRamp/offRamp.
    ;({ router, feeQuoter, onRamp } = await setup(blockchain, {
      deployer,
      sender,
      tokenAdminRegistry: tokenAdminRegistry.address,
    }))

    // 5. Deploy the JettonLockBox and the LockReleaseLockboxTokenPool that performs
    // the lock/burn. The pool stores the lockbox address, so the lockbox must be
    // constructed first (its address does not depend on the pool), then deployed and
    // authorized before the pool is deployed.
    jettonLockBox = await buildJettonLockBox({
      blockchain,
      minterAddress: minter.address,
      initializer: deployer.address,
      id: 1n,
    })
    tokenPool = blockchain.openContract(
      lrp.LockReleaseLockboxTokenPool.fromStorage(
        {
          poolData: tp.TokenPool_Data.create({
            adminConfig: tp.TokenPool_AdminConfig.create({
              ownable: tp.Ownable2Step.create({
                owner: deployer.address,
                pendingOwner: null,
              }),
              dynamicConfig: tp.TokenPool_DynamicConfig.create({
                router: router.address,
                rateLimitAdmin: deployer.address,
                feeAdmin: deployer.address,
              }),
              // Tokens are withdrawn from the Router-owned SenderAccount. The pool's cache is
              // refreshed from the Router on every LockOrBurn, but seed it too so the pool is
              // usable before the first relay.
              allowedDepositNamespaces: new Set([]),
              jettonClient: tp.JettonClient.create({
                masterAddress: minter.address,
                jettonWalletCode: walletCode,
              }),
              advancedPoolHooks: null,
            }),
            localPolicy: tp.TokenPool_LocalPolicy.create({
              cursePolicy: createEmptyCursePolicy(deployer.address),
            }),
            tokenDecimals: 0n,
            remoteChainConfigs: new Map(),
            tokenTransferFeeConfigs: new Map(),
            accruedFees: 0n,
          }),
          lockbox: jettonLockBox.address,
        },
        { overrideContractCode: lockReleaseTokenPoolCode },
      ),
    )

    await initJettonLockBox({
      deployer,
      lockbox: jettonLockBox,
      minterAddress: minter.address,
      operator: tokenPool.address,
      resolveWalletAddress: (owner) => minter.getWalletAddress(owner),
    })
    await grantLockBoxOperatorRole({
      blockchain,
      deployer,
      lockbox: jettonLockBox,
      operator: tokenPool.address,
    })

    const deploymentResult = await tokenPool.sendDeploy(deployer.getSender(), toNano('0.05'))
    expect(deploymentResult.transactions).toHaveTransaction({
      from: deployer.address,
      to: tokenPool.address,
      success: true,
      deploy: true,
    })
    await tokenPool.sendTokenPoolInit(deployer.getSender(), toNano('0.1'), { queryId: 0n })
    expect(await tokenPool.getIsInitialized()).toBe(true)

    // Register chain config
    const chainUpdateResult = await tokenPool.sendTokenPoolApplyChainUpdates(
      deployer.getSender(),
      toNano('0.05'),
      {
        remoteChainSelectorsToRemove: [],
        chainsToAdd: [
          tp.TokenPool_ChainUpdate.create({
            remoteChainSelector: DestChainSelector,
            remotePoolAddresses: [EVM_ADDRESS],
            remoteTokenAddress: FromBuffer(DEST_TOKEN_ADDRESS),
            rateLimitConfigs: tp.TokenPool_RateLimitConfigPair.create({
              outbound: tp.RateLimiter_Config.create({
                isEnabled: true,
                capacity: TOKEN_AMOUNT * 10n,
                rate: TOKEN_AMOUNT * 10n,
              }),
              inbound: tp.RateLimiter_Config.create({
                isEnabled: true,
                capacity: TOKEN_AMOUNT * 10n,
                rate: TOKEN_AMOUNT * 10n,
              }),
            }),
          }),
        ],
      },
    )

    expect(chainUpdateResult.transactions).toHaveTransaction({
      from: deployer.address,
      to: tokenPool.address,
      success: true,
    })
  })

  async function registerToken() {
    const registrationResult = await tokenAdminRegistry.sendTokenAdminRegistryRegisterToken(
      deployer.getSender(),
      toNano('0.2'),
      {
        tokenAddress: minter.address,
        tokenInfo: tar.TokenRegistry_TokenInfo.create({
          tokenPool: tokenPool.address,
          version: 1n,
        }),
        administrator: deployer.address,
      },
    )
    const tokenRegistryAddress = ((): Address => {
      for (const tx of registrationResult.transactions) {
        const inMsg = tx.inMessage
        if (
          inMsg?.info.type === 'internal' &&
          inMsg.info.src instanceof Address &&
          inMsg.info.src.equals(tokenAdminRegistry.address) &&
          inMsg.body.beginParse().preloadUint(32) === deployable.opcodes.in.initializeAndSend
        ) {
          return inMsg.info.dest
        }
      }
      throw new Error('TokenAdminRegistryEntry address not found')
    })()

    tokenRegistry = blockchain.openContract(
      tr.TokenAdminRegistryEntry.fromAddress(tokenRegistryAddress),
    )
    expect(registrationResult.transactions).toHaveTransaction({
      from: tokenAdminRegistry.address,
      to: tokenRegistry.address,
      success: true,
      deploy: true,
    })
  }

  async function enablePoolFee(bps: bigint) {
    const result = await tokenPool.sendTokenPoolApplyTokenTransferFeeConfigUpdates(
      deployer.getSender(),
      toNano('0.2'),
      {
        queryId: 3n,
        updates: [
          tp.TokenPool_TokenTransferFeeConfigArgs.create({
            destChainSelector: DestChainSelector,
            tokenTransferFeeConfig: tp.TokenPool_TokenTransferFeeConfig.create({
              destGasOverhead: 1n,
              destBytesOverhead: 0n,
              finalityFeeUSDCents: 0n,
              fastFinalityFeeUSDCents: 0n,
              finalityTransferFeeBps: bps,
              fastFinalityTransferFeeBps: bps,
              isEnabled: true,
            }),
          }),
        ],
        disableChainSelectors: [],
      },
    )
    expect(result.transactions).toHaveTransaction({
      from: deployer.address,
      to: tokenPool.address,
      success: true,
    })
  }

  async function revokePoolOperator() {
    const accessControl = blockchain.openContract(
      AccessControlClient.createFromAddress(jettonLockBox.address),
    )
    const result = await accessControl.sendRevokeRole(deployer.getSender(), toNano('0.1'), {
      queryId: 0n,
      role: OPERATOR_ROLE_VALUE,
      account: tokenPool.address,
    })
    expect(result.transactions).toHaveTransaction({
      from: deployer.address,
      to: jettonLockBox.address,
      success: true,
    })
  }

  async function sendTokenTransfer(deposit = true) {
    // Register a per-token TokenTransferFeeConfig whose destGasOverhead differs from the lane
    // default: the executor must forward the FeeQuoter's per-token value into destExecData,
    // and asserting the default would not catch a regression to the old hardcoded default
    // (the two coincide), so the override has to be distinct.
    const { defaultTokenDestGasOverhead } = (await feeQuoter.getDestChainConfig(DestChainSelector))
      .config
    const destGasOverheadOverride = defaultTokenDestGasOverhead + 33_456n
    const configResult = await feeQuoter.sendFeeQuoterUpdateTokenTransferFeeConfigs(
      deployer.getSender(),
      toNano('1'),
      {
        updates: new Map([
          [
            DestChainSelector,
            fq.UpdateTokenTransferFeeConfig.create({
              add: new Map([
                [
                  minter.address,
                  fq.TokenTransferFeeConfig.create({
                    isEnabled: true,
                    // Zero premium components: only the destGasOverhead override matters here.
                    minFeeUsdCents: 0n,
                    maxFeeUsdCents: 0n,
                    deciBps: 0n,
                    destGasOverhead: destGasOverheadOverride,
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
    expect(configResult.transactions).toHaveTransaction({
      to: feeQuoter.address,
      success: true,
    })

    const senderWallet = blockchain.openContract(
      jw.JettonWallet.createFromAddress(await minter.getWalletAddress(sender.address)),
    )
    const onRampAcccount = await (async () => {
      const addr = await router.getSenderAccountAddress(sender.address, minter.address)
      return dep.DepositAccount.fromAddress(addr)
    })()
    console.log('onRampAcccount.address', onRampAcccount.address)
    const senderAccountWallet = blockchain.openContract(
      jw.JettonWallet.createFromAddress(await minter.getWalletAddress(onRampAcccount.address)),
    )

    // Deploy Sender account
    {
      const result = await router.sendRouterGetSenderAccount(sender.getSender(), toNano('0.5'), {
        token: minter.address,
      })
      expect(result.transactions).toHaveTransaction({
        from: router.address,
        to: onRampAcccount.address,
        success: true,
        deploy: true,
      })
      expect(result.transactions).toHaveTransaction({
        from: router.address,
        to: sender.address,
        op: rt.Router_UseSenderAccount.PREFIX,
        body(x) {
          const use = rt.Router_UseSenderAccount.fromSlice(x!.beginParse())
          return use.account.equals(onRampAcccount.address)
        },
      })
    }

    // User transfers wGRAM to the router-owned wallet, carrying the CCIPSend payload.
    if (deposit) {
      const result = await senderWallet.sendTransfer(sender.getSender(), {
        value: toNano('2'),
        message: {
          queryId: 1,
          jettonAmount: TOKEN_AMOUNT,
          destination: onRampAcccount.address,
          responseDestination: sender.address,
          customPayload: null,
          forwardTonAmount: 0n,
          forwardPayload: null,
        },
      })

      expect(result.transactions).toHaveTransaction({
        from: sender.address,
        to: senderWallet.address,
        op: jw.opcodes.in.TRANSFER,
        success: true,
      })
      // user wallet -> router wallet (deploys it)
      expect(result.transactions).toHaveTransaction({
        from: senderWallet.address,
        to: senderAccountWallet.address,
        op: jw.opcodes.in.INTERNAL_TRANSFER,
        deploy: true,
        success: true,
      })
    }

    const ccipSend = rt.Router_CCIPSend.create({
      queryId: 1n,
      destChainSelector: DestChainSelector,
      receiver: EVM_ADDRESS,
      data: [],
      tokenAmounts: [rt.TokenAmount.create({ amount: TOKEN_AMOUNT, token: minter.address })],
      feeToken: FeeTokens.native,
      extraArgs: rt.GenericExtraArgsV2.create({
        gasLimit: 100n,
        allowOutOfOrderExecution: true,
      }),
    })
    const fee = await getValidatedFee(blockchain, router.address, ccipSend)
    const result = await router.sendRouterCCIPSend(
      sender.getSender(),
      fee + Costs.ccipSendWithTokens,
      ccipSend,
    )

    // Discover the deployed CCIPSendExecutor (first message emitted by the OnRamp).
    const executorAddress = ((): Address => {
      for (const tx of result.transactions) {
        const inMsg = tx.inMessage
        if (
          inMsg?.info.type === 'internal' &&
          inMsg.info.src instanceof Address &&
          inMsg.info.src.equals(onRamp.address) &&
          inMsg.info.dest instanceof Address
        ) {
          return inMsg.info.dest
        }
      }
      throw new Error('Executor address not found')
    })()

    sendExecutor = blockchain.openContract(exe.CCIPSendExecutor.fromAddress(executorAddress))
    return { result, executorAddress, senderWallet, destGasOverheadOverride }
  }

  it('does not consume the outbound rate limit when the sender account withdraw fails (C-1)', async () => {
    await registerToken()
    const before = await tokenPool.getCurrentRateLimiterState(DestChainSelector, false)

    // The sender account is deployed but left empty, so the pool admits the send and then the
    // account withdraw fails. Admission is read-only, so the outbound bucket is untouched.
    const { result } = await sendTokenTransfer(false)

    expect(result.transactions).toHaveTransaction({
      from: router.address,
      to: sender.address,
      op: rt.Router_CCIPSendNACK.PREFIX,
      success: true,
    })

    const after = await tokenPool.getCurrentRateLimiterState(DestChainSelector, false)
    expect(after.outbound.tokens).toEqual(before.outbound.tokens)
  })

  it('propagates a token-transfer-initiated CCIP send end to end', async () => {
    await registerToken()
    const { result, executorAddress, senderWallet, destGasOverheadOverride } =
      await sendTokenTransfer()

    // --- jetton transfer leg ---
    // user -> router (ccipSend)
    expect(result.transactions).toHaveTransaction({
      from: sender.address,
      to: router.address,
      op: rt.Router_CCIPSend.PREFIX,
      success: true,
    })

    // --- ccip send leg ---
    // router -> onRamp
    expect(result.transactions).toHaveTransaction({
      from: router.address,
      to: onRamp.address,
      op: or.OnRamp_Send.PREFIX,
      success: true,
    })
    // onRamp deploys the executor
    expect(result.transactions).toHaveTransaction({
      from: onRamp.address,
      to: executorAddress,
      op: deployable.opcodes.in.initializeAndSend,
      deploy: true,
      success: true,
    })
    // executor runs itself (Deployable self-message pattern)
    expect(result.transactions).toHaveTransaction({
      from: executorAddress,
      to: executorAddress,
      op: exe.CCIPSendExecutor_Execute.PREFIX,
      success: true,
      body(x) {
        return (
          exe.CCIPSendExecutor_Execute.fromSlice(x!.beginParse()).config.tokenRegistry?.equals(
            tokenAdminRegistry.address,
          ) ?? false
        )
      },
    })
    // executor -> feeQuoter and back
    expect(result.transactions).toHaveTransaction({
      from: executorAddress,
      to: feeQuoter.address,
      op: fq.FeeQuoter_GetValidatedFee.PREFIX,
      success: true,
    })
    expect(result.transactions).toHaveTransaction({
      from: feeQuoter.address,
      to: executorAddress,
      op: fq.FeeQuoter_MessageValidated.PREFIX,
      success: true,
    })
    // executor locks the validated fee on the OnRamp before any token work
    expect(result.transactions).toHaveTransaction({
      from: executorAddress,
      to: onRamp.address,
      op: or.OnRamp_ExecutorReserveFee.PREFIX,
      success: true,
    })
    expect(result.transactions).toHaveTransaction({
      from: onRamp.address,
      to: executorAddress,
      op: or.OnRamp_ExecutorFeeReserved.PREFIX,
      success: true,
    })
    // executor -> TokenAdminRegistry -> entry -> TokenAdminRegistry -> executor
    expect(result.transactions).toHaveTransaction({
      from: executorAddress,
      to: tokenAdminRegistry.address,
      op: tar.TokenAdminRegistry_GetTokenInfo.PREFIX,
      success: true,
    })
    expect(result.transactions).toHaveTransaction({
      from: tokenAdminRegistry.address,
      to: tokenRegistry.address,
      op: tr.TokenAdminRegistryEntry_MessageFromRoot.PREFIX,
      success: true,
    })
    expect(result.transactions).toHaveTransaction({
      from: tokenRegistry.address,
      to: tokenAdminRegistry.address,
      op: tar.TokenAdminRegistryEntry_TokenInfo.PREFIX,
      success: true,
    })
    expect(result.transactions).toHaveTransaction({
      from: tokenAdminRegistry.address,
      to: executorAddress,
      op: tar.TokenAdminRegistry_TokenInfo.PREFIX,
      success: true,
    })
    // executor -> onRamp (requests lock/burn)
    expect(result.transactions).toHaveTransaction({
      from: executorAddress,
      to: onRamp.address,
      op: or.OnRamp_ExecutorRequestsLockOrBurn.PREFIX,
      success: true,
    })
    // onRamp -> router (forwards lock/burn)
    expect(result.transactions).toHaveTransaction({
      from: onRamp.address,
      to: router.address,
      op: rt.Router_LockOrBurn.PREFIX,
      success: true,
    })
    // router -> tokenPool (lock/burn) and back to the executor (confirmation)
    expect(result.transactions).toHaveTransaction({
      from: router.address,
      to: tokenPool.address,
      op: lrp.TokenPool_LockOrBurn.PREFIX,
      success: true,
    })
    expect(result.transactions).toHaveTransaction({
      from: tokenPool.address,
      to: executorAddress,
      op: tp.TokenPool_LockOrBurnFinished.PREFIX,
      success: true,
    })
    // executor -> onRamp (finished successfully) and self-destructs
    expect(result.transactions).toHaveTransaction({
      from: executorAddress,
      to: onRamp.address,
      op: or.OnRamp_ExecutorFinishedSuccessfully.PREFIX,
      success: true,
    })

    // OnRamp emits the CCIPMessageSent log. Verify the token-transfer amount equals TOKEN_AMOUNT (wGRAM).
    assertLog(result.transactions, onRamp.address, LogTypes.CCIPMessageSent, {
      message: {
        header: {
          destChainSelector: DestChainSelector,
        },
        sender: sender.address,
        body: {
          tokenTransfer: [
            {
              // Set by the OnRamp from the pool it routed the lock/burn to, not by the pool.
              sourcePoolAddress: tokenPool.address,
              // The pool takes no fee, so the post-fee amount is the full amount.
              amount: TOKEN_AMOUNT,
              destTokenAddress: FromBuffer(DEST_TOKEN_ADDRESS),
              // destPoolData: the pool encodes its local decimals (0 here) as a uint256.
              extraData: beginCell().storeUint(0, 256).endCell(),
              // The FeeQuoter's per-token destGasOverhead override, encoded as a bare 32-bit
              // integer — distinct from the lane default, proving the executor forwards the
              // FeeQuoter's destGasOverhead value rather than a hardcoded default.
              destExecData: beginCell().storeUint(destGasOverheadOverride, 32).endCell(),
            },
          ],
          // The pool's lockOrBurn output reaches the event end to end.
        },
      },
    })

    // OnRamp -> router (Router_MessageSent)
    expect(result.transactions).toHaveTransaction({
      from: onRamp.address,
      to: router.address,
      op: rt.Router_MessageSent.PREFIX,
      success: true,
    })

    // router -> user (CCIPSendACK)
    expect(result.transactions).toHaveTransaction({
      from: router.address,
      to: sender.address,
      op: rt.Router_CCIPSendACK.PREFIX,
      success: true,
    })
  })

  it('refunds the full amount when the lockbox rejects the deposit (fee included)', async () => {
    await registerToken()
    const feeBps = 100n // 1%
    await enablePoolFee(feeBps)
    await revokePoolOperator()

    const { result, executorAddress } = await sendTokenTransfer()

    // The executor cannot complete the lock, so the Router NACKs the send.
    expect(result.transactions).toHaveTransaction({
      from: executorAddress,
      to: onRamp.address,
      op: or.OnRamp_ExecutorFinishedWithError.PREFIX,
      success: true,
    })
    expect(result.transactions).toHaveTransaction({
      from: router.address,
      to: sender.address,
      op: rt.Router_CCIPSendNACK.PREFIX,
      success: true,
    })

    const fee = (TOKEN_AMOUNT * feeBps) / 10000n
    const accountAddress = await router.getSenderAccountAddress(sender.address, minter.address)
    const accountWallet = blockchain.openContract(
      jw.JettonWallet.createFromAddress(await minter.getWalletAddress(accountAddress)),
    )
    const poolWallet = blockchain.openContract(
      jw.JettonWallet.createFromAddress(await minter.getWalletAddress(tokenPool.address)),
    )

    // The lockbox returns the post-fee custody; the pool must return the retained fee to the
    // same account so the rejected send is refunded in full and nothing stays off-ledger.
    expect(await accountWallet.getJettonBalance()).toBe(TOKEN_AMOUNT)
    expect(await poolWallet.getJettonBalance()).toBe(0n)
    expect(await tokenPool.getAccruedFees()).toBe(0n)
    expect(fee).toBe(toNano('0.05'))
  })

  it('fails the CCIP send when the token is not registered', async () => {
    const { result, executorAddress } = await sendTokenTransfer()

    expect(result.transactions).toHaveTransaction({
      from: executorAddress,
      to: tokenAdminRegistry.address,
      op: tar.TokenAdminRegistry_GetTokenInfo.PREFIX,
      success: true,
    })
    // The registry's request to the missing entry bounces back to the registry.
    expect(result.transactions).toHaveTransaction({
      to: tokenAdminRegistry.address,
      inMessageBounced: true,
      success: true,
    })
    expect(result.transactions).toHaveTransaction({
      from: tokenAdminRegistry.address,
      to: executorAddress,
      op: tar.TokenAdminRegistry_GetTokenInfoFailed.PREFIX,
      success: true,
    })
    expect(result.transactions).toHaveTransaction({
      from: executorAddress,
      to: onRamp.address,
      op: or.OnRamp_ExecutorFinishedWithError.PREFIX,
      success: true,
      body(x) {
        return (
          or.OnRamp_ExecutorFinishedWithError.fromSlice(x!.beginParse()).errorCode ===
          BigInt(exe.CCIPSendExecutor.Errors['CCIPSendExecutor_Error.TokenNotEnabled'])
        )
      },
    })
    expect(result.transactions).toHaveTransaction({
      from: router.address,
      to: sender.address,
      op: rt.Router_CCIPSendNACK.PREFIX,
      success: true,
    })
  })

  async function deployEmptySenderAccount(
    user: SandboxContract<TreasuryContract>,
  ): Promise<Address> {
    const accountAddress = await router.getSenderAccountAddress(user.address, minter.address)
    const result = await router.sendRouterGetSenderAccount(user.getSender(), toNano('0.5'), {
      token: minter.address,
    })
    expect(result.transactions).toHaveTransaction({
      from: router.address,
      to: accountAddress,
      success: true,
      deploy: true,
    })
    return accountAddress
  }

  async function depositTokensToSenderAccount(
    user: SandboxContract<TreasuryContract>,
    amount: bigint,
  ): Promise<Address> {
    const accountAddress = await deployEmptySenderAccount(user)
    const userWallet = blockchain.openContract(
      jw.JettonWallet.createFromAddress(await minter.getWalletAddress(user.address)),
    )
    const result = await userWallet.sendTransfer(user.getSender(), {
      value: toNano('2'),
      message: {
        queryId: 1,
        jettonAmount: amount,
        destination: accountAddress,
        responseDestination: user.address,
        customPayload: null,
        forwardTonAmount: 0n,
        forwardPayload: null,
      },
    })
    expect(result.transactions).toHaveTransaction({
      from: user.address,
      to: userWallet.address,
      op: jw.opcodes.in.TRANSFER,
      success: true,
    })
    return accountAddress
  }

  async function mintTokens(user: Address, amount: bigint) {
    await minter.sendMint(deployer.getSender(), {
      value: amount + toNano('1.3'),
      mintOpcode: WGRAM_MINT_OPCODE,
      message: {
        queryId: 0n,
        destination: user,
        tonAmount: toNano('1'),
        jettonAmount: amount,
        from: null,
        responseDestination: user,
        forwardTonAmount: 0n,
        customPayload: null,
      },
    })
  }

  function ccipSend(queryId: bigint, amount: bigint) {
    return rt.Router_CCIPSend.create({
      queryId,
      destChainSelector: DestChainSelector,
      receiver: EVM_ADDRESS,
      data: [],
      tokenAmounts: [rt.TokenAmount.create({ amount, token: minter.address })],
      feeToken: FeeTokens.native,
      extraArgs: rt.GenericExtraArgsV2.create({
        gasLimit: 100n,
        allowOutOfOrderExecution: true,
      }),
    })
  }

  function ccipSendMessage(
    user: SandboxContract<TreasuryContract>,
    send: rt.Router_CCIPSend,
    fee: bigint,
  ) {
    return internal({
      from: user.address,
      to: router.address,
      value: fee + Costs.ccipSendWithTokens,
      body: rt.Router_CCIPSend.toCell(send),
    })
  }

  /// Steps a send until the pool admits it. Parallel iterators keep their own queue, so a send can
  /// be parked between admission and custody while other sends settle.
  async function stepUntilPoolAdmission(iter: SendIterator) {
    for (;;) {
      const next = await iter.next()
      if (next.done) throw new Error('send settled before pool admission')
      const { inMessage } = next.value
      if (
        inMessage?.info.type === 'internal' &&
        inMessage.info.src instanceof Address &&
        inMessage.info.src.equals(router.address) &&
        inMessage.info.dest instanceof Address &&
        inMessage.info.dest.equals(tokenPool.address) &&
        inMessage.body.beginParse().preloadUint(32) === lrp.TokenPool_LockOrBurn.PREFIX
      ) {
        return
      }
    }
  }

  /// Lets a parked send settle and returns the transactions it produced.
  async function drain(iter: SendIterator): Promise<BlockchainTransaction[]> {
    const transactions: BlockchainTransaction[] = []
    for (let next = await iter.next(); !next.done; next = await iter.next()) {
      transactions.push(next.value)
    }
    return transactions
  }

  it('does not consume the outbound rate limit when an empty sender account cannot deliver tokens', async () => {
    // Pin the sandbox clock so the bucket cannot refill between steps.
    blockchain.now = Math.floor(Date.now() / 1000) + 3_600

    await registerToken()

    const capacity = TOKEN_AMOUNT * 10n
    const before = await tokenPool.getCurrentRateLimiterState(DestChainSelector, false)
    expect(before.outbound.tokens).toBe(capacity)

    // The attacker holds no wGRAM: it only deploys an empty sender account.
    const attacker = await blockchain.treasury('attacker')
    await deployEmptySenderAccount(attacker)

    // Step the attacker's send until the pool admits it. Admission is only a read-only check.
    const attackSend = ccipSend(0xbadn, capacity)
    const attackFee = await getValidatedFee(blockchain, router.address, attackSend)
    const attackerIter = await blockchain.sendMessageIter(
      ccipSendMessage(attacker, attackSend, attackFee),
      { allowParallel: true },
    )
    await stepUntilPoolAdmission(attackerIter)

    // Unlike the pre-fix behavior, admission does not reserve any capacity. The empty account
    // cannot reach the custody notification, so the bucket stays untouched.
    const during = await tokenPool.getCurrentRateLimiterState(DestChainSelector, false)
    expect(during.outbound.tokens).toBe(capacity)

    // A funded sender is served normally while the attacker's doomed send is still in flight.
    await depositTokensToSenderAccount(sender, TOKEN_AMOUNT)
    const victimSend = ccipSend(0xbeefn, TOKEN_AMOUNT)
    const victimFee = await getValidatedFee(blockchain, router.address, victimSend)
    const victimResult = await router.sendRouterCCIPSend(
      sender.getSender(),
      victimFee + Costs.ccipSendWithTokens,
      victimSend,
    )
    expect(victimResult.transactions).toHaveTransaction({
      from: router.address,
      to: sender.address,
      op: rt.Router_CCIPSendACK.PREFIX,
      success: true,
    })

    // Let the attacker's send settle. The withdraw fails, the pool is notified, but there is no
    // capacity to refund because nothing was consumed.
    await drain(attackerIter)
    expect(
      (await tokenPool.getCurrentRateLimiterState(DestChainSelector, false)).outbound.tokens,
    ).toBe(capacity - TOKEN_AMOUNT)
  })

  it('returns custody and fails the send when the bucket is exhausted before delivery', async () => {
    await registerToken()

    // A one-send bucket with no refill: both sends pass the read-only admission check, but only
    // the one whose custody arrives first can consume.
    await tokenPool.sendTokenPoolSetRateLimitConfig(deployer.getSender(), toNano('0.2'), {
      queryId: 2n,
      updates: [
        tp.TokenPool_RateLimitConfigArgs.create({
          remoteChainSelector: DestChainSelector,
          fastFinality: false,
          outboundRateLimiterConfig: tp.RateLimiter_Config.create({
            isEnabled: true,
            capacity: TOKEN_AMOUNT,
            rate: 0n,
          }),
          inboundRateLimiterConfig: tp.RateLimiter_Config.create({
            isEnabled: true,
            capacity: TOKEN_AMOUNT * 10n,
            rate: TOKEN_AMOUNT * 10n,
          }),
        }),
      ],
    })

    const latecomer = await blockchain.treasury('latecomer')
    await mintTokens(latecomer.address, TOKEN_AMOUNT)
    await depositTokensToSenderAccount(sender, TOKEN_AMOUNT)
    const latecomerAccount = await depositTokensToSenderAccount(latecomer, TOKEN_AMOUNT)

    // Park the latecomer's send right after the pool admits it; nothing is consumed yet.
    const latecomerSend = ccipSend(0x7bn, TOKEN_AMOUNT)
    const latecomerFee = await getValidatedFee(blockchain, router.address, latecomerSend)
    const latecomerIter = await blockchain.sendMessageIter(
      ccipSendMessage(latecomer, latecomerSend, latecomerFee),
      { allowParallel: true },
    )
    await stepUntilPoolAdmission(latecomerIter)
    expect(
      (await tokenPool.getCurrentRateLimiterState(DestChainSelector, false)).outbound.tokens,
    ).toBe(TOKEN_AMOUNT)

    // A send that reaches custody first takes the whole bucket.
    const winnerSend = ccipSend(0x7an, TOKEN_AMOUNT)
    const winnerFee = await getValidatedFee(blockchain, router.address, winnerSend)
    const winnerResult = await router.sendRouterCCIPSend(
      sender.getSender(),
      winnerFee + Costs.ccipSendWithTokens,
      winnerSend,
    )
    expect(winnerResult.transactions).toHaveTransaction({
      from: router.address,
      to: sender.address,
      op: rt.Router_CCIPSendACK.PREFIX,
      success: true,
    })
    expect(
      (await tokenPool.getCurrentRateLimiterState(DestChainSelector, false)).outbound.tokens,
    ).toBe(0n)

    // The latecomer's custody arrives after the bucket is gone. The consume is rejected: the
    // custody is returned, the send is failed, and no capacity is credited back.
    const latecomerTransactions = await drain(latecomerIter)
    expect(latecomerTransactions).toHaveTransaction({
      from: router.address,
      to: latecomer.address,
      op: rt.Router_CCIPSendNACK.PREFIX,
      success: true,
    })
    expect(latecomerTransactions).toHaveTransaction({
      from: tokenPool.address,
      op: tp.TokenPool_LockOrBurnFailure.PREFIX,
      body(body) {
        return (
          tp.TokenPool_LockOrBurnFailure.fromSlice(body!.beginParse()).errorCode ===
          RATE_LIMIT_REACHED
        )
      },
    })
    expect(latecomerTransactions).not.toHaveTransaction({
      from: tokenPool.address,
      op: tp.TokenPool_LockOrBurnFinished.PREFIX,
    })
    const latecomerWallet = blockchain.openContract(
      jw.JettonWallet.createFromAddress(await minter.getWalletAddress(latecomerAccount)),
    )
    expect(await latecomerWallet.getJettonBalance()).toBe(TOKEN_AMOUNT)
    expect(
      (await tokenPool.getCurrentRateLimiterState(DestChainSelector, false)).outbound.tokens,
    ).toBe(0n)
  })
})
