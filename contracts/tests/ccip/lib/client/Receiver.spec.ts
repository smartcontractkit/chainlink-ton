import { Blockchain, SandboxContract, TreasuryContract, internal } from '@ton/sandbox'
import { Address, Cell, toNano } from '@ton/core'
import { findTransactionRequired, flattenTransaction } from '@ton/test-utils'

import { contractCode } from '../../../../testing/helpers/common/codeLoader'
import { messageForwardFee } from '../../../../testing/helpers/common/fees'
import { generateRandomContractId, ZERO_ADDRESS } from '../../../../testing/helpers/common/utils'
import { Costs as RouterCosts } from '../../../../testing/helpers/ccip/Router'
import { DEFAULT_MIN_GASLIMIT } from '../../../../testing/helpers/ccip/OffRamp'
import * as bouncerMod from '../../../../testing/helpers/mock/Bouncer'
import * as receiverFunctions from '../../../../testing/wrappers/ccip/ReceiverFunctions'
import * as noMsg from '../../../../testing/wrappers/ccip/ExampleReceiver_NoMessages'
import * as outgoing from '../../../../testing/wrappers/ccip/ExampleReceiver_OutgoingValue'
import * as fixedValue from '../../../../testing/wrappers/ccip/ExampleReceiver_FixedValue'
import * as r from '@chainlink/ton-ccip-contracts/bindings/lib/Receiver'
import * as rt from '@chainlink/ton-ccip-contracts/bindings/Router'
import EVM_ADDRESS from '../../../utils/evmAddress'
import { buildRichBounceBody, RICH_BOUNCE_PREFIX, RichBouncePhase } from '../../../utils/richBounce'
import { TVMError } from '../../../utils/tvmErrors'

/** The Router's `responseValue`: the receive-path cost plus a margin for the receiver itself. */
const responseValue = RouterCosts.receiveConfirmOrBounce() + toNano('0.01')

const execId = 1n

function ccipReceive(): r.Receiver_CCIPReceiveV2 {
  return r.Receiver_CCIPReceiveV2.create({
    execId,
    responseValue,
    message: rt.Any2TVMMessage.create({
      messageId: 1n,
      sourceChainSelector: 2n,
      sender: EVM_ADDRESS,
      data: Array.from(Buffer.from('cross chain data'), BigInt),
      tokenAmounts: null,
    }),
    receiverAccounts: [],
  })
}

function confirmationCell(): Cell {
  return rt.Router_CCIPReceiveConfirm.toCell(rt.Router_CCIPReceiveConfirm.create({ execId }))
}

async function balanceOf(blockchain: Blockchain, address: Address): Promise<bigint> {
  return (await blockchain.getContract(address)).balance
}

function findResponse(result: { transactions: any[] }, receiver: Address, router: Address): bigint {
  const tx = flattenTransaction(
    findTransactionRequired(result.transactions, { from: receiver, to: router }),
  )
  return tx.value ?? 0n
}

function expectBalancePreserved(before: bigint, after: bigint) {
  expect(after).toBe(before)
}

async function deployNoMessages(
  blockchain: Blockchain,
  deployer: SandboxContract<TreasuryContract>,
  router: SandboxContract<TreasuryContract>,
  behavior: bigint,
) {
  const receiver = blockchain.openContract(
    noMsg.ExampleReceiverNoMessages.fromStorage(
      {
        id: generateRandomContractId(),
        router: router.address,
        behavior,
      },
      { overrideContractCode: await contractCode.ccip.local('ExampleReceiver_NoMessages') },
    ),
  )
  // The example handlers only parse `Receiver_CCIPReceiveV2`, so an empty deploy body fails in
  // compute. Sending it non-bounceable leaves the value on the account, funding the receiver.
  await receiver.sendDeploy(deployer.getSender(), toNano('0.05'), { bounce: false })

  const state = await blockchain.getContract(receiver.address)
  expect(state.accountState?.type).toEqual('active')
  expect(state.balance).toBeGreaterThan(0n)
  return receiver
}

