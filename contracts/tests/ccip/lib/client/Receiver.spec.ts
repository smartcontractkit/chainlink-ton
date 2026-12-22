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
  minAcceptanceValue: bigint,
  outMsgValue: bigint,
) {
  const receiver = blockchain.openContract(
    outgoing.ExampleReceiverOutgoingValue.fromStorage(
      {
        id: generateRandomContractId(),
        router: router.address,
        minAcceptanceValue,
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

  // A comfortably funded value: response reserve + receiver costs + a fixed margin.
  function minGasLimit({ minAcceptanceValue }: { minAcceptanceValue: bigint }) {
    return responseValue + minAcceptanceValue + toNano('0.1')
  }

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
      // `forwardRemainingValue()` sends everything left of the inbound value to the Router.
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
    // gas available for business logic of the receiver
    const computePhaseGas = toNano('0.01')
    async function deployTestReceiver({
      minAcceptanceValue,
      outMsgValue,
    }: {
      minAcceptanceValue: bigint
      outMsgValue: bigint
    }): Promise<SandboxContract<outgoing.ExampleReceiverOutgoingValue>> {
      return await deployOutgoingValue(
        blockchain,
        deployer,
        router,
        minAcceptanceValue,
        outMsgValue,
      )
    }

    const outMsgValue = toNano('0.01')
    const correctMinAcceptanceValue = computePhaseGas + outMsgValue
    const correctThreshold = responseValue + correctMinAcceptanceValue

    describe('correct receiver', () => {
      expect(DEFAULT_MIN_GASLIMIT).toBeGreaterThan(responseValue)

      const cases = [
        { name: 'protocol minimum', value: DEFAULT_MIN_GASLIMIT, expectOutgoing: false },
        { name: 'below the receiver threshold', value: correctThreshold, expectOutgoing: false },
        {
          name: 'tight but passing',
          value: correctThreshold + toNano('0.001'),
          expectOutgoing: true,
        },
        {
          name: 'funded',
          value: minGasLimit({ minAcceptanceValue: correctMinAcceptanceValue }),
          expectOutgoing: true,
        },
      ]

      it.each(cases)('$name', async ({ value, expectOutgoing }) => {
        const receiver = await deployTestReceiver({
          minAcceptanceValue: correctMinAcceptanceValue,
          outMsgValue,
        })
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
            value: outMsgValue,
          })
        } else {
          expect(result.transactions).not.toHaveTransaction({
            from: receiver.address,
            to: ZERO_ADDRESS,
            value: outMsgValue,
          })
        }
        expectBalancePreserved(balanceBefore, await balanceOf(blockchain, receiver.address))
      })
    })

    describe('miscalculated minAcceptanceValue', () => {
      const cases = [
        {
          name: 'correct',
          minAcceptanceValue: correctMinAcceptanceValue,
          outMsgValue,
        },
        {
          name: 'forgets computePhaseGas but is covered by margin',
          minAcceptanceValue: outMsgValue,
          outMsgValue,
        },
        {
          name: 'under-declares minAcceptanceValue and sends enough outMsgValue that uses most of the TON',
          minAcceptanceValue: 0n,
          outMsgValue: responseValue + toNano('0.000176865'),
        },
        {
          name: 'outgoing message exceeds the value',
          ...(() => {
            const minAcceptanceValue = outMsgValue
            return {
              minAcceptanceValue,
              outMsgValue: responseValue + minAcceptanceValue + toNano('1'),
            }
          })(),
        },
      ]

      it.each(cases)('$name', async ({ minAcceptanceValue, outMsgValue: outgoingValue }) => {
        // Send a value that just passes value threshold verification to test the limit
        const value = responseValue + minAcceptanceValue + toNano('0.001')
        const receiver = await deployTestReceiver({
          minAcceptanceValue,
          outMsgValue: outgoingValue,
        })
        const balanceBefore = await balanceOf(blockchain, receiver.address)

        const result = await receiver.sendReceiverCCIPReceiveV2(
          router.getSender(),
          value,
          ccipReceive(),
        )

        const response = findResponse(result, receiver.address, router.address)
        expect(response).toBeGreaterThanOrEqual(responseValue)
        expectBalancePreserved(balanceBefore, await balanceOf(blockchain, receiver.address))
      })
    })
  })
})
