import {
  Blockchain,
  createShardAccount,
  SandboxContract,
  SendMessageResult,
  TreasuryContract,
} from '@ton/sandbox'
import { Address, beginCell, Cell, toNano } from '@ton/core'
import { ChainFamilySelectors, ChainSelectors } from '../../utils/Selectors'
import { crc32 } from 'zlib'

import * as coverage from '../../coverage/coverage'
import { contractCode } from '../../../testing/helpers/common/codeLoader'
import { errorCode, facilityId } from '../../../testing/helpers/common/wrapperUtils'
import { TVMError } from '../../utils/tvmErrors'
import EVM_ADDRESS from '../../utils/evmAddress'
import { FeeTokens } from '@chainlink/ton-ccip-contracts'

import { setup as ccipSendExecutor, sendDeployOnBlockchain, setup } from './SendExecutor.Setup'
import * as TypeAndVersionSpec from '../../lib/versioning/TypeAndVersionSpec'
import * as sx from '@chainlink/ton-ccip-contracts/bindings/CCIPSendExecutor'
import { Costs } from '../../../testing/helpers/ccip/Router'
import {
  FACILITY_NAME,
  CONTRACT_VERSION,
  FACILITY_ID,
  ERROR_CODE,
} from '../../../testing/helpers/ccip/CCIPSendExecutor'
import * as or from '@chainlink/ton-ccip-contracts/bindings/OnRamp'
import * as tp from '@chainlink/ton-ccip-contracts/bindings/pool/TokenPool'
import * as fq from '@chainlink/ton-ccip-contracts/bindings/FeeQuoter'
import * as dep from '../../../testing/helpers/lib/Deployable'
import * as bouncer from '../../../testing/helpers/mock/Bouncer'

/** A realistic admission for executor tests; the minter check is what these tests target. */
const TEST_ADMISSION = sx.TokenPool_AdmissionBudget.create({
  lockOrBurn: toNano('0.1'),
  releaseOrMint: toNano('0.05'),
})

describe('SendExecutor - TypeAndVersion Tests', () => {
  const currentVersionSpec = TypeAndVersionSpec.newInstance({
    type: FACILITY_NAME,
    version: CONTRACT_VERSION,
    deployContract: async (
      blockchain: Blockchain,
      deployer: SandboxContract<TreasuryContract>,
    ): Promise<SandboxContract<sx.CCIPSendExecutor>> => {
      const deployable = await ccipSendExecutor(blockchain, deployer)
      return sendDeployOnBlockchain(
        blockchain,
        deployer,
        deployable,
        undefined,
        deployer.address,
      ).then(({ sendExecutor }) => sendExecutor)
    },
  })
  currentVersionSpec.run([
    {
      code: 'CCIPSendExecutor',
      name: 'send_executor',
    },
  ])
})

describe('SendExecutor - Opcodes', () => {
  it('should match in opcodes', () => {
    expect(sx.CCIPSendExecutor_Execute.PREFIX).toBe(crc32('CCIPSendExecutor_Execute'))
  })
})

// Value that is sent by the user and should be enough to pay for fees and gas
const SentValue = toNano('5')
// Pushes fee + Router_Costs.CCIPSend over SentValue so the executor exits with InsufficientFunds.
const CCISendCost = toNano('3.0')
const FeeTokenAmount = toNano('0.1')
const AmountOfTokens = toNano('1')