async function deployOutgoingValue(
  blockchain: Blockchain,
  deployer: SandboxContract<TreasuryContract>,
  router: SandboxContract<TreasuryContract>,
  outMsgValue: bigint,
) {
  const receiver = blockchain.openContract(
    outgoing.ExampleReceiverOutgoingValue.fromStorage(
      {
        id: generateRandomContractId(),
        router: router.address,
        outMsgValue,
      },
      { overrideContractCode: await contractCode.ccip.local('ExampleReceiver_OutgoingValue') },
    ),
  )
  // Same as above: the example does not handle an empty deploy body.
  await receiver.sendDeploy(deployer.getSender(), toNano('0.05'), { bounce: false })

  const state = await blockchain.getContract(receiver.address)
  expect(state.accountState?.type).toEqual('active')
  expect(state.balance).toBeGreaterThan(0n)
  return receiver
}

describe('Receiver library', () => {
  let blockchain: Blockchain
  let deployer: SandboxContract<TreasuryContract>
  let router: SandboxContract<TreasuryContract>

  // gas available for business logic of the receiver
  const availableGas = toNano('0.02')
  const gasLimit = responseValue + availableGas

  beforeEach(async () => {
    blockchain = await Blockchain.create()
    blockchain.now = 1 // freze time to prevent storage fees
    deployer = await blockchain.treasury('deployer')
    router = await blockchain.treasury('router')
  })

  describe('estimateRichBounceFwdFee', () => {
    it('estimates the RichBounce forward fee exactly', async () => {
      const functions = blockchain.openContract(
        receiverFunctions.ReceiverFunctions.fromStorage(
          {},
          { overrideContractCode: await contractCode.ccip.local('ReceiverFunctions') },
        ),
      )
      await functions.sendDeploy(deployer.getSender(), toNano('0.05'))

      const bouncer = blockchain.openContract(
        bouncerMod.ContractClient.createFromConfig(
          await contractCode.ccip.local('tests.mock.Bouncer'),
        ),
      )
      await bouncer.sendDeploy(deployer.getSender(), toNano('0.05'))

      const sender = router.address
      const value = toNano('0.1')
      const originalBody = r.Receiver_CCIPReceiveV2.toCell(ccipReceive())

      // The contract's calculation.
      const getterFee = await functions.getEstimateRichBounceFwdFee(
        sender,
        value,
        originalBody.beginParse(),
      )

      // The TS reference implementation.
      const tsFee = messageForwardFee(
        blockchain,
        buildRichBounceBody({
          originalBody,
          bouncedByPhase: RichBouncePhase.ComputeFailed,
          exitCode: 0xffff, // the Bouncer throws 0xFFFF
          originalValue: value,
          computePhase: { gasUsed: 0, vmSteps: 0 },
        }),
        0n,
        null,
      )

      // The fee the network actually charges for the bounce.
      const result = await blockchain.sendMessage(
        internal({
          from: sender,
          to: bouncer.address,
          value,
          body: originalBody,
          bounce: true,
          // `ihr_fee` doubles as extra_flags: bit 0 = new bounce format, bit 1 = full body.
          // 3n sets both, producing a RichBounce with the full original body.
          ihrFee: 3n,
        }),
      )
      const bouncerTx = findTransactionRequired(result.transactions, {
        from: sender,
        to: bouncer.address,
        body: originalBody,
      })
      const desc = bouncerTx.description
      if (desc.type !== 'generic' || desc.bouncePhase?.type !== 'ok') {
        throw new Error('Expected a rich bounce with enough funds')
      }
      const bounce = flattenTransaction(
        findTransactionRequired(result.transactions, {
          from: bouncer.address,
          to: sender,
          inMessageBounced: true,
        }),
      )
      expect(bounce.body?.beginParse().preloadUint(32)).toBe(RICH_BOUNCE_PREFIX)
      const realFee = desc.bouncePhase.messageFees + desc.bouncePhase.forwardFees

      expect(getterFee).toBe(tsFee)
      expect(getterFee).toBe(realFee)
    })
  })

  describe('only consumes gas (no outgoing messages other than response', () => {
    it('confirms the message and confirms with the remaining value', async () => {
      const receiver = await deployNoMessages(
        blockchain,
        deployer,
        router,
        noMsg.TestReceiver_Behavior.Accept,
      )
      const balanceBefore = await balanceOf(blockchain, receiver.address)

      const result = await receiver.sendReceiverCCIPReceiveV2(
        router.getSender(),
        gasLimit,
        ccipReceive(),
      )

      expect(result.transactions).toHaveTransaction({
        from: router.address,
        to: receiver.address,
        op: r.Receiver_CCIPReceiveV2.PREFIX,
        value: gasLimit,
        success: true,
      })
      // `validateAndConfirm` sends everything left of the inbound value to the Router.
      expect(result.transactions).toHaveTransaction({
        from: receiver.address,
        to: router.address,
        body: confirmationCell(),
        value: (value) => (value ?? 0n) >= RouterCosts.receiveConfirmOrBounce(),
        success: true,
      })
      // The receiver's own balance is not used to process the message.
      expect(balanceBefore).toBe(await balanceOf(blockchain, receiver.address))
    })

    it('consumes all gas under the limit and bounces Receiver_CCIPReceiveV2', async () => {
      const receiver = await deployNoMessages(
        blockchain,
        deployer,
        router,
        noMsg.TestReceiver_Behavior.ConsumeAllGas,
      )
      const balanceBefore = await balanceOf(blockchain, receiver.address)

      const ccipReceiveMsg = ccipReceive()
      const result = await receiver.sendReceiverCCIPReceiveV2(
        router.getSender(),
        gasLimit,
        ccipReceiveMsg,
      )

      expect(result.transactions).toHaveTransaction({
        from: router.address,
        to: receiver.address,
        success: false,
        aborted: true,
        exitCode: TVMError.ComputePhaseOutOfGas,
      })
      // The gas cap set by the library leaves the response value on the message, so the bounce can
      // fund the Router's `onCCIPReceiveBounced` (this is the bug the cap fixes).
      expect(result.transactions).toHaveTransaction({
        from: receiver.address,
        to: router.address,
        inMessageBounced: true,
        value: (value) => (value ?? 0n) >= ccipReceiveMsg.responseValue,
      })
      expect(balanceBefore).toBe(await balanceOf(blockchain, receiver.address))
    })
  })

  describe('sends messages other than confirmation', () => {
    async function deployTestReceiver({
      outMsgValue,
    }: {
      outMsgValue: bigint
    }): Promise<SandboxContract<outgoing.ExampleReceiverOutgoingValue>> {
      return await deployOutgoingValue(blockchain, deployer, router, outMsgValue)
    }

    const outMsgValue = toNano('0.01')
    // The smallest value that still leaves `responseValue` for the confirmation after the
    // business message and its gas/forward fees are paid.
    const responseThreshold = responseValue + outMsgValue + toNano('0.002')

    expect(DEFAULT_MIN_GASLIMIT).toBeGreaterThan(responseValue)

    const cases = [
      { name: 'protocol minimum', value: DEFAULT_MIN_GASLIMIT, outMsgValue, expectOutgoing: false },
      {
        name: 'business message leaves less than the response',
        value: responseThreshold - toNano('0.002'),
        outMsgValue,
        expectOutgoing: false,
      },
      { name: 'tight but passing', value: responseThreshold, outMsgValue, expectOutgoing: true },
      {
        name: 'funded',
        value: responseThreshold + toNano('0.1'),
        outMsgValue,
        expectOutgoing: true,
      },
      {
        name: 'business message exceeds the value',
        value: responseThreshold,
        outMsgValue: responseValue + toNano('1'),
        expectOutgoing: false,
      },
    ]

    it.each(cases)('$name', async ({ value, outMsgValue: businessValue, expectOutgoing }) => {
      const receiver = await deployTestReceiver({ outMsgValue: businessValue })
      const balanceBefore = await balanceOf(blockchain, receiver.address)

      const result = await receiver.sendReceiverCCIPReceiveV2(
        router.getSender(),
        value,
        ccipReceive(),
      )

      const response = findResponse(result, receiver.address, router.address)
      expect(response).toBeGreaterThanOrEqual(responseValue)
      if (expectOutgoing) {
        expect(result.transactions).toHaveTransaction({
          from: receiver.address,
          to: ZERO_ADDRESS,
          value: businessValue,
        })
      } else {
        expect(result.transactions).not.toHaveTransaction({
          from: receiver.address,
          to: ZERO_ADDRESS,
          value: businessValue,
        })
      }
      expectBalancePreserved(balanceBefore, await balanceOf(blockchain, receiver.address))
    })
  })

  describe('confirms with a fixed value', () => {
    const overspendValue = toNano('1')

    async function deployFixedValue({
      confirmValue = responseValue,
      behavior = fixedValue.TestReceiver_Behavior.Accept,
    }: {
      confirmValue?: bigint
      behavior?: fixedValue.TestReceiver_Behavior
    }) {
      const receiver = blockchain.openContract(
        fixedValue.ExampleReceiverFixedValue.fromStorage(
          {
            id: generateRandomContractId(),
            router: router.address,
            confirmValue,
            overspendValue,
            behavior,
          },
          { overrideContractCode: await contractCode.ccip.local('ExampleReceiver_FixedValue') },
        ),
      )
      await receiver.sendDeploy(deployer.getSender(), toNano('0.05'), { bounce: false })

      const state = await blockchain.getContract(receiver.address)
      expect(state.accountState?.type).toEqual('active')
      expect(state.balance).toBeGreaterThan(0n)
      return receiver
    }

    it.each([
      { label: 'the minimum response value', confirmValue: responseValue },
      { label: 'more than the response value', confirmValue: responseValue + toNano('0.01') },
    ])(
      'sends the confirmation first with $label, then forwards the remaining value',
      async ({ confirmValue }) => {
        const receiver = await deployFixedValue({ confirmValue })
        const balanceBefore = await balanceOf(blockchain, receiver.address)

        const result = await receiver.sendReceiverCCIPReceiveV2(
          router.getSender(),
          gasLimit,
          ccipReceive(),
        )

        // Actions run in the order they were queued: the response is funded before the receiver
        // spends what is left.
        const tx = findTransactionRequired(result.transactions, {
          from: router.address,
          to: receiver.address,
        })
        const outMessages = [...tx.outMessages.values()]
        expect(outMessages.map((msg) => msg.info.dest?.toString())).toEqual([
          router.address.toString(),
          ZERO_ADDRESS.toString(),
        ])

        // The confirmation attaches exactly `confirmValue`, not the whole inbound value, and it is
        // what the Router receives instead of a bounce.
        expect(result.transactions).toHaveTransaction({
          from: receiver.address,
          to: router.address,
          body: confirmationCell(),
          value: confirmValue,
          success: true,
        })
        expect(result.transactions).not.toHaveTransaction({
          from: receiver.address,
          to: router.address,
          inMessageBounced: true,
        })

        expectBalancePreserved(balanceBefore, await balanceOf(blockchain, receiver.address))
      },
    )

    it('rejects a confirmation below the response value and bounces the message', async () => {
      const receiver = await deployFixedValue({ confirmValue: responseValue - 1n })
      const balanceBefore = await balanceOf(blockchain, receiver.address)

      const result = await receiver.sendReceiverCCIPReceiveV2(
        router.getSender(),
        gasLimit,
        ccipReceive(),
      )

      expect(result.transactions).toHaveTransaction({
        from: router.address,
        to: receiver.address,
        success: false,
        aborted: true,
        exitCode: fixedValue.ExampleReceiverFixedValue.Errors['Receiver_Error.LowValue'],
      })
      // Even a rejected confirmation leaves the Router with a response: the bounce.
      expect(result.transactions).toHaveTransaction({
        from: receiver.address,
        to: router.address,
        inMessageBounced: true,
        value: (value) => (value ?? 0n) >= responseValue,
      })
      expect(result.transactions).not.toHaveTransaction({
        from: receiver.address,
        to: router.address,
        body: confirmationCell(),
      })

      expectBalancePreserved(balanceBefore, await balanceOf(blockchain, receiver.address))
    })

    it('rejects a value that does not cover the fixed value and the response fee', async () => {
      // The receiver demands the whole inbound value as its confirmation value, so nothing is left
      // to pay the forward fee of the response.
      const receiver = await deployFixedValue({ confirmValue: gasLimit })
      const balanceBefore = await balanceOf(blockchain, receiver.address)

      const result = await receiver.sendReceiverCCIPReceiveV2(
        router.getSender(),
        gasLimit,
        ccipReceive(),
      )

      expect(result.transactions).toHaveTransaction({
        from: router.address,
        to: receiver.address,
        success: false,
        aborted: true,
        exitCode: fixedValue.ExampleReceiverFixedValue.Errors['Receiver_Error.LowValue'],
      })
      // The message could not fund the fixed value, but the Router still gets enough back to run
      // its bounce handler.
      expect(result.transactions).toHaveTransaction({
        from: receiver.address,
        to: router.address,
        inMessageBounced: true,
        value: (value) => (value ?? 0n) >= responseValue,
      })
      expect(result.transactions).not.toHaveTransaction({
        from: receiver.address,
        to: router.address,
        body: confirmationCell(),
      })

      expectBalancePreserved(balanceBefore, await balanceOf(blockchain, receiver.address))
    })

    it('bounces with the response when the receiver runs out of gas', async () => {
      const receiver = await deployFixedValue({
        behavior: fixedValue.TestReceiver_Behavior.ConsumeAllGas,
      })
      const balanceBefore = await balanceOf(blockchain, receiver.address)

      const result = await receiver.sendReceiverCCIPReceiveV2(
        router.getSender(),
        gasLimit,
        ccipReceive(),
      )

      expect(result.transactions).toHaveTransaction({
        from: router.address,
        to: receiver.address,
        success: false,
        aborted: true,
        exitCode: TVMError.ComputePhaseOutOfGas,
      })
      // The gas cap keeps the response budget out of the compute phase, so the bounce can fund the
      // Router's `onCCIPReceiveBounced`.
      expect(result.transactions).toHaveTransaction({
        from: receiver.address,
        to: router.address,
        inMessageBounced: true,
        value: (value) => (value ?? 0n) >= responseValue,
      })
      expect(result.transactions).not.toHaveTransaction({
        from: receiver.address,
        to: router.address,
        body: confirmationCell(),
      })

      expectBalancePreserved(balanceBefore, await balanceOf(blockchain, receiver.address))
    })

    it('bounces instead of dropping the response when the receiver overspends after confirming', async () => {
      const receiver = await deployFixedValue({
        behavior: fixedValue.TestReceiver_Behavior.Overspend,
      })
      const balanceBefore = await balanceOf(blockchain, receiver.address)

      const result = await receiver.sendReceiverCCIPReceiveV2(
        router.getSender(),
        gasLimit,
        ccipReceive(),
      )

      // The confirmation was queued, but the action that spends more than the message carried
      // fails, so none of the actions are applied.
      const tx = findTransactionRequired(result.transactions, {
        from: router.address,
        to: receiver.address,
      })
      if (tx.description.type !== 'generic' || tx.description.computePhase.type !== 'vm') {
        throw new Error('Expected a generic transaction with a VM compute phase')
      }
      expect(tx.description.computePhase.success).toBe(true)
      expect(tx.description.actionPhase?.success).toBe(false)
      expect(result.transactions).not.toHaveTransaction({
        from: receiver.address,
        to: router.address,
        body: confirmationCell(),
      })

      expect(result.transactions).toHaveTransaction({
        from: receiver.address,
        to: router.address,
        inMessageBounced: true,
        value: (value) => (value ?? 0n) >= responseValue,
      })

      expectBalancePreserved(balanceBefore, await balanceOf(blockchain, receiver.address))
    })
  })
})
