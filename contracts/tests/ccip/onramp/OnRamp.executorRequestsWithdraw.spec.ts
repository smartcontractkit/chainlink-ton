import { Address, beginCell, Cell, Dictionary, Sender, toNano } from '@ton/core'
import {
  Blockchain,
  internal,
  SandboxContract,
  SendMessageResult,
  TreasuryContract,
} from '@ton/sandbox'

import { generateRandomContractId } from '../../../testing/helpers/common/utils'

import * as or from '@chainlink/ton-ccip-contracts/bindings/OnRamp'
import * as rt from '@chainlink/ton-ccip-contracts/bindings/Router'
import * as ex from '@chainlink/ton-ccip-contracts/bindings/CCIPSendExecutor'
import * as dep from '../../../testing/helpers/lib/Deployable'
import * as tp from '@chainlink/ton-ccip-contracts/bindings/pool/TokenPool'
import * as bouncer from '../../../testing/helpers/mock/Bouncer'
import { contractCode } from '../../../testing/helpers/common/codeLoader'
import { FromBuffer } from '../../../testing/helpers/ccip/CrossChainAddressCodec'
import { ChainFamilySelectors, ChainSelectors } from '../../utils/Selectors'
import { setup } from './OnRamp.Setup'
import { findTransactionRequired } from '@ton/test-utils'
import { Namespaces } from '@chainlink/ton-contracts/bindings/lib/Deployable'

// Valid EVM destination token address: 32-byte abi-encoded, <= uint160, >= precompile space.
const VALID_EVM_TOKEN_ADDRESS = Buffer.from(
  '000000000000000000000000abababababababababababababababababababab',
  'hex',
)

const DEST_CHAIN_SELECTOR = ChainSelectors.testselectors.CHAINSEL_EVM_TEST_90000001

// Builds the pool-supplied forward payload the CCIPSendExecutor would relay inside the
// withdraw request. Only `prepared.out.destTokenAddress` and `destPoolData` matter here.
function buildWithdrawRequest(opts: {
  token: Address
  tokenPool: Address
  destTokenAddress: Buffer
  destPoolData: Cell
  originalSender: Address
}): rt.Router_WithdrawRequest {
  const requestMsg = buildRequestMsg(opts.originalSender)

  const prepared = tp.TokenPool_LockOrBurnPrepared.create({
    feeAmount: 0n,
    destTokenAmount: 1n,
    out: tp.TokenPool_LockOrBurnOutV1.create({
      destTokenAddress: FromBuffer(opts.destTokenAddress),
      destPoolData: opts.destPoolData,
    }),
  })

  return rt.Router_WithdrawRequest.create({
    senderAccount: rt.Router_DepositAccountID.create({
      user: opts.originalSender,
      token: opts.token,
    }),
    amount: 1n,
    tokenPool: opts.tokenPool,
    forwardTonAmount: 0n,
    forwardPayload: tp.TokenPool_LockOrBurnForwardPayload.create({
      initiator: opts.originalSender,
      requestMsg,
      prepared,
    }),
  })
}

function buildRequestMsg(originalSender: Address): tp.TokenPool_LockOrBurn {
  return tp.TokenPool_LockOrBurn.create({
    request: tp.TokenPool_LockOrBurnInV1.create({
      transfer: {
        $: 'TokenPool_Transfer',
        details: {
          $: 'TokenPool_TransferDetails',
          receiver: FromBuffer(VALID_EVM_TOKEN_ADDRESS),
          remoteChainSelector: DEST_CHAIN_SELECTOR,
          originalSender,
          amount: 1n,
          localToken: originalSender,
        },
      },
    }),
    requestedFinalityConfig: 0n,
    tokenArgs: null,
    replyTo: originalSender,
    finalizationValue: toNano('0.01'),
    onRampNamespaces: new Set([Namespaces.SenderAccount]),
  })
}