describe('SendExecutor - Unit tests', () => {
  let blockchain: Blockchain
  let deployer: SandboxContract<TreasuryContract>
  let sender: SandboxContract<TreasuryContract>
  let deployable: SandboxContract<dep.ContractClient>
  let onrampSend: or.OnRamp_Send
  let routerMock: SandboxContract<TreasuryContract>
  let onRampMock: SandboxContract<TreasuryContract>
  let feeQuoterMock: SandboxContract<TreasuryContract>
  let tokenRegistryMock: SandboxContract<TreasuryContract>
  // onrampSend that carries a token transfer (non-empty tokenAmounts).
  let tokenOnrampSend: or.OnRamp_Send

  beforeAll(async () => {
    blockchain = await Blockchain.create()
    blockchain.now = 1 // Freze time

    if (process.env['COVERAGE'] === 'true') {
      blockchain.enableCoverage()
      blockchain.verbosity.print = false
      blockchain.verbosity.vmLogs = 'vm_logs_verbose'
    }

    deployer = await blockchain.treasury('deployer')
    onRampMock = await blockchain.treasury('onrampMock')
    routerMock = await blockchain.treasury('router')
    feeQuoterMock = await blockchain.treasury('feeQuoterMock')
    tokenRegistryMock = await blockchain.treasury('tokenRegistryMock')
    sender = await blockchain.treasury('sender')

    onrampSend = or.OnRamp_Send.create({
      msg: or.Router_CCIPSend.create({
        queryId: 1n,
        destChainSelector: ChainSelectors.testselectors.CHAINSEL_EVM_TEST_90000001,
        receiver: EVM_ADDRESS,
        data: [],
        tokenAmounts: [],
        feeToken: FeeTokens.native,
        extraArgs: or.GenericExtraArgsV2.create({
          gasLimit: null,
          allowOutOfOrderExecution: true,
        }),
      }),
      metadata: or.Metadata.create({
        sender: sender.address,
        value: SentValue,
      }),
    })

    tokenOnrampSend = or.OnRamp_Send.create({
      msg: {
        ...onrampSend.msg,
        tokenAmounts: [or.TokenAmount.create({ amount: AmountOfTokens, token: FeeTokens.native })],
      },
      metadata: or.Metadata.create({
        sender: sender.address,
        // Must comfortably exceed fee + Router_Costs.CCIPSend() so the executor proceeds to the
        // token-transfer path instead of exiting with InsufficientFunds.
        value: SentValue,
      }),
    })
  })

  beforeEach(async () => {
    deployable = await setup(blockchain, deployer)
  })

  const sendDeploy = async (
    selfMessage?: dep.Message,
  ): Promise<{
    sendExecutor: SandboxContract<sx.CCIPSendExecutor>
    result: SendMessageResult & {
      result: void
    }
  }> => {
    return await sendDeployOnBlockchain(
      blockchain,
      deployer,
      deployable,
      selfMessage,
      onRampMock.address,
    )
  }

  it('should match facility name and ID', async () => {
    const { sendExecutor } = await sendDeploy()
    const facilityIdVal = await sendExecutor.getFacilityId()
    expect(facilityIdVal).toBe(BigInt(FACILITY_ID))

    const [typeSlice] = await sendExecutor.getTypeAndVersion()
    expect(typeSlice.loadStringTail()).toBe(FACILITY_NAME)

    expect(FACILITY_ID).toEqual(facilityId(crc32(FACILITY_NAME)))
  })

  it('should match error code', async () => {
    const { sendExecutor } = await sendDeploy()

    const errorCodeVal = await sendExecutor.getErrorCode(0n)
    expect(errorCodeVal).toBe(BigInt(ERROR_CODE))

    expect(ERROR_CODE).toEqual(errorCode(crc32(FACILITY_NAME)))
  })

  // Deploys and runs the execute self-message. The executor payload can
  // optionally carry a token registry, and OnRamp_Send can carry a token transfer.
  async function afterExecute(opts?: {
    feeQuoterBouncer?: SandboxContract<bouncer.ContractClient>
    send?: or.OnRamp_Send
    tokenRegistry?: Address | null
  }): Promise<{
    sendExecutor: SandboxContract<sx.CCIPSendExecutor>
    result: SendMessageResult & {
      result: void
    }
  }> {
    const send = opts?.send ?? onrampSend
    const { sendExecutor, result } = await sendDeploy({
      value: Costs.executorExecute,
      body: sx.CCIPSendExecutor_Execute.toCell(
        sx.CCIPSendExecutor_Execute.create({
          onrampSend: send,
          config: sx.CCIPSendExecutor_Config.create({
            router: routerMock.address,
            feeQuoter: opts?.feeQuoterBouncer
              ? opts.feeQuoterBouncer.address
              : feeQuoterMock.address,
            tokenRegistry: opts?.tokenRegistry ?? null,
          }),
        }),
      ),
    })

    expect(result.transactions).toHaveTransaction({
      from: sendExecutor.address,
      to: sendExecutor.address,
      success: true,
      op: sx.CCIPSendExecutor_Execute.PREFIX,
      body(x) {
        if (!x) return false
        const msg = sx.CCIPSendExecutor_Execute.fromSlice(x.beginParse())
        return msg.onrampSend.metadata.sender.equals(sender.address)
      },
    })
    return { sendExecutor, result }
  }

  // Delivers the FeeQuoter validation reply and then simulates the OnRamp's
  // OnRamp_ExecutorFeeReserved confirmation, driving the executor past the fee
  // reservation step so tests can observe the post-reservation behavior. Works for
  // tokenless sends (no tokenRegistry) and token-transfer sends alike: every message
  // locks its fee on the OnRamp before continuing.
  async function afterFeeReserved(opts?: {
    send?: or.OnRamp_Send
    fee?: bigint
    tokenRegistry?: Address | null
  }): Promise<{
    sendExecutor: SandboxContract<sx.CCIPSendExecutor>
    result: SendMessageResult & {
      result: void
    }
  }> {
    const send = opts?.send ?? onrampSend
    const { sendExecutor } = await afterExecute({
      send,
      tokenRegistry: opts?.tokenRegistry,
    })

    const fee = opts?.fee ?? FeeTokenAmount
    const onrampBalanceBefore = (await blockchain.getContract(onRampMock.address)).balance

    const validatedResult = await sendExecutor.sendFeeQuoterMessageValidated(
      feeQuoterMock.getSender(),
      toNano('0.3'),
      sx.FeeQuoter_MessageValidated.create({
        fee: sx.Fee.create({
          feeTokenAmount: fee,
          feeValueJuels: toNano('0.1'),
        }),
        destOverheads: opts?.tokenRegistry
          ? [
              sx.FeeQuoter_DestOverhead.create({
                destGasOverhead: 90_000n,
                destBytesOverhead: 0n,
              }),
            ]
          : [],
        chainFamilySelector: ChainFamilySelectors.evm,
        msg: send.msg,
        context: Cell.EMPTY,
      }),
    )

    // The executor must have asked the OnRamp to reserve the validated fee.
    expect(validatedResult.transactions).toHaveTransaction({
      from: sendExecutor.address,
      to: onRampMock.address,
      success: true,
      op: or.OnRamp_ExecutorReserveFee.PREFIX,
      body(x) {
        if (!x) return false
        const reserveFee = or.OnRamp_ExecutorReserveFee.fromSlice(x.beginParse())
        return reserveFee.fee === fee
      },
    })

    // The OnRamp must have received the fee: the balance grows by at least the fee
    // amount (the mock keeps the reservation roundtrip gas on top; the exact
    // fee-only delta is asserted against the real OnRamp in the e2e tests).
    const onrampBalanceAfterValidation = (await blockchain.getContract(onRampMock.address)).balance
    expect(onrampBalanceAfterValidation).toBeGreaterThanOrEqual(onrampBalanceBefore + fee)

    const reservedResult = await sendExecutor.sendOnRampExecutorFeeReserved(
      onRampMock.getSender(),
      toNano('0.05'),
      {
        executorId: 0n,
      },
    )

    expect(reservedResult.transactions).toHaveTransaction({
      from: onRampMock.address,
      to: sendExecutor.address,
      success: true,
      op: or.OnRamp_ExecutorFeeReserved.PREFIX,
    })

    return { sendExecutor, result: reservedResult }
  }

  it('should handle execute from self', async () => {
    const { sendExecutor, result } = await afterExecute()

    expect(result.transactions).toHaveTransaction({
      from: sendExecutor.address,
      to: feeQuoterMock.address,
      success: true,
      op: fq.FeeQuoter_GetValidatedFee.PREFIX,
    })
  })

  it('should throw execute from non-self', async () => {
    const { sendExecutor, result } = await sendDeploy()

    const execResult = await sendExecutor.sendCCIPSendExecutorExecute(
      sender.getSender(),
      toNano('1'),
      {
        onrampSend,
        config: sx.CCIPSendExecutor_Config.create({
          router: routerMock.address,
          feeQuoter: feeQuoterMock.address,
          tokenRegistry: null,
        }),
      },
    )

    expect(execResult.transactions).toHaveTransaction({
      from: sender.address,
      to: sendExecutor.address,
      success: false,
      exitCode: sx.CCIPSendExecutor.Errors['CCIPSendExecutor_Error.Unauthorized'],
    })
  })

  it('should throw on execute after execute', async () => {
    const { sendExecutor } = await afterExecute()

    const execResult = await sendExecutor.sendCCIPSendExecutorExecute(
      deployer.getSender(),
      toNano('1'),
      {
        onrampSend,
        config: sx.CCIPSendExecutor_Config.create({
          router: routerMock.address,
          feeQuoter: feeQuoterMock.address,
          tokenRegistry: null,
        }),
      },
    )

    expect(execResult.transactions).toHaveTransaction({
      from: deployer.address,
      to: sendExecutor.address,
      success: false,
      exitCode: 9, // Tries to load different state
    })
  })

  it('should throw execute from non-self with tokenRegistry payload', async () => {
    const { sendExecutor, result } = await sendDeploy()

    const execResult = await sendExecutor.sendCCIPSendExecutorExecute(
      sender.getSender(),
      toNano('1'),
      {
        onrampSend,
        config: sx.CCIPSendExecutor_Config.create({
          router: routerMock.address,
          feeQuoter: feeQuoterMock.address,
          tokenRegistry: null,
        }),
      },
    )

    expect(execResult.transactions).toHaveTransaction({
      from: sender.address,
      to: sendExecutor.address,
      success: false,
      exitCode: sx.CCIPSendExecutor.Errors['CCIPSendExecutor_Error.Unauthorized'],
    })
  })

  it('should throw on execute after execute with tokenRegistry payload', async () => {
    const { sendExecutor } = await afterExecute()

    const execResult = await sendExecutor.sendCCIPSendExecutorExecute(
      deployer.getSender(),
      toNano('1'),
      {
        onrampSend,
        config: sx.CCIPSendExecutor_Config.create({
          router: routerMock.address,
          feeQuoter: feeQuoterMock.address,
          tokenRegistry: null,
        }),
      },
    )
    expect(execResult.transactions).toHaveTransaction({
      from: deployer.address,
      to: sendExecutor.address,
      success: false,
      exitCode: 9, // Tries to load different state
    })
  })

  it('should handle execute from self with a tokenRegistry in the config', async () => {
    const { sendExecutor, result } = await afterExecute({
      tokenRegistry: tokenRegistryMock.address,
    })

    expect(result.transactions).toHaveTransaction({
      from: sendExecutor.address,
      to: feeQuoterMock.address,
      success: true,
      op: fq.FeeQuoter_GetValidatedFee.PREFIX,
    })
  })

  it('should handle execute from self without a tokenRegistry in the config', async () => {
    const { sendExecutor, result } = await afterExecute()

    expect(result.transactions).toHaveTransaction({
      from: sendExecutor.address,
      to: feeQuoterMock.address,
      success: true,
      op: fq.FeeQuoter_GetValidatedFee.PREFIX,
    })
  })

  // Sends a validated-fee response for the token-transfer send, with the given
  // destOverheads list, against a config that carries a tokenRegistry.
  async function sendValidatedTokenFee(destOverheads: bigint[][] | null = [[90_000n, 32n]]) {
    const { sendExecutor } = await afterExecute({
      send: tokenOnrampSend,
      tokenRegistry: tokenRegistryMock.address,
    })

    const result = await sendExecutor.sendFeeQuoterMessageValidated(
      feeQuoterMock.getSender(),
      toNano('0.3'),
      sx.FeeQuoter_MessageValidated.create({
        fee: sx.Fee.create({ feeTokenAmount: FeeTokenAmount, feeValueJuels: toNano('0.1') }),
        destOverheads:
          destOverheads?.map(([destGasOverhead, destBytesOverhead]) =>
            sx.FeeQuoter_DestOverhead.create({ destGasOverhead, destBytesOverhead }),
          ) ?? null,
        chainFamilySelector: ChainFamilySelectors.evm,
        msg: tokenOnrampSend.msg,
      }),
    )
    return { sendExecutor, result }
  }

  it('should query the tokenRegistry from the config on validated fee for a token transfer', async () => {
    // The executor config carries tokenRegistry:
    // on a successful fee validation the executor must query that tokenRegistry.
    const { sendExecutor, result } = await sendValidatedTokenFee()

    // The executor must first ask the OnRamp to reserve the validated fee.
    expect(result.transactions).toHaveTransaction({
      from: sendExecutor.address,
      to: onRampMock.address,
      success: true,
      op: or.OnRamp_ExecutorReserveFee.PREFIX,
      body(x) {
        if (!x) return false
        const reserveFee = or.OnRamp_ExecutorReserveFee.fromSlice(x.beginParse())
        return reserveFee.fee === FeeTokenAmount
      },
    })

    // The tokenRegistry is only queried after the OnRamp confirms the reservation.
    const reservedResult = await sendExecutor.sendOnRampExecutorFeeReserved(
      onRampMock.getSender(),
      toNano('0.05'),
      {
        executorId: 0n,
      },
    )

    // The query must be addressed to the tokenRegistry from the config.
    expect(reservedResult.transactions).toHaveTransaction({
      from: sendExecutor.address,
      to: tokenRegistryMock.address,
      success: true,
    })
    // And it must NOT have already finished the send back to the OnRamp.
    expect(reservedResult.transactions).not.toHaveTransaction({
      from: sendExecutor.address,
      to: onRampMock.address,
      op: or.OnRamp_ExecutorFinishedSuccessfully.PREFIX,
    })
  })

  // A token transfer needs exactly one destOverheads entry: the gas value is encoded into
  // the emitted transfer's destExecData, the bytes value is relayed to the OnRamp to bound
  // the pool's destPoolData. null, an empty list and multiple entries are all ambiguous, so
  // each must be rejected with InvalidValidatedFee before the tokenRegistry is queried (and
  // before any lock/burn is requested).
  async function expectTokenFeeRejected(destOverheads: bigint[][] | null = [[90_000n, 32n]]) {
    const { sendExecutor, result } = await sendValidatedTokenFee(destOverheads)

    expect(result.transactions).toHaveTransaction({
      from: sendExecutor.address,
      to: onRampMock.address,
      success: true,
      op: or.OnRamp_ExecutorFinishedWithError.PREFIX,
      body(x) {
        if (!x) return false
        const finished = or.OnRamp_ExecutorFinishedWithError.fromSlice(x.beginParse())
        return (
          finished.errorCode ===
          BigInt(sx.CCIPSendExecutor.Errors['CCIPSendExecutor_Error.InvalidValidatedFee'])
        )
      },
    })
    // Rejected before querying the tokenRegistry.
    expect(result.transactions).not.toHaveTransaction({
      from: sendExecutor.address,
      to: tokenRegistryMock.address,
    })
  }

  it('should reject a null destOverheads list for a token transfer', async () => {
    await expectTokenFeeRejected(null)
  })

  it('should reject an empty destOverheads list for a token transfer', async () => {
    await expectTokenFeeRejected([])
  })

  it('should reject multiple destOverheads for a token transfer', async () => {
    await expectTokenFeeRejected([
      [90_000n, 32n],
      [91_000n, 33n],
    ])
  })

  it('should exit successfully on validated fee without a token transfer or tokenRegistry', async () => {
    // A config without a tokenRegistry and a message without token transfers behaves like the
    // plain messaging flow: the fee is still locked on the OnRamp first, then it finishes
    // successfully without touching any registry.
    const { sendExecutor, result } = await afterFeeReserved()

    expect(result.transactions).toHaveTransaction({
      from: sendExecutor.address,
      to: onRampMock.address,
      success: true,
      op: or.OnRamp_ExecutorFinishedSuccessfully.PREFIX,
      inMessageBounceable: false,
      body(x) {
        if (!x) return false
        const finished = or.OnRamp_ExecutorFinishedSuccessfully.fromSlice(x.beginParse())
        return finished.fee.feeTokenAmount === toNano('0.1')
      },
    })
  })

  it('should exit successfully on message validated from feeQuoter after execute if fee is lower than incoming value', async () => {
    const { sendExecutor, result } = await afterFeeReserved()

    expect(result.transactions).toHaveTransaction({
      from: sendExecutor.address,
      to: onRampMock.address,
      success: true,
      op: or.OnRamp_ExecutorFinishedSuccessfully.PREFIX,
      body(x) {
        if (!x) return false
        const executorFinishedSuccessfully = or.OnRamp_ExecutorFinishedSuccessfully.fromSlice(
          x.beginParse(),
        )
        return (
          executorFinishedSuccessfully.executorId === 0n &&
          executorFinishedSuccessfully.fee.feeTokenAmount === toNano('0.1') &&
          executorFinishedSuccessfully.fee.feeValueJuels === toNano('0.1')
        )
      },
    })
  })

  it('should exit with error on message validated from feeQuoter after execute if fee is higher than incoming value', async () => {
    const { sendExecutor } = await afterExecute()

    const result = await sendExecutor.sendFeeQuoterMessageValidated(
      feeQuoterMock.getSender(),
      toNano('0.3'),
      sx.FeeQuoter_MessageValidated.create({
        fee: sx.Fee.create({
          feeTokenAmount: onrampSend.metadata.value + CCISendCost,
          feeValueJuels: toNano('0.1'),
        }),
        destOverheads: [],
        chainFamilySelector: ChainFamilySelectors.evm,
        msg: onrampSend.msg,
      }),
    )

    expect(result.transactions).toHaveTransaction({
      from: sendExecutor.address,
      to: onRampMock.address,
      success: true,
      op: or.OnRamp_ExecutorFinishedWithError.PREFIX,
      body(x) {
        if (!x) return false
        const executorFinishedWithError = or.OnRamp_ExecutorFinishedWithError.fromSlice(
          x.beginParse(),
        )
        return (
          executorFinishedWithError.errorCode ===
          BigInt(sx.CCIPSendExecutor.Errors['CCIPSendExecutor_Error.InsufficientFunds'])
        )
      },
    })
  })

  it('should throw on message validated from non-feeQuoter after execute', async () => {
    const { sendExecutor } = await afterExecute()

    const result = await sendExecutor.sendFeeQuoterMessageValidated(
      deployer.getSender(),
      toNano('0.3'),
      sx.FeeQuoter_MessageValidated.create({
        fee: sx.Fee.create({
          feeTokenAmount: onrampSend.metadata.value + CCISendCost,
          feeValueJuels: toNano('0.1'),
        }),
        destOverheads: [],
        chainFamilySelector: ChainFamilySelectors.evm,
        msg: onrampSend.msg,
      }),
    )

    expect(result.transactions).toHaveTransaction({
      from: deployer.address,
      to: sendExecutor.address,
      success: false,
      exitCode: sx.CCIPSendExecutor.Errors['CCIPSendExecutor_Error.Unauthorized'],
    })
  })

  it('should throw on message validated from feeQuoter before execute', async () => {
    const { sendExecutor } = await sendDeploy()

    const result = await sendExecutor.sendFeeQuoterMessageValidated(
      deployer.getSender(), // TODO[REFACTOR]: Should be feeQuoterMock?
      toNano('0.3'),
      sx.FeeQuoter_MessageValidated.create({
        fee: sx.Fee.create({
          feeTokenAmount: onrampSend.metadata.value + CCISendCost,
          feeValueJuels: toNano('0.1'),
        }),
        destOverheads: [],
        chainFamilySelector: ChainFamilySelectors.evm,
        msg: onrampSend.msg,
      }),
    )

    expect(result.transactions).toHaveTransaction({
      from: deployer.address,
      to: sendExecutor.address,
      success: false,
      exitCode: 63, // Tries to load different message
    })
  })

  it('should exit with error on message validation failed from feeQuoter after execute', async () => {
    const { sendExecutor } = await afterExecute()

    const result = await sendExecutor.sendFeeQuoterMessageValidationFailed(
      feeQuoterMock.getSender(),
      toNano('0.3'),
      sx.FeeQuoter_MessageValidationFailed.create({
        errorCode: 42n,
        msg: onrampSend.msg,
      }),
    )

    expect(result.transactions).toHaveTransaction({
      from: sendExecutor.address,
      to: onRampMock.address,
      success: true,
      op: or.OnRamp_ExecutorFinishedWithError.PREFIX,
      body(x) {
        if (!x) return false
        const executorFinishedWithError = or.OnRamp_ExecutorFinishedWithError.fromSlice(
          x.beginParse(),
        )
        return (
          executorFinishedWithError.executorId === 0n && executorFinishedWithError.errorCode === 42n
        )
      },
    })
  })

  function errorExpecter(sendExecutor: SandboxContract<sx.CCIPSendExecutor>) {
    return async function expectError(
      sendMessage: () => Promise<
        SendMessageResult & {
          result: void
        }
      >,
    ) {
      const result = await sendMessage()
      expect(result.transactions).toHaveTransaction({
        to: sendExecutor.address,
        success: false,
        exitCode: sx.CCIPSendExecutor.Errors['CCIPSendExecutor_Error.StateNotExpected'],
      })
    }
  }

  it('should throw on validation message after successful exit', async () => {
    // The send has no token transfers: the executor still locks the fee on the
    // OnRamp first, then finalizes without any token work.
    const { sendExecutor, result } = await afterFeeReserved()

    expect(result.transactions).toHaveTransaction({
      from: sendExecutor.address,
      to: onRampMock.address,
      success: true,
      op: or.OnRamp_ExecutorFinishedSuccessfully.PREFIX,
    })

    const expectError = errorExpecter(sendExecutor)

    await expectError(() =>
      sendExecutor.sendFeeQuoterMessageValidated(
        feeQuoterMock.getSender(),
        toNano('0.3'),
        sx.FeeQuoter_MessageValidated.create({
          fee: sx.Fee.create({ feeTokenAmount: FeeTokenAmount, feeValueJuels: toNano('0.1') }),
          destOverheads: [],
          chainFamilySelector: ChainFamilySelectors.evm,
          msg: onrampSend.msg,
        }),
      ),
    )

    await expectError(() =>
      sendExecutor.sendFeeQuoterMessageValidationFailed(
        feeQuoterMock.getSender(),
        toNano('0.3'),
        sx.FeeQuoter_MessageValidationFailed.create({
          errorCode: 42n,
          msg: onrampSend.msg,
        }),
      ),
    )
  })

  it('should throw on validation message after error exit', async () => {
    const { sendExecutor } = await afterExecute()
    const result = await sendExecutor.sendFeeQuoterMessageValidated(
      feeQuoterMock.getSender(),
      toNano('0.3'),
      sx.FeeQuoter_MessageValidated.create({
        fee: sx.Fee.create({
          feeTokenAmount: onrampSend.metadata.value + CCISendCost,
          feeValueJuels: toNano('0.1'),
        }),
        destOverheads: [],
        chainFamilySelector: ChainFamilySelectors.evm,
        msg: onrampSend.msg,
      }),
    )
    expect(result.transactions).toHaveTransaction({
      from: sendExecutor.address,
      to: onRampMock.address,
      success: true,
      op: or.OnRamp_ExecutorFinishedWithError.PREFIX,
    })

    const expectError = errorExpecter(sendExecutor)

    await expectError(() =>
      sendExecutor.sendFeeQuoterMessageValidated(
        feeQuoterMock.getSender(),
        toNano('0.3'),
        sx.FeeQuoter_MessageValidated.create({
          fee: sx.Fee.create({ feeTokenAmount: FeeTokenAmount, feeValueJuels: toNano('0.1') }),
          destOverheads: [],
          chainFamilySelector: ChainFamilySelectors.evm,
          msg: onrampSend.msg,
        }),
      ),
    )

    await expectError(() =>
      sendExecutor.sendFeeQuoterMessageValidationFailed(
        feeQuoterMock.getSender(),
        toNano('0.3'),
        sx.FeeQuoter_MessageValidationFailed.create({
          errorCode: 42n,
          msg: onrampSend.msg,
        }),
      ),
    )
  })

  it('should handle bounced getValidatedFee', async () => {
    const feeQuoterBouncer = blockchain.openContract(
      bouncer.ContractClient.createFromConfig(await contractCode.ccip.local('tests.mock.Bouncer')),
    )
    {
      const result = await feeQuoterBouncer.sendDeploy(deployer.getSender(), toNano('0.05'))

      expect(result.transactions).toHaveTransaction({
        from: deployer.address,
        to: feeQuoterBouncer.address,
        deploy: true,
        success: false,
      })
    }

    const { sendExecutor, result } = await afterExecute({ feeQuoterBouncer })

    expect(result.transactions).toHaveTransaction({
      from: feeQuoterBouncer.address,
      to: sendExecutor.address,
      success: true,
      op: 0xfffffffe,
    })

    expect(result.transactions).toHaveTransaction({
      from: sendExecutor.address,
      to: onRampMock.address,
      success: true,
      op: or.OnRamp_ExecutorFinishedWithError.PREFIX,
      body(x) {
        if (!x) return false
        const executorFinishedWithError = or.OnRamp_ExecutorFinishedWithError.fromSlice(
          x.beginParse(),
        )
        return (
          executorFinishedWithError.executorId === 0n &&
          executorFinishedWithError.errorCode ===
            BigInt(sx.CCIPSendExecutor.Errors['CCIPSendExecutor_Error.FeeQuoterBounce'])
        )
      },
    })
  })

  it('should request the fee reservation from the onramp on validated fee', async () => {
    const { sendExecutor } = await afterExecute({ send: tokenOnrampSend })

    const result = await sendExecutor.sendFeeQuoterMessageValidated(
      feeQuoterMock.getSender(),
      toNano('0.3'),
      sx.FeeQuoter_MessageValidated.create({
        fee: sx.Fee.create({ feeTokenAmount: FeeTokenAmount, feeValueJuels: toNano('0.1') }),
        destOverheads: [
          sx.FeeQuoter_DestOverhead.create({ destGasOverhead: 90_000n, destBytesOverhead: 0n }),
        ],
        chainFamilySelector: ChainFamilySelectors.evm,
        msg: tokenOnrampSend.msg,
        context: Cell.EMPTY,
      }),
    )

    // The reservation request carries the validated fee and enough value to
    // cover the fee plus the reservation roundtrip costs.
    expect(result.transactions).toHaveTransaction({
      from: sendExecutor.address,
      to: onRampMock.address,
      success: true,
      op: or.OnRamp_ExecutorReserveFee.PREFIX,
      value(x) {
        if (!x) return false
        return x > FeeTokenAmount
      },
      body(x) {
        if (!x) return false
        const reserveFee = or.OnRamp_ExecutorReserveFee.fromSlice(x.beginParse())
        return reserveFee.executorId === 0n && reserveFee.fee === FeeTokenAmount
      },
    })

    // The executor must not finish before the reservation is confirmed.
    expect(result.transactions).not.toHaveTransaction({
      from: sendExecutor.address,
      to: onRampMock.address,
      op: or.OnRamp_ExecutorFinishedSuccessfully.PREFIX,
    })
  })

  it('should throw on fee reserved from non-onramp', async () => {
    const { sendExecutor } = await afterExecute({ send: tokenOnrampSend })

    // First move the executor into the OnGoingFeeReservation state.
    await sendExecutor.sendFeeQuoterMessageValidated(
      feeQuoterMock.getSender(),
      toNano('0.3'),
      sx.FeeQuoter_MessageValidated.create({
        fee: sx.Fee.create({ feeTokenAmount: FeeTokenAmount, feeValueJuels: toNano('0.1') }),
        destOverheads: [
          sx.FeeQuoter_DestOverhead.create({ destGasOverhead: 90_000n, destBytesOverhead: 0n }),
        ],
        chainFamilySelector: ChainFamilySelectors.evm,
        msg: tokenOnrampSend.msg,
        context: Cell.EMPTY,
      }),
    )

    const result = await sendExecutor.sendOnRampExecutorFeeReserved(
      deployer.getSender(), // not the onramp
      toNano('0.05'),
      {
        executorId: 0n,
      },
    )

    expect(result.transactions).toHaveTransaction({
      from: deployer.address,
      to: sendExecutor.address,
      success: false,
      exitCode: sx.CCIPSendExecutor.Errors['CCIPSendExecutor_Error.Unauthorized'],
    })
  })

  it('should throw on fee reserved with incorrect executorId', async () => {
    const { sendExecutor } = await afterExecute({ send: tokenOnrampSend })

    // First move the executor into the OnGoingFeeReservation state.
    await sendExecutor.sendFeeQuoterMessageValidated(
      feeQuoterMock.getSender(),
      toNano('0.3'),
      sx.FeeQuoter_MessageValidated.create({
        fee: sx.Fee.create({ feeTokenAmount: FeeTokenAmount, feeValueJuels: toNano('0.1') }),
        destOverheads: [
          sx.FeeQuoter_DestOverhead.create({ destGasOverhead: 90_000n, destBytesOverhead: 0n }),
        ],
        chainFamilySelector: ChainFamilySelectors.evm,
        msg: tokenOnrampSend.msg,
        context: Cell.EMPTY,
      }),
    )

    const result = await sendExecutor.sendOnRampExecutorFeeReserved(
      onRampMock.getSender(),
      toNano('0.05'),
      {
        executorId: 1n, // incorrect ID
      },
    )

    expect(result.transactions).toHaveTransaction({
      from: onRampMock.address,
      to: sendExecutor.address,
      success: false,
      exitCode: sx.CCIPSendExecutor.Errors['CCIPSendExecutor_Error.Unauthorized'],
    })
  })

  it('should throw on fee reserved before validated fee', async () => {
    const { sendExecutor } = await afterExecute()

    // The executor is still in OnGoingFeeValidation: the confirmation cannot be
    // accepted yet.
    const result = await sendExecutor.sendOnRampExecutorFeeReserved(
      onRampMock.getSender(),
      toNano('0.05'),
      {
        executorId: 0n,
      },
    )

    expect(result.transactions).toHaveTransaction({
      from: onRampMock.address,
      to: sendExecutor.address,
      success: false,
      exitCode: sx.CCIPSendExecutor.Errors['CCIPSendExecutor_Error.StateNotExpected'],
    })
  })

  it('should exit with error and no refund when the fee reservation bounces', async () => {
    // An onramp mock that bounces everything: the reservation request bounces
    // before being accepted, so no fee was ever charged.
    const onrampBouncer = await blockchain.openContract(
      bouncer.ContractClient.createFromConfig(await contractCode.ccip.local('tests.mock.Bouncer')),
    )
    // The bouncer's address is deterministic, so it may already be deployed by
    // an earlier test in this suite; (re)sending the deploy message is harmless.
    await onrampBouncer.sendDeploy(deployer.getSender(), toNano('0.05'))

    // Deploy a fresh executor bound to the bouncing onramp (the executor's
    // onramp address comes from its initial data).
    const deployable = await setup(blockchain, deployer)
    const { sendExecutor: bouncerExecutor } = await sendDeployOnBlockchain(
      blockchain,
      deployer,
      deployable,
      {
        value: Costs.executorExecute,
        body: sx.CCIPSendExecutor_Execute.toCell(
          sx.CCIPSendExecutor_Execute.create({
            onrampSend: tokenOnrampSend,
            config: sx.CCIPSendExecutor_Config.create({
              router: routerMock.address,
              feeQuoter: feeQuoterMock.address,
              tokenRegistry: null,
            }),
          }),
        ),
      },
      onrampBouncer.address,
    )

    const result = await bouncerExecutor.sendFeeQuoterMessageValidated(
      feeQuoterMock.getSender(),
      toNano('0.3'),
      sx.FeeQuoter_MessageValidated.create({
        fee: sx.Fee.create({ feeTokenAmount: FeeTokenAmount, feeValueJuels: toNano('0.1') }),
        destOverheads: [
          sx.FeeQuoter_DestOverhead.create({ destGasOverhead: 90_000n, destBytesOverhead: 0n }),
        ],
        chainFamilySelector: ChainFamilySelectors.evm,
        msg: tokenOnrampSend.msg,
        context: Cell.EMPTY,
      }),
    )

    // The reservation request bounced back to the executor.
    expect(result.transactions).toHaveTransaction({
      from: onrampBouncer.address,
      to: bouncerExecutor.address,
      success: true,
      op: 0xfffffffe,
    })

    // The executor exits with the reservation bounce error and no refund: the
    // fee was never reserved because the request bounced. The bouncer throws
    // on every message, so the delivery itself fails; only the outgoing body
    // is asserted.
    expect(result.transactions).toHaveTransaction({
      from: bouncerExecutor.address,
      to: onrampBouncer.address,
      op: or.OnRamp_ExecutorFinishedWithError.PREFIX,
      body(x) {
        if (!x) return false
        const executorFinishedWithError = or.OnRamp_ExecutorFinishedWithError.fromSlice(
          x.beginParse(),
        )
        return (
          executorFinishedWithError.executorId === 0n &&
          executorFinishedWithError.errorCode ===
            BigInt(
              sx.CCIPSendExecutor.Errors['CCIPSendExecutor_Error.OnRampFeeReservationBounce'],
            ) &&
          executorFinishedWithError.refund === 0n
        )
      },
    })
  })

  it('should exit with error and refund the charged fee when the token registry bounces', async () => {
    // A token registry that bounces everything: the GetTokenInfo query sent
    // after the fee reservation bounces back, so the executor must finalize
    // with an error and refund the fee already reserved on the OnRamp.
    const registryBouncer = blockchain.openContract(
      bouncer.ContractClient.createFromConfig(await contractCode.ccip.local('tests.mock.Bouncer')),
    )
    // The bouncer's address is deterministic, so it may already be deployed by
    // an earlier test in this suite; (re)sending the deploy message is harmless.
    await registryBouncer.sendDeploy(deployer.getSender(), toNano('0.05'))

    const { sendExecutor, result } = await afterFeeReserved({
      send: tokenOnrampSend,
      tokenRegistry: registryBouncer.address,
    })

    // The registry query bounced back to the executor.
    expect(result.transactions).toHaveTransaction({
      from: registryBouncer.address,
      to: sendExecutor.address,
      success: true,
      op: 0xfffffffe,
    })

    // The executor finalizes with the registry bounce error and refunds the fee.
    expect(result.transactions).toHaveTransaction({
      from: sendExecutor.address,
      to: onRampMock.address,
      op: or.OnRamp_ExecutorFinishedWithError.PREFIX,
      body(x) {
        if (!x) return false
        const executorFinishedWithError = or.OnRamp_ExecutorFinishedWithError.fromSlice(
          x.beginParse(),
        )
        return (
          executorFinishedWithError.executorId === 0n &&
          executorFinishedWithError.errorCode ===
            BigInt(sx.CCIPSendExecutor.Errors['CCIPSendExecutor_Error.TokenRegistryBounce']) &&
          executorFinishedWithError.refund === FeeTokenAmount
        )
      },
    })
  })

  it('should exit with error and refund the charged fee when the token is not enabled', async () => {
    // The token registry reports no pool for the token: the executor exits with
    // TokenNotEnabled and refunds the fee that was already reserved on the OnRamp.
    const { sendExecutor } = await afterFeeReserved({
      send: tokenOnrampSend,
      tokenRegistry: tokenRegistryMock.address,
    })

    const result = await sendExecutor.sendTokenAdminRegistryTokenInfo(
      tokenRegistryMock.getSender(),
      toNano('0.3'),
      {
        queryId: 0n,
        token: FeeTokens.native,
        version: 0n,
        poolInfo: null, // token not enabled
      },
    )

    expect(result.transactions).toHaveTransaction({
      from: sendExecutor.address,
      to: onRampMock.address,
      success: true,
      op: or.OnRamp_ExecutorFinishedWithError.PREFIX,
      body(x) {
        if (!x) return false
        const executorFinishedWithError = or.OnRamp_ExecutorFinishedWithError.fromSlice(
          x.beginParse(),
        )
        return (
          executorFinishedWithError.executorId === 0n &&
          executorFinishedWithError.errorCode ===
            BigInt(sx.CCIPSendExecutor.Errors['CCIPSendExecutor_Error.TokenNotEnabled']) &&
          executorFinishedWithError.refund === FeeTokenAmount
        )
      },
    })
  })

  // Drives a token transfer to the lock-or-burn request: the registry reports a pool, so the
  // executor asks the OnRamp to lock or burn and waits in the TokenPool_LockOrBurn state.
  async function afterLockOrBurnRequested(): Promise<{
    sendExecutor: SandboxContract<sx.CCIPSendExecutor>
    tokenPool: Address
    tokenPoolMock: SandboxContract<TreasuryContract>
  }> {
    const { sendExecutor } = await afterFeeReserved({
      send: tokenOnrampSend,
      tokenRegistry: tokenRegistryMock.address,
    })
    const tokenPoolMock = await blockchain.treasury('tokenPoolMock')
    const tokenPool = tokenPoolMock.address
    const result = await sendExecutor.sendTokenAdminRegistryTokenInfo(
      tokenRegistryMock.getSender(),
      toNano('0.3'),
      {
        queryId: 0n,
        token: FeeTokens.native,
        version: 0n,
        poolInfo: sx.TokenAdminRegistry_PoolInfo.create({
          tokenPool,
          transferInitiator: tokenPool,
          admission: TEST_ADMISSION,
        }),
      },
    )
    expect(result.transactions).toHaveTransaction({
      from: sendExecutor.address,
      to: onRampMock.address,
      success: true,
      op: or.OnRamp_ExecutorRequestsLockOrBurn.PREFIX,
    })
    return { sendExecutor, tokenPool, tokenPoolMock }
  }

  // Drives the lock/burn request one step further: the pool is ready to accept the jettons, so
  // the executor snapshots the prepared data and waits in the TokenPool_Withdraw state.
  async function afterWithdrawRequested(): Promise<{
    sendExecutor: SandboxContract<sx.CCIPSendExecutor>
    tokenPool: Address
    tokenPoolMock: SandboxContract<TreasuryContract>
  }> {
    const { sendExecutor, tokenPool, tokenPoolMock } = await afterLockOrBurnRequested()
    const prepared = tp.TokenPool_LockOrBurnPrepared.create({
      feeAmount: 0n,
      destTokenAmount: AmountOfTokens,
      out: tp.TokenPool_LockOrBurnOutV1.create({
        destTokenAddress: EVM_ADDRESS,
        destPoolData: Cell.EMPTY,
      }),
    })
    const requestMsg = tp.TokenPool_LockOrBurn.create({
      queryId: 1n,
      request: tp.TokenPool_LockOrBurnInV1.create({
        transfer: tp.TokenPool_Transfer.create({
          details: tp.TokenPool_TransferDetails.create({
            receiver: EVM_ADDRESS,
            remoteChainSelector: ChainSelectors.testselectors.CHAINSEL_EVM_TEST_90000001,
            originalSender: deployer.address,
            amount: AmountOfTokens,
            localToken: FeeTokens.native,
          }),
        }),
      }),
      requestedFinalityConfig: 0n,
      tokenArgs: null,
      replyTo: deployer.address,
      finalizationValue: toNano('0.01'),
      onRampNamespaces: new Set(),
    })
    const forwardPayload = tp.TokenPool_LockOrBurnForwardPayload.create({
      initiator: deployer.address,
      requestMsg,
      prepared,
    })
    await sendExecutor.sendTokenPoolLockOrBurnWithdraw(tokenPoolMock.getSender(), toNano('0.1'), {
      queryId: 1n,
      forwardTonAmount: 0n,
      forwardPayload,
    })
    return { sendExecutor, tokenPool, tokenPoolMock }
  }

  it('should exit with the relayed error and refund the charged fee when the OnRamp reports a Router bounce', async () => {
    const { sendExecutor, tokenPool } = await afterLockOrBurnRequested()

    const result = await sendExecutor.sendRouterLockOrBurnFailed(
      onRampMock.getSender(),
      toNano('0.1'),
      { queryId: 1n, tokenPool, errorCode: 0xffffn },
    )

    expect(result.transactions).toHaveTransaction({
      from: sendExecutor.address,
      to: onRampMock.address,
      success: true,
      op: or.OnRamp_ExecutorFinishedWithError.PREFIX,
      body(x) {
        if (!x) return false
        const finished = or.OnRamp_ExecutorFinishedWithError.fromSlice(x.beginParse())
        return (
          finished.executorId === 0n &&
          finished.errorCode === 0xffffn &&
          finished.refund === FeeTokenAmount
        )
      },
    })
  })

  it('should exit with the Router error and refund the charged fee when the Router reports a lock-or-burn failure', async () => {
    const { sendExecutor } = await afterLockOrBurnRequested()
    const tokenPool = (await blockchain.treasury('tokenPoolMock')).address

    const result = await sendExecutor.sendRouterLockOrBurnFailed(
      routerMock.getSender(),
      toNano('0.1'),
      { queryId: 1n, tokenPool, errorCode: -14n },
    )

    expect(result.transactions).toHaveTransaction({
      from: sendExecutor.address,
      to: onRampMock.address,
      success: true,
      op: or.OnRamp_ExecutorFinishedWithError.PREFIX,
      inMessageBounceable: false,
      body(x) {
        if (!x) return false
        const finished = or.OnRamp_ExecutorFinishedWithError.fromSlice(x.beginParse())
        return (
          finished.executorId === 0n &&
          finished.errorCode === -14n &&
          finished.refund === FeeTokenAmount
        )
      },
    })
  })

  it('rejects a duplicate failure after finalization without a second terminal message', async () => {
    const { sendExecutor, tokenPool } = await afterLockOrBurnRequested()

    const first = await sendExecutor.sendRouterLockOrBurnFailed(
      routerMock.getSender(),
      toNano('0.1'),
      { queryId: 1n, tokenPool, errorCode: -14n },
    )
    expect(first.transactions).toHaveTransaction({
      from: sendExecutor.address,
      to: onRampMock.address,
      op: or.OnRamp_ExecutorFinishedWithError.PREFIX,
    })

    const second = await sendExecutor.sendRouterLockOrBurnFailed(
      routerMock.getSender(),
      toNano('0.1'),
      { queryId: 1n, tokenPool, errorCode: -14n },
    )
    // The state machine rejects the duplicate; it cannot emit a second terminal message.
    expect(second.transactions).not.toHaveTransaction({
      from: sendExecutor.address,
      to: onRampMock.address,
      op: or.OnRamp_ExecutorFinishedWithError.PREFIX,
    })
    expect(second.transactions).toHaveTransaction({
      from: routerMock.address,
      to: sendExecutor.address,
      success: false,
    })
  })

  it('settles the executor in TokenPool_Withdraw when the OnRamp reports a bounced withdraw', async () => {
    const { sendExecutor, tokenPool } = await afterWithdrawRequested()

    const result = await sendExecutor.sendRouterLockOrBurnWithdrawFailed(
      onRampMock.getSender(),
      toNano('0.1'),
      { queryId: 1n, tokenPool, errorCode: -14n },
    )
    expect(result.transactions).toHaveTransaction({
      from: sendExecutor.address,
      to: onRampMock.address,
      op: or.OnRamp_ExecutorFinishedWithError.PREFIX,
      body(x) {
        if (!x) return false
        const finished = or.OnRamp_ExecutorFinishedWithError.fromSlice(x.beginParse())
        return finished.errorCode === -14n && finished.refund === FeeTokenAmount
      },
    })
  })

  it('should throw on Router_LockOrBurnWithdrawFailed with a mismatched tokenPool', async () => {
    const { sendExecutor } = await afterWithdrawRequested()
    const otherPool = (await blockchain.treasury('otherPool')).address

    const result = await sendExecutor.sendRouterLockOrBurnWithdrawFailed(
      routerMock.getSender(),
      toNano('0.1'),
      { queryId: 1n, tokenPool: otherPool, errorCode: -14n },
    )
    expect(result.transactions).toHaveTransaction({
      from: routerMock.address,
      to: sendExecutor.address,
      success: false,
      exitCode: sx.CCIPSendExecutor.Errors['CCIPSendExecutor_Error.Unauthorized'],
    })
  })

  it('should exit with the OnRamp error and refund the charged fee when the OnRamp bounces the lock-or-burn request', async () => {
    const { sendExecutor } = await afterFeeReserved({
      send: tokenOnrampSend,
      tokenRegistry: tokenRegistryMock.address,
    })
    // The OnRamp rejects everything from here on; restored at the end for the following tests.
    const snapshot = blockchain.snapshot()
    try {
      const onRampBalance = (await blockchain.getContract(onRampMock.address)).balance
      await blockchain.setShardAccount(
        onRampMock.address,
        createShardAccount({
          address: onRampMock.address,
          code: await contractCode.ccip.local('tests.mock.Bouncer'),
          data: Cell.EMPTY,
          balance: onRampBalance,
        }),
      )
      const tokenPool = (await blockchain.treasury('tokenPoolMock')).address

      const result = await sendExecutor.sendTokenAdminRegistryTokenInfo(
        tokenRegistryMock.getSender(),
        toNano('0.3'),
        {
          queryId: 0n,
          token: FeeTokens.native,
          version: 0n,
          poolInfo: sx.TokenAdminRegistry_PoolInfo.create({
            tokenPool,
            transferInitiator: tokenPool,
            admission: TEST_ADMISSION,
          }),
        },
      )

      expect(result.transactions).toHaveTransaction({
        from: sendExecutor.address,
        to: onRampMock.address,
        success: false,
        op: or.OnRamp_ExecutorRequestsLockOrBurn.PREFIX,
      })
      expect(result.transactions).toHaveTransaction({
        from: onRampMock.address,
        to: sendExecutor.address,
        success: true,
        op: 0xfffffffe,
      })
      // The report itself also reaches the Bouncer; what matters is what the executor sent.
      expect(result.transactions).toHaveTransaction({
        from: sendExecutor.address,
        to: onRampMock.address,
        op: or.OnRamp_ExecutorFinishedWithError.PREFIX,
        body(x) {
          if (!x) return false
          const finished = or.OnRamp_ExecutorFinishedWithError.fromSlice(x.beginParse())
          return (
            finished.executorId === 0n &&
            finished.errorCode === 0xffffn && // the Bouncer throws 0xFFFF
            finished.refund === FeeTokenAmount &&
            finished.failedWithdraw === null // no withdraw was requested yet
          )
        },
      })
    } finally {
      await blockchain.loadFrom(snapshot)
    }
  })

  it('should exit with the OnRamp error and refund the charged fee when the OnRamp bounces the withdraw request', async () => {
    const { sendExecutor, tokenPoolMock } = await afterLockOrBurnRequested()
    // The OnRamp rejects everything from here on; restored at the end for the following tests.
    const snapshot = blockchain.snapshot()
    try {
      const onRampBalance = (await blockchain.getContract(onRampMock.address)).balance
      await blockchain.setShardAccount(
        onRampMock.address,
        createShardAccount({
          address: onRampMock.address,
          code: await contractCode.ccip.local('tests.mock.Bouncer'),
          data: Cell.EMPTY,
          balance: onRampBalance,
        }),
      )

      const prepared = tp.TokenPool_LockOrBurnPrepared.create({
        feeAmount: 0n,
        destTokenAmount: AmountOfTokens,
        out: tp.TokenPool_LockOrBurnOutV1.create({
          destTokenAddress: EVM_ADDRESS,
          destPoolData: Cell.EMPTY,
        }),
      })
      const requestMsg = tp.TokenPool_LockOrBurn.create({
        queryId: 1n,
        request: tp.TokenPool_LockOrBurnInV1.create({
          transfer: tp.TokenPool_Transfer.create({
            details: tp.TokenPool_TransferDetails.create({
              receiver: EVM_ADDRESS,
              remoteChainSelector: ChainSelectors.testselectors.CHAINSEL_EVM_TEST_90000001,
              originalSender: deployer.address,
              amount: AmountOfTokens,
              localToken: FeeTokens.native,
            }),
          }),
        }),
        requestedFinalityConfig: 0n,
        tokenArgs: null,
        replyTo: deployer.address,
        finalizationValue: toNano('0.01'),
        onRampNamespaces: new Set(),
      })
      const forwardPayload = tp.TokenPool_LockOrBurnForwardPayload.create({
        initiator: deployer.address,
        requestMsg,
        prepared,
      })

      const result = await sendExecutor.sendTokenPoolLockOrBurnWithdraw(
        tokenPoolMock.getSender(),
        toNano('0.1'),
        { queryId: 1n, forwardTonAmount: 0n, forwardPayload },
      )

      // The withdraw request must be rich-bounceable so the executor can settle on rejection.
      expect(result.transactions).toHaveTransaction({
        from: sendExecutor.address,
        to: onRampMock.address,
        success: false,
        op: or.OnRamp_ExecutorRequestsWithdraw.PREFIX,
      })
      expect(result.transactions).toHaveTransaction({
        from: onRampMock.address,
        to: sendExecutor.address,
        success: true,
        op: 0xfffffffe,
      })
      // The report itself also reaches the Bouncer; what matters is what the executor sent.
      expect(result.transactions).toHaveTransaction({
        from: sendExecutor.address,
        to: onRampMock.address,
        op: or.OnRamp_ExecutorFinishedWithError.PREFIX,
        body(x) {
          if (!x) return false
          const finished = or.OnRamp_ExecutorFinishedWithError.fromSlice(x.beginParse())
          return (
            finished.executorId === 0n &&
            finished.errorCode === 0xffffn && // the Bouncer throws 0xFFFF
            finished.refund === FeeTokenAmount &&
            // The bounced withdraw request is handed back so the OnRamp has the pool refund its
            // outbound rate limit.
            finished.failedWithdraw !== null &&
            finished.failedWithdraw.tokenPool.equals(tokenPoolMock.address) &&
            finished.failedWithdraw.amount === AmountOfTokens &&
            finished.failedWithdraw.forwardPayload.prepared.destTokenAmount === AmountOfTokens
          )
        },
      })
    } finally {
      await blockchain.loadFrom(snapshot)
    }
  })

  it('should throw on Router_LockOrBurnFailed from an unauthorized sender', async () => {
    const { sendExecutor, tokenPool } = await afterLockOrBurnRequested()

    const result = await sendExecutor.sendRouterLockOrBurnFailed(
      deployer.getSender(),
      toNano('0.1'),
      { queryId: 1n, tokenPool, errorCode: 0xffffn },
    )

    expect(result.transactions).toHaveTransaction({
      from: deployer.address,
      to: sendExecutor.address,
      success: false,
      exitCode: sx.CCIPSendExecutor.Errors['CCIPSendExecutor_Error.Unauthorized'],
    })
  })

  it('should throw on Router_LockOrBurnFailed with a mismatched tokenPool', async () => {
    const { sendExecutor } = await afterLockOrBurnRequested()
    const otherPool = (await blockchain.treasury('otherPool')).address

    const result = await sendExecutor.sendRouterLockOrBurnFailed(
      routerMock.getSender(),
      toNano('0.1'),
      { queryId: 1n, tokenPool: otherPool, errorCode: 0xffffn },
    )

    expect(result.transactions).toHaveTransaction({
      from: routerMock.address,
      to: sendExecutor.address,
      success: false,
      exitCode: sx.CCIPSendExecutor.Errors['CCIPSendExecutor_Error.Unauthorized'],
    })
  })

  it('should throw on message validation failed from non-feeQuoter after execute', async () => {
    const { sendExecutor } = await afterExecute()

    const result = await sendExecutor.sendFeeQuoterMessageValidationFailed(
      deployer.getSender(),
      toNano('0.3'),
      sx.FeeQuoter_MessageValidationFailed.create({
        errorCode: 42n,
        msg: onrampSend.msg,
      }),
    )

    expect(result.transactions).toHaveTransaction({
      from: deployer.address,
      to: sendExecutor.address,
      success: false,
      exitCode: sx.CCIPSendExecutor.Errors['CCIPSendExecutor_Error.Unauthorized'],
    })
  })

  it('should throw on message validation failed from feeQuoter before execute', async () => {
    const { sendExecutor } = await sendDeploy()

    const result = await sendExecutor.sendFeeQuoterMessageValidationFailed(
      deployer.getSender(),
      toNano('0.3'),
      sx.FeeQuoter_MessageValidationFailed.create({
        errorCode: 42n,
        msg: onrampSend.msg,
      }),
    )

    expect(result.transactions).toHaveTransaction({
      from: deployer.address,
      to: sendExecutor.address,
      success: false,
      exitCode: 63, // Tries to load different message
    })
  })

  // The dispatcher raises the gas limit only after the sender is authenticated: before that the
  // reply's own value pays for the compute. An unauthenticated message must be rejected without
  // the executor covering the failed compute from its balance, or anyone could drain it.
  describe('unauthenticated callbacks', () => {
    // Covers the authentication path at the reference gas price, so the callback reaches the
    // sender check and is rejected with Unauthorized.
    const callbackValue = toNano('0.05')
    // Does not even cover the authentication path: with the gas limit raised before the sender
    // check, the executor would have to pay the shortfall from its own balance.
    const starvingValue = toNano('0.0001')

    async function expectRejectedWithoutBalanceLoss(
      sendExecutor: SandboxContract<sx.CCIPSendExecutor>,
      send: (value: bigint) => Promise<SendMessageResult & { result: void }>,
    ) {
      const before = (await blockchain.getContract(sendExecutor.address)).balance

      // The callback is rejected as unauthorized; its value is bounced back.
      const rejected = await send(callbackValue)
      expect(rejected.transactions).toHaveTransaction({
        to: sendExecutor.address,
        success: false,
        exitCode: sx.CCIPSendExecutor.Errors['CCIPSendExecutor_Error.Unauthorized'],
      })

      // A message that cannot pay for the authentication path fails on its own value alone.
      const starved = await send(starvingValue)
      expect(starved.transactions).toHaveTransaction({
        to: sendExecutor.address,
        success: false,
        exitCode: TVMError.ComputePhaseOutOfGas,
      })

      const after = (await blockchain.getContract(sendExecutor.address)).balance
      expect(after).toBeGreaterThanOrEqual(before)
    }

    // Executor in OnGoingFeeReservation, waiting for the OnRamp's confirmation.
    async function inFeeReservation() {
      const { sendExecutor } = await afterExecute({
        send: tokenOnrampSend,
        tokenRegistry: tokenRegistryMock.address,
      })
      await sendExecutor.sendFeeQuoterMessageValidated(
        feeQuoterMock.getSender(),
        toNano('0.3'),
        sx.FeeQuoter_MessageValidated.create({
          fee: sx.Fee.create({ feeTokenAmount: FeeTokenAmount, feeValueJuels: toNano('0.1') }),
          destOverheads: [
            sx.FeeQuoter_DestOverhead.create({ destGasOverhead: 90_000n, destBytesOverhead: 0n }),
          ],
          chainFamilySelector: ChainFamilySelectors.evm,
          msg: tokenOnrampSend.msg,
          context: Cell.EMPTY,
        }),
      )
      return sendExecutor
    }

    it('rejects OnRamp_ExecutorFeeReserved from a non-OnRamp sender', async () => {
      const sendExecutor = await inFeeReservation()
      await expectRejectedWithoutBalanceLoss(sendExecutor, (value) =>
        sendExecutor.sendOnRampExecutorFeeReserved(deployer.getSender(), value, {
          executorId: 0n,
        }),
      )
    })

    // The registry callbacks arrive in TokenRegistryAccess, after the fee was reserved.
    async function inTokenRegistryAccess() {
      const { sendExecutor } = await afterFeeReserved({
        send: tokenOnrampSend,
        tokenRegistry: tokenRegistryMock.address,
      })
      return sendExecutor
    }

    it('rejects TokenAdminRegistry_TokenInfo from a non-registry sender', async () => {
      const sendExecutor = await inTokenRegistryAccess()
      await expectRejectedWithoutBalanceLoss(sendExecutor, (value) =>
        sendExecutor.sendTokenAdminRegistryTokenInfo(deployer.getSender(), value, {
          queryId: 0n,
          token: FeeTokens.native,
          version: 0n,
          poolInfo: null,
        }),
      )
    })

    it('rejects TokenAdminRegistry_GetTokenInfoFailed from a non-registry sender', async () => {
      const sendExecutor = await inTokenRegistryAccess()
      await expectRejectedWithoutBalanceLoss(sendExecutor, (value) =>
        sendExecutor.sendTokenAdminRegistryGetTokenInfoFailed(deployer.getSender(), value, {
          queryId: 0n,
          token: FeeTokens.native,
        }),
      )
    })

    it('rejects TokenPool_LockOrBurnFailure from a non-pool sender in the lock-or-burn state', async () => {
      const { sendExecutor } = await afterLockOrBurnRequested()
      await expectRejectedWithoutBalanceLoss(sendExecutor, (value) =>
        sendExecutor.sendTokenPoolLockOrBurnFailure(deployer.getSender(), value, {
          queryId: 1n,
          errorCode: -14n,
        }),
      )
    })

    it('rejects TokenPool_LockOrBurnFailure from a non-pool sender in the withdraw state', async () => {
      const { sendExecutor } = await afterWithdrawRequested()
      await expectRejectedWithoutBalanceLoss(sendExecutor, (value) =>
        sendExecutor.sendTokenPoolLockOrBurnFailure(deployer.getSender(), value, {
          queryId: 1n,
          errorCode: -14n,
        }),
      )
    })

    it('rejects Router_LockOrBurnFailed from a non-Router sender', async () => {
      const { sendExecutor, tokenPool } = await afterLockOrBurnRequested()
      await expectRejectedWithoutBalanceLoss(sendExecutor, (value) =>
        sendExecutor.sendRouterLockOrBurnFailed(deployer.getSender(), value, {
          queryId: 1n,
          tokenPool,
          errorCode: -14n,
        }),
      )
    })

    it('rejects Router_LockOrBurnWithdrawFailed from a non-Router sender', async () => {
      const { sendExecutor, tokenPool } = await afterWithdrawRequested()
      await expectRejectedWithoutBalanceLoss(sendExecutor, (value) =>
        sendExecutor.sendRouterLockOrBurnWithdrawFailed(deployer.getSender(), value, {
          queryId: 1n,
          tokenPool,
          errorCode: -14n,
        }),
      )
    })

    it('rejects TokenPool_LockOrBurnFinished from a non-pool sender', async () => {
      const { sendExecutor } = await afterWithdrawRequested()
      await expectRejectedWithoutBalanceLoss(sendExecutor, (value) =>
        sendExecutor.sendTokenPoolLockOrBurnFinished(deployer.getSender(), value, {
          queryId: 1n,
          out: tp.TokenPool_LockOrBurnOutV1.create({
            destTokenAddress: EVM_ADDRESS,
            destPoolData: Cell.EMPTY,
          }),
          destTokenAmount: AmountOfTokens,
        }),
      )
    })
  })

  afterAll(async () => {
    if (process.env['COVERAGE'] === 'true') {
      await coverage.generateCoverageArtifacts(blockchain, 'send_executor_unit_tests', [
        {
          code: await contractCode.ccip.local('CCIPSendExecutor'),
          name: 'send_executor',
        },
      ])
    }
  })
})
