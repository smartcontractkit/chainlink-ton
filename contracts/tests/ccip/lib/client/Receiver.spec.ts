import { Blockchain, SandboxContract, TreasuryContract, internal } from '@ton/sandbox'
import { Address, Cell, toNano } from '@ton/core'
import { findTransactionRequired, flattenTransaction } from '@ton/test-utils'

import { contractCode } from '../../../../testing/helpers/common/codeLoader'
import { messageForwardFee } from '../../../../testing/helpers/common/fees'
import { generateRandomContractId } from '../../../../testing/helpers/common/utils'
import { Costs as RouterCosts } from '../../../../testing/helpers/ccip/Router'
import { Costs as OffRampCosts } from '../../../../testing/helpers/ccip/OffRamp'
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

/**
 * Off-chain mirror of `buildConfirmationAndCalculateRequiredValue`.
 *
 * The confirmation is built with value 0 (the example receivers' confirmation options) and
 * `SEND_MODE_CARRY_ALL_BALANCE`; the bounce uses the compute-failed rich body.
 */
function requiredValueOffchain(
  blockchain: Blockchain,
  minAcceptanceValue: bigint,
  valueCoins: bigint,
): bigint {
  const bouncedMsgFwdFee = messageForwardFee(
    blockchain,
    buildRichBounceBody({
      originalBody: r.Receiver_CCIPReceiveV2.toCell(ccipReceive()),
      bouncedByPhase: RichBouncePhase.ComputeFailed,
      exitCode: 0,
      originalValue: valueCoins,
      computePhase: { gasUsed: 0, vmSteps: 0 },
    }),
    null,
  )
  const confirmationFwdFee = messageForwardFee(blockchain, confirmationCell(), null)
  return (
    minAcceptanceValue +
    (bouncedMsgFwdFee > confirmationFwdFee ? bouncedMsgFwdFee : confirmationFwdFee) +
    responseValue
  )
}

async function balanceOf(blockchain: Blockchain, address: Address): Promise<bigint> {
  return (await blockchain.getContract(address)).balance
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
  let functions: SandboxContract<receiverFunctions.ReceiverFunctions>

  // gas available for business logic of the receiver
  const availableGas = toNano('0.02')
  const gasLimit = responseValue + availableGas

  // Value required to be attached to Receiver_CCIPReceiveV2 for successful execution.
  // Mirrors the on-chain `buildConfirmationAndCalculateRequiredValue` off-chain. Starting from 1,
  // iterate `value = required(value)` until it stabilizes.
  function minGasLimit({ minAcceptanceValue }: { minAcceptanceValue: bigint }) {
    let value = 1n
    for (let i = 0; i < 32; i++) {
      const required = requiredValueOffchain(blockchain, minAcceptanceValue, value)
      if (required === value) {
        return value
      }
      value = required
    }
    throw new Error('minGasLimit did not stabilize')
  }

  beforeEach(async () => {
    blockchain = await Blockchain.create()
    blockchain.now = 1 // freze time to prevent storage fees
    deployer = await blockchain.treasury('deployer')
    router = await blockchain.treasury('router')
    functions = blockchain.openContract(
      receiverFunctions.ReceiverFunctions.fromStorage(
        {},
        { overrideContractCode: await contractCode.ccip.local('ReceiverFunctions') },
      ),
    )
    await functions.sendDeploy(deployer.getSender(), toNano('0.05'))
  })

  describe('estimateRichBounceFwdFee', () => {
    it('estimates the RichBounce forward fee exactly', async () => {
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

    it('sends its outgoing message when minAcceptanceValue accounts for all costs', async () => {
      const outMsgValue = toNano('0.01')
      // Value the receiver calculated for minAcceptanceValue
      const valueUsedByReceiverLogic = computePhaseGas + outMsgValue
      // The value attached to Receiver_CCIPReceiveV2
      const gasLimit = minGasLimit({
        minAcceptanceValue: valueUsedByReceiverLogic,
      })
      const receiver = await deployTestReceiver({
        minAcceptanceValue: valueUsedByReceiverLogic,
        outMsgValue,
      })
      const balanceBefore = await balanceOf(blockchain, receiver.address)

      const result = await receiver.sendReceiverCCIPReceiveV2(
        router.getSender(),
        gasLimit,
        ccipReceive(),
      )

      expect(result.transactions).toHaveTransaction({
        from: receiver.address,
        value: outMsgValue,
      })

      expect(result.transactions).toHaveTransaction({
        from: receiver.address,
        to: router.address,
        success: true,
        body: confirmationCell(),
        value: (value) => (value ?? 0n) >= OffRampCosts.receiveConfirmOrBounce,
      })
      expect(balanceBefore).toBe(await balanceOf(blockchain, receiver.address))
    })

    describe("bounces when the value doesn't cover the required costs", () => {
      interface TestCase {
        name: string
        outMsgValue: bigint
        // Value the receiver checks to cover all cost usage
        minAcceptanceValue: bigint
        exitCode: number
        gasLimit?: bigint
      }

      const cases: TestCase[] = [
        {
          name: "The gas limit doesn't cover for minAcceptanceValue",
          ...(() => {
            const outMsgValue = toNano('0.01')
            const minAcceptanceValue = outMsgValue + computePhaseGas
            return {
              outMsgValue,
              minAcceptanceValue,
              // gasLimit: minAcceptanceValue - 1n, // TODO use this when estimation is fixed
              gasLimit: responseValue + toNano('0.01') /*(gas consumed for validation)*/,
            }
          })(),
          exitCode: outgoing.ExampleReceiverOutgoingValue.Errors['Receiver_Error.LowValue'],
        },
        {
          name: 'The receiver forgets to account for computePhaseGas',
          ...(() => {
            const outMsgValue = toNano('0.01')
            return {
              outMsgValue,
              minAcceptanceValue: outMsgValue,
            }
          })(),
          exitCode: TVMError.ActionPhaseNotEnoughGRAMs,
        },
      ]
      it.each(cases)('$name', async (testCase) => {
        // The value attached to Receiver_CCIPReceiveV2
        const receiver = await deployTestReceiver({
          minAcceptanceValue: testCase.minAcceptanceValue,
          outMsgValue: testCase.outMsgValue,
        })
        const gasLimit =
          testCase.gasLimit ??
          minGasLimit({
            minAcceptanceValue: testCase.minAcceptanceValue,
          })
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
          exitCode: testCase.exitCode,
        })
        expect(result.transactions).toHaveTransaction({
          from: receiver.address,
          to: router.address,
          inMessageBounced: true,
          value: (value) => (value ?? 0n) >= ccipReceiveMsg.responseValue,
        })
      })
    })
  })
})