// Builds the OnRamp_ExecutorRequestsWithdraw body with the pool's destTokenAddress ref set to
// `destTokenAddressCell`. The generated bindings always wrap the address in a fresh ordinary cell,
// so an exotic (library) cell can only be injected by serializing the body by hand.
function buildWithdrawBodyWithDestTokenAddressCell(opts: {
  executorId: bigint
  token: Address
  tokenPool: Address
  destTokenAddressCell: Cell
  destPoolData: Cell
  originalSender: Address
}): Cell {
  const requestMsg = buildRequestMsg(opts.originalSender)

  // feeAmount, destTokenAmount, then the inlined `out` struct (two refs), then fastFinalityConsumed.
  const prepared = beginCell()
    .storeCoins(0n)
    .storeCoins(1n)
    .storeRef(opts.destTokenAddressCell)
    .storeRef(opts.destPoolData)
    .storeBit(false)
    .endCell()

  const forwardPayload = beginCell()
    .storeAddress(opts.originalSender)
    .storeRef(tp.TokenPool_LockOrBurn.toCell(requestMsg))
    .storeRef(prepared)
    .endCell()

  const withdrawRequest = beginCell()
    .storeRef(
      rt.Router_DepositAccountID.toCell(
        rt.Router_DepositAccountID.create({ user: opts.originalSender, token: opts.token }),
      ),
    )
    .storeCoins(1n)
    .storeAddress(opts.tokenPool)
    .storeCoins(0n)
    .storeRef(forwardPayload)
    .endCell()

  return beginCell()
    .storeUint(or.OnRamp_ExecutorRequestsWithdraw.PREFIX, 32)
    .storeUint(1n, 64) // queryId
    .storeUint(opts.executorId, 224)
    .storeUint(DEST_CHAIN_SELECTOR, 64)
    .storeUint(ChainFamilySelectors.evm, 32)
    .storeUint(32n, 32) // destBytesOverhead: equality boundary
    .storeRef(withdrawRequest)
    .endCell()
}

describe('OnRamp - ExecutorRequestsWithdraw address validation', () => {
  let blockchain: Blockchain
  let deployer: SandboxContract<TreasuryContract>
  let onramp: SandboxContract<or.OnRamp>
  let mockRouter: SandboxContract<TreasuryContract>
  let mockTokenPool: SandboxContract<TreasuryContract>
  let mockToken: SandboxContract<TreasuryContract>
  let executorSender: Sender
  let executorAddress: Address
  let executorId: bigint

  beforeAll(async () => {
    blockchain = await Blockchain.create()
    blockchain.verbosity.debugLogs = true

    if (process.env['COVERAGE'] === 'true') {
      blockchain.enableCoverage()
      blockchain.verbosity.print = false
      blockchain.verbosity.vmLogs = 'vm_logs_verbose'
    }
  })

  beforeEach(async () => {
    deployer = await blockchain.treasury('deployer')
    mockRouter = await blockchain.treasury('mockRouter')
    mockTokenPool = await blockchain.treasury('mockTokenPool')
    mockToken = await blockchain.treasury('mockToken')
    executorId = BigInt(generateRandomContractId())
    ;({ deployer, onramp } = await setup(blockchain, {
      config: {
        feeQuoter: (await blockchain.treasury('mockFeeQuoter')).address,
      },
    }))

    await setRouter(mockRouter.address)

    executorSender = await deployRealExecutor()
  })

  const setRouter = async (router: Address) => {
    const result = await onramp.sendOnRampUpdateDestChainConfigs(
      deployer.getSender(),
      toNano('0.5'),
      {
        updates: [
          or.OnRampUpdateDestChainConfig.create({
            destChainSelector: DEST_CHAIN_SELECTOR,
            router,
            allowlistEnabled: false,
          }),
        ],
      },
    )
    expect(result.transactions).toHaveTransaction({
      from: deployer.address,
      to: onramp.address,
      success: true,
    })
  }

  // Deploys a real executor through OnRamp_Send and returns a sender bound to its address,
  // so the OnRamp's executor-address authorization passes.
  async function deployRealExecutor(): Promise<Sender> {
    const ccipSend = or.Router_CCIPSend.create({
      queryId: 1n,
      destChainSelector: DEST_CHAIN_SELECTOR,
      receiver: FromBuffer(VALID_EVM_TOKEN_ADDRESS),
      data: [],
      tokenAmounts: [],
      feeToken: null,
      extraArgs: or.GenericExtraArgsV2.create({
        gasLimit: 100n,
        allowOutOfOrderExecution: true,
      }),
    })
    const result = await onramp.sendOnRampSend(mockRouter.getSender(), toNano('4'), {
      msg: ccipSend,
      metadata: or.Metadata.create({
        sender: deployer.address,
        value: toNano('42'),
      }),
    })
    expect(result.transactions).toHaveTransaction({
      from: mockRouter.address,
      to: onramp.address,
      success: true,
      op: or.OnRamp_Send.PREFIX,
    })
    const deployTX = findTransactionRequired(result.transactions, { from: onramp.address })
    if (!deployTX.inMessage) throw new Error('Executor deploy transaction not found')
    const dest = deployTX.inMessage.info.dest
    if (!(dest instanceof Address)) throw new Error('Executor address not found')

    // Read the executor ID from the deploy message's state-init data (the executor mutates
    // its own storage during execution, so the live account data no longer matches).
    const deployMessage = dep.builder.messages.in.initializeAndSend.load(
      deployTX.inMessage.body.beginParse(),
    )
    executorId = ex.CCIPSendExecutor_InitialData.fromSlice(
      deployMessage.stateInit.data.beginParse(),
    ).id

    executorAddress = dest
    return blockchain.sender(dest)
  }

  const sendWithdraw = async (
    destTokenAddress: Buffer,
    chainFamilySelector: bigint = ChainFamilySelectors.evm,
    // 32 bytes of pool data against a 32-byte limit: the equality boundary.
    destPoolData: Cell = beginCell().storeUint(0, 256).endCell(),
    destBytesOverhead: bigint = 32n,
  ) =>
    onramp.sendOnRampExecutorRequestsWithdraw(executorSender, toNano('1'), {
      queryId: 1n,
      executorId,
      destChainSelector: DEST_CHAIN_SELECTOR,
      chainFamilySelector,
      destBytesOverhead,
      withdrawRequest: buildWithdrawRequest({
        token: mockToken.address,
        tokenPool: mockTokenPool.address,
        destTokenAddress,
        destPoolData,
        originalSender: deployer.address,
      }),
    })

  const expectWithdrawFailure = (
    result: SendMessageResult,
    errorCode?: bigint,
    // The refund carries the pool's forward payload, which can embed an exotic cell that the
    // generated bindings cannot parse; tests injecting one match the refund by op only.
    checkRefundBody = true,
  ) => {
    // The failure is settled directly with the executor; the Router only gets the refund-only
    // request for the pool.
    expect(result.transactions).toHaveTransaction({
      from: onramp.address,
      to: executorAddress,
      op: rt.Router_LockOrBurnWithdrawFailed.PREFIX,
      body(x) {
        if (!x) return false
        const failure = rt.Router_LockOrBurnWithdrawFailed.fromSlice(x.beginParse())
        return (
          failure.queryId === 1n &&
          failure.tokenPool.equals(mockTokenPool.address) &&
          (errorCode === undefined || failure.errorCode === errorCode)
        )
      },
    })
    expect(result.transactions).toHaveTransaction({
      from: onramp.address,
      to: mockRouter.address,
      op: rt.Router_LockOrBurnWithdrawFailedForwardTP.PREFIX,
      ...(checkRefundBody && {
        body(x: Cell | undefined) {
          if (!x) return false
          const refund = rt.Router_LockOrBurnWithdrawFailedForwardTP.fromSlice(x.beginParse())
          return (
            refund.queryId === 1n &&
            refund.tokenPool.equals(mockTokenPool.address) &&
            refund.destChainSelector === BigInt(DEST_CHAIN_SELECTOR)
          )
        },
      }),
    })
  }

  it('forwards the withdrawal to the router when the dest token address is valid', async () => {
    const result = await sendWithdraw(VALID_EVM_TOKEN_ADDRESS)

    expect(result.transactions).toHaveTransaction({
      to: onramp.address,
      success: true,
      op: or.OnRamp_ExecutorRequestsWithdraw.PREFIX,
    })
    expect(result.transactions).toHaveTransaction({
      from: onramp.address,
      to: mockRouter.address,
      success: true,
      op: rt.Router_WithdrawToTokenPool.PREFIX,
    })
  })

  it('forwards the withdrawal when destPoolData is below the destBytesOverhead limit', async () => {
    // 16 bytes of pool data against a 32-byte limit: strictly under, so the size check
    // must pass and the withdrawal must proceed.
    const result = await sendWithdraw(
      VALID_EVM_TOKEN_ADDRESS,
      ChainFamilySelectors.evm,
      beginCell().storeUint(0, 128).endCell(),
      32n,
    )

    expect(result.transactions).toHaveTransaction({
      from: onramp.address,
      to: mockRouter.address,
      success: true,
      op: rt.Router_WithdrawToTokenPool.PREFIX,
    })
  })

  it('settles the executor when destPoolData exceeds the destBytesOverhead limit', async () => {
    // 64 bytes of pool data against a 32-byte limit: the size check must reject with
    // SourceTokenDataTooLarge before any withdrawal reaches the router.
    const result = await sendWithdraw(
      VALID_EVM_TOKEN_ADDRESS,
      ChainFamilySelectors.evm,
      beginCell().storeUint(0, 512).endCell(),
      32n,
    )

    expectWithdrawFailure(result, BigInt(or.OnRamp.Errors['OnRamp_Error.SourceTokenDataTooLarge']))
    // No withdrawal must reach the router.
    expect(result.transactions).not.toHaveTransaction({
      from: onramp.address,
      to: mockRouter.address,
      op: rt.Router_WithdrawToTokenPool.PREFIX,
    })
  })

  it('settles the executor when destPoolData is a library cell', async () => {
    // Published so plain parsing resolves it to 32 bytes that fit the limit; the
    // off-chain accessor can't decode the raw library cell emitted in the event.
    const libContent = beginCell().storeUint(0, 256).endCell()
    const libs = Dictionary.empty(Dictionary.Keys.BigUint(256), Dictionary.Values.Cell())
    libs.set(BigInt(`0x${libContent.hash().toString('hex')}`), libContent)
    blockchain.libs = beginCell().storeDictDirect(libs).endCell()
    const libRef = beginCell()
      .storeUint(2, 8)
      .storeBuffer(libContent.hash())
      .endCell({ exotic: true })

    try {
      const result = await sendWithdraw(
        VALID_EVM_TOKEN_ADDRESS,
        ChainFamilySelectors.evm,
        libRef,
        32n,
      )

      expectWithdrawFailure(result, BigInt(or.OnRamp.Errors['OnRamp_Error.InvalidSourceTokenData']))
      expect(result.transactions).not.toHaveTransaction({
        from: onramp.address,
        to: mockRouter.address,
        op: rt.Router_WithdrawToTokenPool.PREFIX,
      })
    } finally {
      blockchain.libs = undefined
    }
  })

  it('settles the executor when destTokenAddress is a library cell', async () => {
    // A published library whose contents are a valid EVM address: plain parsing resolves the
    // reference and would let it through, but the emitted event would carry the raw library cell
    // and the off-chain accessor could not decode it.
    const libContent = beginCell()
      .storeUint(VALID_EVM_TOKEN_ADDRESS.length, 8)
      .storeBuffer(VALID_EVM_TOKEN_ADDRESS)
      .endCell()
    const libs = Dictionary.empty(Dictionary.Keys.BigUint(256), Dictionary.Values.Cell())
    libs.set(BigInt(`0x${libContent.hash().toString('hex')}`), libContent)
    blockchain.libs = beginCell().storeDictDirect(libs).endCell()
    const libRef = beginCell()
      .storeUint(2, 8)
      .storeBuffer(libContent.hash())
      .endCell({ exotic: true })

    try {
      const result = await blockchain.sendMessage(
        internal({
          from: executorAddress,
          to: onramp.address,
          value: toNano('1'),
          body: buildWithdrawBodyWithDestTokenAddressCell({
            executorId,
            token: mockToken.address,
            tokenPool: mockTokenPool.address,
            destTokenAddressCell: libRef,
            destPoolData: beginCell().storeUint(0, 256).endCell(),
            originalSender: deployer.address,
          }),
        }),
      )

      expectWithdrawFailure(
        result,
        BigInt(or.OnRamp.Errors['OnRamp_Error.InvalidDestTokenAddress']),
        false, // the refund embeds the exotic forward payload, which the bindings cannot parse
      )
      expect(result.transactions).not.toHaveTransaction({
        from: onramp.address,
        to: mockRouter.address,
        op: rt.Router_WithdrawToTokenPool.PREFIX,
      })
    } finally {
      blockchain.libs = undefined
    }
  })

  it('settles the executor for a 20-byte dest token address', async () => {
    const result = await sendWithdraw(VALID_EVM_TOKEN_ADDRESS.subarray(12))

    expect(result.transactions).toHaveTransaction({
      to: onramp.address,
      success: true,
      op: or.OnRamp_ExecutorRequestsWithdraw.PREFIX,
    })
    expectWithdrawFailure(result, BigInt(or.OnRamp.Errors['OnRamp_Error.InvalidDestTokenAddress']))
    // No withdrawal must reach the router.
    expect(result.transactions).not.toHaveTransaction({
      from: onramp.address,
      to: mockRouter.address,
      op: rt.Router_WithdrawToTokenPool.PREFIX,
    })
  })

  it('settles the executor for a zero dest token address', async () => {
    const result = await sendWithdraw(Buffer.alloc(32))

    expectWithdrawFailure(result)
  })

  it('settles the executor for a dest token address in the EVM precompile space', async () => {
    const precompile = Buffer.from(
      '00000000000000000000000000000000000000000000000000000000000000ff',
      'hex',
    )
    const result = await sendWithdraw(precompile)

    expectWithdrawFailure(result)
  })

  it('settles the executor for a dest token address above uint160', async () => {
    const result = await sendWithdraw(Buffer.alloc(32, 0x01))

    expectWithdrawFailure(result)
  })

  it('settles the executor when the relayed family selector is unsupported', async () => {
    const result = await sendWithdraw(VALID_EVM_TOKEN_ADDRESS, 0x99999999n)

    expectWithdrawFailure(result)
  })

  it('reports the bounced withdrawal to the executor and asks the router to refund', async () => {
    // The executor was deployed through the mock Router; now the lane's Router rejects everything.
    const routerBouncer = blockchain.openContract(
      bouncer.ContractClient.createFromConfig(await contractCode.ccip.local('tests.mock.Bouncer')),
    )
    await routerBouncer.sendDeploy(deployer.getSender(), toNano('0.05'))
    await setRouter(routerBouncer.address)

    const result = await sendWithdraw(VALID_EVM_TOKEN_ADDRESS)

    expect(result.transactions).toHaveTransaction({
      from: onramp.address,
      to: routerBouncer.address,
      success: false,
      op: rt.Router_WithdrawToTokenPool.PREFIX,
    })
    expect(result.transactions).toHaveTransaction({
      from: routerBouncer.address,
      to: onramp.address,
      success: true,
      op: 0xfffffffe,
    })
    // Settlement is reported directly to the executor. This test executor is not in the
    // TokenPool_Withdraw state, so the executor rejects it; the settlement itself is covered
    // by the SendExecutor unit test.
    expect(result.transactions).toHaveTransaction({
      from: onramp.address,
      to: executorAddress,
      op: rt.Router_LockOrBurnWithdrawFailed.PREFIX,
      body(x) {
        if (!x) return false
        const failure = rt.Router_LockOrBurnWithdrawFailed.fromSlice(x.beginParse())
        return failure.queryId === 1n && failure.tokenPool.equals(mockTokenPool.address)
      },
    })
    // ...and the pool refund travels separately through the router.
    expect(result.transactions).toHaveTransaction({
      from: onramp.address,
      to: routerBouncer.address,
      op: rt.Router_LockOrBurnWithdrawFailedForwardTP.PREFIX,
      body(x) {
        if (!x) return false
        const refund = rt.Router_LockOrBurnWithdrawFailedForwardTP.fromSlice(x.beginParse())
        return (
          refund.tokenPool.equals(mockTokenPool.address) &&
          refund.destChainSelector === BigInt(DEST_CHAIN_SELECTOR)
        )
      },
    })
  })
})
