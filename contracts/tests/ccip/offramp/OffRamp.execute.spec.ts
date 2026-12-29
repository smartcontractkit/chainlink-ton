import { Address, Cell, toNano, beginCell, loadShardAccount, storeShardAccount } from '@ton/core'
import { Blockchain, createShardAccount } from '@ton/sandbox'
import { findTransaction } from '@ton/test-utils'

import { generateMockTonAddress } from '../../../testing/helpers/common/utils'
import * as coverage from '../../coverage/coverage'
import { MerkleHelper } from '../../lib/merkle_proof/helpers/MerkleMultiProofHelper'
import { assertLog } from '../../Logs'
import { ChainSelectors } from '../../utils/Selectors'
import { snakeData, testSnakeData } from '../../utils/snakeData'
import { sendMessageAsync, captureAccountChanges } from '../../utils/sendInternalMessage'
import { any2tvm } from '@chainlink/ton-ccip-contracts'

import { contractCode } from '../../../testing/helpers/common/codeLoader'
import * as ocr from '../../../testing/helpers/lib/ocr/MultiOCR3Base'

import * as mr from '@chainlink/ton-ccip-contracts/bindings/MerkleRoot'
import * as rx from '@chainlink/ton-ccip-contracts/bindings/ReceiveExecutor'
import * as tr from '../../../testing/wrappers/ccip/TestReceiver'
import * as of from '@chainlink/ton-ccip-contracts/bindings/OffRamp'
import * as rt from '@chainlink/ton-ccip-contracts/bindings/Router'
import * as deposit from '@chainlink/ton-ccip-contracts/bindings/account/DepositAccount'
import {
  JettonWallet,
  CCT_ReturnExcessesBack,
} from '@chainlink/ton-ccip-contracts/bindings/cct/JettonWallet'
import * as tp from '@chainlink/ton-ccip-contracts/bindings/pool/TokenPool'
import * as trg from '@chainlink/ton-ccip-contracts/bindings/TokenAdminRegistryEntry'
import * as tar from '@chainlink/ton-ccip-contracts/bindings/TokenAdminRegistry'

import * as CCIPLogs from '../../../testing/helpers/ccip/Logs'
import { RMNREMOTE_GLOBAL_CURSE_SUBJECT } from '../../../testing/helpers/ccip/Router'

import * as s from './OffRamp.Setup'
import {
  OffRampWithTokenPoolTestSetup,
  PERMISSIONLESS_EXECUTION_THRESHOLD_SECONDS,
} from './OffRamp.Setup'
import {
  DEFAULT_MIN_TT_GASLIMIT,
  DEFAULT_TOKEN_DEST_GAS_AMOUNT,
  executeValue,
} from '../../../testing/helpers/ccip/OffRamp'

import { FromBuffer } from '../../../testing/helpers/ccip/CrossChainAddressCodec'

describe('OffRamp - Execute', () => {
  let blockchain: Blockchain
  let setup: s.OffRampTestSetup

  // Helper functions for configuration and data creation
  //
  const warpTime = (period: number) => {
    blockchain.now = blockchain.now!! + period
  }

  beforeAll(async () => {
    blockchain = await Blockchain.create()
    if (process.env['COVERAGE'] === 'true') {
      blockchain.enableCoverage()
      blockchain.verbosity.print = false
      blockchain.verbosity.vmLogs = 'vm_logs_verbose'
    }
    blockchain.now = 10000
    setup = await s.OffRampTestSetup.Init(blockchain)
  })

  beforeEach(async () => {
    await setup.SetupContracts()
  }, 60000) // setup can take a while, since we deploy contracts

  it('should deploy', async () => {
    // the check is done inside beforeEach
    // blockchain and counter are ready to use
  })

  describe('Execute', () => {
    it('should fail when root was not committed', async () => {
      const message = setup.createTestMessage(1n, 1n, setup.receiver.address)

      // Setup configurations but don't commit any report
      await setup.setupOCRConfig(ocr.OCR3_PLUGIN_TYPE_COMMIT)
      await setup.setupOCRConfig(ocr.OCR3_PLUGIN_TYPE_EXECUTE, {
        signers: [],
        isSignatureVerificationEnabled: false,
      })
      await setup.setupSourceChainConfig()

      // Try to execute without committing
      const executeReport = of.ExecutionReport.create({
        sourceChainSelector: ChainSelectors.testselectors.CHAINSEL_EVM_TEST_90000001,
        messages: [message],
        offchainTokenData: [[]],
        proofs: [],
        proofFlagBits: 0n,
      })

      const executeResult = await setup.offRamp.sendOffRampExecute(
        setup.transmitters[0].getSender(),
        toNano('0.5'),
        {
          reportContext: of.ReportContext.create({
            configDigest: setup.configDigest,
            sequenceBytes: 0x02n,
          }),
          report: executeReport,
        },
      )

      // We expect our message to succeed but the message from the offRamp to MerkleRoot should fail
      expect(executeResult.transactions).toHaveTransaction({
        from: setup.transmitters[0].address,
        to: setup.offRamp.address,
        success: true, // The execute call itself succeeds
      })

      expect(executeResult.transactions).toHaveTransaction({
        from: setup.offRamp.address,
        success: false,
      })

      // Check that no message was sent to the receiver (message processing failed)
      expect(executeResult.transactions).not.toHaveTransaction({
        from: setup.router.address,
        to: setup.receiver.address,
      })
    })

    it('should fail when different root was committed', async () => {
      const message = setup.createTestMessage(2n, 2n, setup.receiver.address)
      const differentMessage = setup.createTestMessage(1n, 1n, setup.receiver.address)

      const metadataHash = s.getDefaultMetadataHash(
        ChainSelectors.testselectors.CHAINSEL_EVM_TEST_90000001,
      )
      const differentRootBytes = any2tvm.messageId(differentMessage, metadataHash)
      const differentRoot = setup.createMerkleRoot(1n, 1n, differentRootBytes)

      // Setup configurations
      await setup.setupOCRConfig(ocr.OCR3_PLUGIN_TYPE_COMMIT)
      await setup.setupOCRConfig(ocr.OCR3_PLUGIN_TYPE_EXECUTE, {
        signers: [],
        isSignatureVerificationEnabled: false,
      })
      await setup.setupSourceChainConfig()

      // Commit a different merkle root than what we'll try to execute
      await setup.commitReport([differentRoot])

      // Try to execute with the original message (not the one in the committed root)
      const executeReport = of.ExecutionReport.create({
        sourceChainSelector: ChainSelectors.testselectors.CHAINSEL_EVM_TEST_90000001,
        messages: [message],
        offchainTokenData: [[]],
        proofs: [],
        proofFlagBits: 0n,
      })

      const executeResult = await setup.offRamp.sendOffRampExecute(
        setup.transmitters[0].getSender(),
        toNano('0.5'),
        {
          reportContext: of.ReportContext.create({
            configDigest: setup.configDigest,
            sequenceBytes: 0x02n,
          }),
          report: executeReport,
        },
      )

      expect(executeResult.transactions).toHaveTransaction({
        from: setup.transmitters[0].address,
        to: setup.offRamp.address,
        success: true,
      })

      expect(executeResult.transactions).toHaveTransaction({
        from: setup.offRamp.address,
        success: false,
      })

      // Check that no message was sent to the receiver (message verification failed)
      expect(executeResult.transactions).not.toHaveTransaction({
        from: setup.router.address,
        to: setup.receiver.address,
      })
    })

    it('should fail same message twice', async () => {
      const message = setup.createTestMessage(1n, 1n, setup.receiver.address)
      const metadataHash = s.getDefaultMetadataHash(
        ChainSelectors.testselectors.CHAINSEL_EVM_TEST_90000001,
      )
      const rootBytes = any2tvm.messageId(message, metadataHash)
      const root = setup.createMerkleRoot(1n, 1n, rootBytes)

      // Setup configurations
      await setup.setupOCRConfig(ocr.OCR3_PLUGIN_TYPE_COMMIT)
      await setup.setupOCRConfig(ocr.OCR3_PLUGIN_TYPE_EXECUTE, {
        signers: [],
        isSignatureVerificationEnabled: false,
      })
      await setup.setupSourceChainConfig()

      // Send the commit report
      await setup.commitReport([root])

      // Create the execute report
      const executeReport = of.ExecutionReport.create({
        sourceChainSelector: ChainSelectors.testselectors.CHAINSEL_EVM_TEST_90000001,
        messages: [message],
        offchainTokenData: [[]],
        proofs: [],
        proofFlagBits: 0n,
      })

      // First execution should succeed
      const firstExecuteResult = await setup.offRamp.sendOffRampExecute(
        setup.transmitters[0].getSender(),
        toNano('0.5'),
        {
          reportContext: of.ReportContext.create({
            configDigest: setup.configDigest,
            sequenceBytes: 0x02n,
          }),
          report: executeReport,
        },
      )

      expect(firstExecuteResult.transactions).toHaveTransaction({
        from: setup.router.address,
        to: setup.receiver.address,
        success: true,
      })

      // Second execution with the same report should fail
      const secondExecuteResult = await setup.offRamp.sendOffRampExecute(
        setup.transmitters[0].getSender(),
        toNano('0.5'),
        {
          reportContext: of.ReportContext.create({
            configDigest: setup.configDigest,
            sequenceBytes: 0x02n,
          }),
          report: executeReport,
        },
      )

      // The execute call itself should succeed but the message processing should fail
      expect(secondExecuteResult.transactions).toHaveTransaction({
        from: setup.transmitters[0].address,
        to: setup.offRamp.address,
        success: true,
      })

      // There should be a failed transaction with the specific error code from offRamp to MerkleRoot
      expect(secondExecuteResult.transactions).toHaveTransaction({
        from: setup.offRamp.address,
        exitCode: mr.MerkleRoot.Errors['MerkleRoot_Error.SkippedAlreadyExecutedMessage'],
        success: false,
      })
    })

    // R5: when the MerkleRoot rejects MerkleRoot_Validate, the OffRamp refunds the caller
    // (excessesTo) with OffRamp_MerkleRootValidateRejected { queryId }, NoBounce.
    describe('MerkleRoot_Validate rejection refunds the caller', () => {
      // Asserts the MerkleRoot rejected the validate, the OffRamp handled the rich bounce, and
      // the caller got a non-bounceable OffRamp_MerkleRootValidateRejected carrying the queryId
      // and the remaining value.
      const expectValidateRejectedRefund = (
        transactions: any[],
        caller: Address,
        queryId: bigint,
        merkleRootExitCode: number,
      ) => {
        // The MerkleRoot rejected the validate.
        expect(transactions).toHaveTransaction({
          from: setup.offRamp.address,
          exitCode: merkleRootExitCode,
          success: false,
        })
        // The OffRamp handled the rich bounce.
        expect(transactions).toHaveTransaction({
          to: setup.offRamp.address,
          op: 0xfffffffe,
          success: true,
        })
        // The caller got the rejection with the queryId and the remaining value, non-bounceable.
        expect(transactions).toHaveTransaction({
          from: setup.offRamp.address,
          to: caller,
          op: of.OffRamp_MerkleRootValidateRejected.PREFIX,
          inMessageBounceable: false,
          success: true,
          value: (v) => v !== undefined && v > 0n,
          body(x) {
            if (!x) return false
            return (
              of.OffRamp_MerkleRootValidateRejected.fromSlice(x.beginParse()).queryId === queryId
            )
          },
        })
      }

      it('uncommitted root: no MerkleRoot contract, the validate bounces', async () => {
        const message = setup.createTestMessage(1n, 1n, setup.receiver.address)
        // Set up the lane and OCR configs but do NOT commit the root, so no MerkleRoot is deployed.
        await setup.setupOCRConfigs()
        const report = setup.createExecuteReport([message])

        const caller = setup.transmitters[0]
        const queryId = 0n
        const result = await setup.offRamp.sendOffRampExecute(caller.getSender(), toNano('0.5'), {
          reportContext: of.ReportContext.create({
            configDigest: setup.configDigest,
            sequenceBytes: 0x02n,
          }),
          report,
        })

        // No contract at the MerkleRoot address: the message bounces without an exit code.
        expect(result.transactions).toHaveTransaction({
          to: setup.offRamp.address,
          op: 0xfffffffe,
          success: true,
        })
        expect(result.transactions).toHaveTransaction({
          from: setup.offRamp.address,
          to: caller.address,
          op: of.OffRamp_MerkleRootValidateRejected.PREFIX,
          inMessageBounceable: false,
          success: true,
          value: (v) => v !== undefined && v > 0n,
          body(x) {
            if (!x) return false
            return (
              of.OffRamp_MerkleRootValidateRejected.fromSlice(x.beginParse()).queryId === queryId
            )
          },
        })
      })

      it('already executed: MerkleRoot throws SkippedAlreadyExecutedMessage', async () => {
        const message = setup.createTestMessage(1n, 1n, setup.receiver.address)
        await setup.setupAndCommitMessage(message)
        const report = setup.createExecuteReport([message])

        // First execution succeeds.
        await setup.executeReport(report)

        // Second execution of the same report: the MerkleRoot rejects it.
        const caller = setup.transmitters[0]
        const queryId = 0n
        const result = await setup.offRamp.sendOffRampExecute(caller.getSender(), toNano('0.5'), {
          reportContext: of.ReportContext.create({
            configDigest: setup.configDigest,
            sequenceBytes: 0x02n,
          }),
          report,
        })

        expectValidateRejectedRefund(
          result.transactions,
          caller.address,
          queryId,
          mr.MerkleRoot.Errors['MerkleRoot_Error.SkippedAlreadyExecutedMessage'],
        )
      })

      it('manual execution too early: MerkleRoot throws ManualExecutionNotYetEnabled', async () => {
        const message = setup.createTestMessage(1n, 1n, setup.receiver.address)
        await setup.setupAndCommitMessage(message)
        const report = setup.createExecuteReport([message])

        // Manual execution before the permissionless threshold: the MerkleRoot rejects it.
        const caller = setup.transmitters[0]
        const queryId = 0n
        const result = await setup.manualExecuteReport(report, undefined, false)

        expectValidateRejectedRefund(
          result.transactions,
          caller.address,
          queryId,
          mr.MerkleRoot.Errors['MerkleRoot_Error.ManualExecutionNotYetEnabled'],
        )
      })
    })

    it('should fail empty report', async () => {
      await setup.setupOCRConfigs()
      const report = setup.createExecuteReport([])
      await setup.executeReportExpectingFailure(
        report,
        of.OffRamp.Errors['OffRamp_Error.EmptyExecutionReport'],
      )
    })

    it('should fail when report has more than one message', async () => {
      const message1 = setup.createTestMessage(1n, 1n, setup.receiver.address)
      const message2 = setup.createTestMessage(2n, 2n, setup.receiver.address)

      await setup.setupOCRConfigs()
      const report = setup.createExecuteReport([message1, message2])
      await setup.executeReportExpectingFailure(
        report,
        of.OffRamp.Errors['OffRamp_Error.TooManyMessagesInReport'],
      )
    })

    it('should fail when message destChainSelector is wrong', async () => {
      const wrongDestMessage = setup.createTestMessage(1n, 1n, setup.receiver.address)
      wrongDestMessage.header.destChainSelector = 999999n

      await setup.setupAndCommitMessage(wrongDestMessage)
      const report = setup.createExecuteReport([wrongDestMessage])
      await setup.executeReportExpectingFailure(
        report,
        of.OffRamp.Errors['OffRamp_Error.InvalidMessageDestChainSelector'],
      )
    })

    it('should fail when message sourceChainSelector mismatches report', async () => {
      const wrongSourceMessage = setup.createTestMessage(1n, 1n, setup.receiver.address)
      wrongSourceMessage.header.sourceChainSelector = 888888n

      await setup.setupAndCommitMessage(wrongSourceMessage)
      const report = setup.createExecuteReport(
        [wrongSourceMessage],
        ChainSelectors.testselectors.CHAINSEL_EVM_TEST_90000001,
      ) // Different from message
      await setup.executeReportExpectingFailure(
        report,
        of.OffRamp.Errors['OffRamp_Error.SourceChainSelectorMismatch'],
      )
    })

    it('should fail when source chain is disabled', async () => {
      const message = setup.createTestMessage(1n, 1n, setup.receiver.address)

      // Setup and commit with enabled chain
      await setup.setupOCRConfigs()
      const metadataHash = s.getDefaultMetadataHash(
        ChainSelectors.testselectors.CHAINSEL_EVM_TEST_90000001,
      )
      const rootBytes = any2tvm.messageId(message, metadataHash)
      const root = setup.createMerkleRoot(1n, 1n, rootBytes)
      await setup.commitReport([root])

      // Disable source chain for execution
      await setup.setupSourceChainConfig({ isEnabled: false }, false)

      const report = setup.createExecuteReport([message])
      await setup.executeReportExpectingFailure(
        report,
        of.OffRamp.Errors['OffRamp_Error.SourceChainNotEnabled'],
      )
    })

    it('should fail when source chain is cursed', async () => {
      const message = setup.createTestMessage(1n, 1n, setup.receiver.address)

      // Setup and commit with enabled chain
      await setup.setupOCRConfigs()
      const metadataHash = s.getDefaultMetadataHash(
        ChainSelectors.testselectors.CHAINSEL_EVM_TEST_90000001,
      )
      const rootBytes = any2tvm.messageId(message, metadataHash)
      const root = setup.createMerkleRoot(1n, 1n, rootBytes)
      await setup.commitReport([root])

      // Curse source chain
      let result = await setup.offRamp.sendOffRampUpdateCursedSubjects(
        setup.deployer.getSender(),
        toNano('0.5'),
        {
          cursedSubjects: s.buildCursedSubjects(
            new Set([ChainSelectors.testselectors.CHAINSEL_EVM_TEST_90000001]),
          ),
        },
      )
      expect(result.transactions).toHaveTransaction({
        from: setup.deployer.address,
        to: setup.offRamp.address,
        success: true,
      })

      const report = setup.createExecuteReport([message])
      await setup.executeReportExpectingFailure(
        report,
        of.OffRamp.Errors['OffRamp_Error.SubjectCursed'],
      )

      // Uncurse source chain
      result = await setup.offRamp.sendOffRampUpdateCursedSubjects(
        setup.deployer.getSender(),
        toNano('0.5'),
        {
          cursedSubjects: of.CursedSubjects.create({ data: new Set([]) }),
        },
      )
      expect(result.transactions).toHaveTransaction({
        from: setup.deployer.address,
        to: setup.offRamp.address,
        success: true,
      })
    })

    it('should fail when source chain is globally cursed', async () => {
      const message = setup.createTestMessage(1n, 1n, setup.receiver.address)

      // Setup and commit with enabled chain
      await setup.setupOCRConfigs()
      const metadataHash = s.getDefaultMetadataHash(
        ChainSelectors.testselectors.CHAINSEL_EVM_TEST_90000001,
      )
      const rootBytes = any2tvm.messageId(message, metadataHash)
      const root = setup.createMerkleRoot(1n, 1n, rootBytes)
      await setup.commitReport([root])

      // Curse source chain
      let result = await setup.offRamp.sendOffRampUpdateCursedSubjects(
        setup.deployer.getSender(),
        toNano('0.5'),
        {
          cursedSubjects: of.CursedSubjects.create({
            data: new Set([RMNREMOTE_GLOBAL_CURSE_SUBJECT]),
          }),
        },
      )
      expect(result.transactions).toHaveTransaction({
        from: setup.deployer.address,
        to: setup.offRamp.address,
        success: true,
      })

      const report = setup.createExecuteReport([message])
      await setup.executeReportExpectingFailure(
        report,
        of.OffRamp.Errors['OffRamp_Error.SubjectCursed'],
      )

      // Uncurse source chain
      result = await setup.offRamp.sendOffRampUpdateCursedSubjects(
        setup.deployer.getSender(),
        toNano('0.5'),
        {
          cursedSubjects: of.CursedSubjects.create({ data: new Set([]) }),
        },
      )
      expect(result.transactions).toHaveTransaction({
        from: setup.deployer.address,
        to: setup.offRamp.address,
        success: true,
      })
    })

    it('should fail when source chain config does not exist', async () => {
      const unknownChainSelector = 777777n
      const message = setup.createTestMessage(1n, 1n, setup.receiver.address)
      message.header.sourceChainSelector = unknownChainSelector

      await setup.setupOCRConfigs()
      const report = setup.createExecuteReport([message], unknownChainSelector)
      await setup.executeReportExpectingFailure(
        report,
        of.OffRamp.Errors['OffRamp_Error.SourceChainNotEnabled'],
      )
    })

    it('should succeed when valid message matches proof', async () => {
      const message = setup.createTestMessage(1n, 1n, setup.receiver.address)
      await setup.setupAndCommitMessage(message)

      const report = setup.createExecuteReport([message])
      const result = await setup.executeReport(report)

      // Message should be successfully processed to the receiver
      expect(result.transactions).toHaveTransaction({
        from: setup.router.address,
        to: setup.receiver.address,
        success: true,
      })

      assertLog(
        result.transactions,
        setup.receiver.address,
        CCIPLogs.LogTypes.ReceiverCCIPMessageReceived,
        {
          message: of.Any2TVMMessage.create({
            messageId: message.header.messageId,
            sourceChainSelector: ChainSelectors.testselectors.CHAINSEL_EVM_TEST_90000001,
            sender: message.sender,
            data: message.data,
            tokenAmounts: null,
          }),
        },
      )
      assertLog(
        result.transactions,
        setup.offRamp.address,
        CCIPLogs.LogTypes.ExecutionStateChanged,
        {
          messageId: message.header.messageId,
          state: of.ExecutionState.InProgress,
        },
      )
      assertLog(
        result.transactions,
        setup.offRamp.address,
        CCIPLogs.LogTypes.ExecutionStateChanged,
        {
          messageId: message.header.messageId,
          state: of.ExecutionState.Success,
        },
      )
    })

    it('should succeed when tokenless report uses empty outer list [] for offchainTokenData', async () => {
      // A tokenless report may be encoded with offchainTokenData as `[]`
      // (empty outer list) instead of the legacy `[[]]` (one empty inner list).
      // The contract must accept both shapes for backwards compatibility.
      const message = setup.createTestMessage(1n, 1n, setup.receiver.address)
      await setup.setupAndCommitMessage(message)

      const report = setup.createExecuteReport([message], undefined, [])
      const result = await setup.executeReport(report)

      // Message should be successfully processed to the receiver
      expect(result.transactions).toHaveTransaction({
        from: setup.router.address,
        to: setup.receiver.address,
        success: true,
      })
      assertLog(
        result.transactions,
        setup.offRamp.address,
        CCIPLogs.LogTypes.ExecutionStateChanged,
        {
          messageId: message.header.messageId,
          state: of.ExecutionState.Success,
        },
      )
    })

    it('should succeed with big source CrossChainAddress', async () => {
      const bigSourceAddress = FromBuffer(Buffer.alloc(64, 0xaa)) // the 64-byte maximum
      const message = setup.createTestMessage(1n, 1n, setup.receiver.address)
      message.sender = bigSourceAddress // Set the sender to the big address

      await setup.setupAndCommitMessage(message)

      const report = setup.createExecuteReport([message])
      const result = await setup.executeReport(report)

      // Message should be successfully processed to the receiver
      expect(result.transactions).toHaveTransaction({
        from: setup.router.address,
        to: setup.receiver.address,
        success: true,
      })

      assertLog(
        result.transactions,
        setup.receiver.address,
        CCIPLogs.LogTypes.ReceiverCCIPMessageReceived,
        {
          message: of.Any2TVMMessage.create({
            messageId: message.header.messageId,
            sourceChainSelector: ChainSelectors.testselectors.CHAINSEL_EVM_TEST_90000001,
            sender: message.sender,
            data: message.data,
            tokenAmounts: null,
          }),
        },
      )
      assertLog(
        result.transactions,
        setup.offRamp.address,
        CCIPLogs.LogTypes.ExecutionStateChanged,
        {
          messageId: message.header.messageId,
          state: of.ExecutionState.InProgress,
        },
      )
      assertLog(
        result.transactions,
        setup.offRamp.address,
        CCIPLogs.LogTypes.ExecutionStateChanged,
        {
          messageId: message.header.messageId,
          state: of.ExecutionState.Success,
        },
      )
    })

    it('should fail when valid message matches proof but gaslimit is low', async () => {
      const message = setup.createTestMessage(1n, 1n, setup.receiver.address)
      message.gasLimit = toNano('0.0001') // Set very low gas limit to force failure
      await setup.setupAndCommitMessage(message)

      const report = setup.createExecuteReport([message])
      const result = await setup.executeReport(report)

      // The OffRamp rejects the low-gas dispatch, which bounces back to the
      // executor and fails the execution.
      expect(result.transactions).toHaveTransaction({
        to: setup.offRamp.address,
        success: false,
        exitCode: of.OffRamp.Errors['OffRamp_Error.NotEnoughGas'],
        op: of.OffRamp_DispatchValidated.PREFIX,
      })

      assertLog(
        result.transactions,
        setup.offRamp.address,
        CCIPLogs.LogTypes.ExecutionStateChanged,
        {
          messageId: message.header.messageId,
          state: of.ExecutionState.InProgress,
        },
      )
      assertLog(
        result.transactions,
        setup.offRamp.address,
        CCIPLogs.LogTypes.ExecutionStateChanged,
        {
          messageId: message.header.messageId,
          state: of.ExecutionState.Failure,
        },
      )
    })

    it('should emit ExecutionStateChanged: Success when receiver notifies success with non-empty data', async () => {
      const data = [1n] // receiver now accepts data
      const message = setup.createTestMessage(1n, 1n, setup.receiver.address, data)

      await setup.setupAndCommitMessage(message)
      const report = setup.createExecuteReport([message])
      const result = await setup.executeReport(report)

      // Message should be successfully processed by the receiver
      expect(result.transactions).toHaveTransaction({
        from: setup.router.address,
        to: setup.receiver.address,
        value: message.gasLimit,
        success: true,
      })

      expect(result.transactions).toHaveTransaction({
        from: setup.receiver.address,
        to: setup.router.address,
        success: true,
      })

      assertLog(
        result.transactions,
        setup.offRamp.address,
        CCIPLogs.LogTypes.ExecutionStateChanged,
        {
          sourceChainSelector: ChainSelectors.testselectors.CHAINSEL_EVM_TEST_90000001,
          sequenceNumber: 1n,
          messageId: 1n,
          state: of.ExecutionState.InProgress,
        },
      )

      assertLog(
        result.transactions,
        setup.offRamp.address,
        CCIPLogs.LogTypes.ExecutionStateChanged,
        {
          sourceChainSelector: ChainSelectors.testselectors.CHAINSEL_EVM_TEST_90000001,
          sequenceNumber: 1n,
          messageId: 1n,
          state: of.ExecutionState.Success,
        },
      )

      assertLog(
        result.transactions,
        setup.receiver.address,
        CCIPLogs.LogTypes.ReceiverCCIPMessageReceived,
        {
          message: of.Any2TVMMessage.create({
            messageId: message.header.messageId,
            sourceChainSelector: ChainSelectors.testselectors.CHAINSEL_EVM_TEST_90000001,
            sender: message.sender,
            data: message.data,
            tokenAmounts: null,
          }),
        },
      )
    })

    it('should emit ExecutionStateChanged: Success when receiver notifies success with empty data', async () => {
      const message = setup.createTestMessage(1n, 1n, setup.receiver.address) // empty data (Cell.EMPTY)
      await setup.setupAndCommitMessage(message)
      const report = setup.createExecuteReport([message])
      const result = await setup.executeReport(report)

      expect(result.transactions).toHaveTransaction({
        from: setup.router.address,
        to: setup.receiver.address,
        success: true,
      })

      assertLog(
        result.transactions,
        setup.offRamp.address,
        CCIPLogs.LogTypes.ExecutionStateChanged,
        {
          sourceChainSelector: ChainSelectors.testselectors.CHAINSEL_EVM_TEST_90000001,
          sequenceNumber: 1n,
          messageId: 1n,
          state: of.ExecutionState.InProgress,
        },
      )

      assertLog(
        result.transactions,
        setup.offRamp.address,
        CCIPLogs.LogTypes.ExecutionStateChanged,
        {
          sourceChainSelector: ChainSelectors.testselectors.CHAINSEL_EVM_TEST_90000001,
          sequenceNumber: 1n,
          messageId: 1n,
          state: of.ExecutionState.Success,
        },
      )

      assertLog(
        result.transactions,
        setup.receiver.address,
        CCIPLogs.LogTypes.ReceiverCCIPMessageReceived,
        {
          message: of.Any2TVMMessage.create({
            messageId: message.header.messageId,
            sourceChainSelector: ChainSelectors.testselectors.CHAINSEL_EVM_TEST_90000001,
            sender: message.sender,
            data: message.data,
            tokenAmounts: null,
          }),
        },
      )
    })

    describe('should succeed and OffRamp', () => {
      it('should emit ExecutionStateChanged: Failure when receiver rejects message from wrong offRamp', async () => {
        // Deploy a receiver with WRONG offRamp address - it will reject messages from the real offRamp
        let code = await contractCode.ccip.local('ccip.test.receiver')

        const result = await setup.receiver.sendTestReceiverUpdateBehavior(
          setup.deployer.getSender(),
          toNano('0.1'),
          {
            behavior: tr.TestReceiver_Behavior.RejectAll,
          },
        )
        expect(result.transactions).toHaveTransaction({
          from: setup.deployer.address,
          to: setup.receiver.address,
          success: true,
        })

        // Send message to the bad receiver
        const message = setup.createTestMessage(1n, 1n, setup.receiver.address)
        await setup.setupAndCommitMessage(message)
        const report = setup.createExecuteReport([message])
        const executeResult = await setup.executeReport(report)

        // The execute call itself should succeed
        expect(executeResult.transactions).toHaveTransaction({
          from: setup.transmitters[0].address,
          to: setup.offRamp.address,
          success: true,
        })

        // Message should bounce from the bad receiver (wrong offRamp check fails)
        expect(executeResult.transactions).toHaveTransaction({
          from: setup.router.address,
          to: setup.receiver.address,
          success: false,
        })

        // Should emit IN_PROGRESS first
        assertLog(
          executeResult.transactions,
          setup.offRamp.address,
          CCIPLogs.LogTypes.ExecutionStateChanged,
          {
            sourceChainSelector: ChainSelectors.testselectors.CHAINSEL_EVM_TEST_90000001,
            sequenceNumber: 1n,
            messageId: 1n,
            state: of.ExecutionState.InProgress,
          },
        )

        // Should emit FAILURE after bounce
        assertLog(
          executeResult.transactions,
          setup.offRamp.address,
          CCIPLogs.LogTypes.ExecutionStateChanged,
          {
            sourceChainSelector: ChainSelectors.testselectors.CHAINSEL_EVM_TEST_90000001,
            sequenceNumber: 1n,
            messageId: 1n,
            state: of.ExecutionState.Failure,
          },
        )
      })
    })

    it('should return the value of a confirmation the executor rejects to its sender', async () => {
      const message = setup.createTestMessage(1n, 1n, setup.receiver.address)
      await setup.setupAndCommitMessage(message)
      await setup.executeReport(setup.createExecuteReport([message]))

      // The OffRamp's ReceiveExecutionID: the source chain, then the message ID's top 128 bits.
      const messageId = any2tvm.messageId(
        message,
        s.getDefaultMetadataHash(message.header.sourceChainSelector),
      )
      const execId = (message.header.sourceChainSelector << 128n) | (messageId >> (256n - 128n))

      // A stranger confirms the executed message: the executor rejects it.
      const stranger = await blockchain.treasury('stranger')
      const result = await setup.router.sendRouterCCIPReceiveConfirm(
        stranger.getSender(),
        toNano('0.1'),
        { queryId: 9n, execId },
      )

      expect(result.transactions).toHaveTransaction({
        from: setup.offRamp.address,
        op: rx.ReceiveExecutor_CCIPReceiveConfirm.PREFIX,
        success: false,
      })
      expect(result.transactions).toHaveTransaction({
        to: setup.offRamp.address,
        op: 0xfffffffe,
        success: true,
      })
      expect(result.transactions).toHaveTransaction({
        from: setup.offRamp.address,
        to: setup.router.address,
        op: rt.Router_CCIPReceiveConfirmRejectedByExecutor.PREFIX,
        success: true,
      })
      expect(result.transactions).toHaveTransaction({
        from: setup.router.address,
        to: stranger.address,
        op: rt.Router_CCIPReceiveConfirmRejected.PREFIX,
        inMessageBounceable: false,
        value: (v) => v !== undefined && v > 0n,
        body(x) {
          if (!x) return false
          return rt.Router_CCIPReceiveConfirmRejected.fromSlice(x.beginParse()).queryId === 9n
        },
      })
    })

    it('should reject DispatchValidated from non-offramp address', async () => {
      const message = setup.createTestMessage(1n, 1n, setup.receiver.address)
      const metadataHash = s.getDefaultMetadataHash(
        ChainSelectors.testselectors.CHAINSEL_EVM_TEST_90000001,
      )

      const messageIdSlice = beginCell()
        .storeUint(any2tvm.messageId(message, metadataHash), 256)
        .asSlice()
      const execId = messageIdSlice.loadUintBig(192)

      const result = await setup.offRamp.sendOffRampDispatchValidated(
        setup.deployer.getSender(),
        toNano('0.5'),
        {
          message,
          execId: execId,
          effectiveGasLimit: setup.DEFAULT_GAS_LIMIT,
          tokenAmounts: null,
        },
      )

      expect(result.transactions).toHaveTransaction({
        from: setup.deployer.address,
        to: setup.offRamp.address,
        success: false,
        exitCode: of.OffRamp.Errors['OffRamp_Error.MessageNotFromOwnedContract'],
      })
    })

    it('should preserve OffRamp balance through onExecuteSingleReport and onExecuteValidated', async () => {
      const message = setup.createTestMessage(1n, 1n, setup.receiver.address)
      const { root } = await setup.setupAndCommitMessage(message)
      const report = setup.createExecuteReport([message])

      const body = of.OffRamp.createCellOfOffRampExecute({
        reportContext: of.ReportContext.create({
          configDigest: setup.configDigest,
          sequenceBytes: 0x02n,
        }),
        report,
      })

      const txs = await sendMessageAsync(blockchain, setup.transmitters[0].address, {
        to: setup.offRamp.address,
        value: executeValue(message),
        body,
      })

      const { transactions, accountSnapshots } = await captureAccountChanges(blockchain, txs, [
        setup.offRamp.address,
      ])

      // Sanity: happy path executed end-to-end.
      expect(transactions).toHaveTransaction({
        from: setup.router.address,
        to: setup.receiver.address,
        success: true,
      })

      // Handler 1: onExecuteSingleReport — triggered by OffRamp_Execute from the transmitter.
      const executeTX = findTransaction(transactions, {
        from: setup.transmitters[0].address,
        to: setup.offRamp.address,
        success: true,
        op: of.OffRamp_Execute.PREFIX,
      })
      if (!executeTX) throw new Error('OffRamp_Execute transaction not found')
      const executeSnap = accountSnapshots.get(executeTX.lt)
      if (!executeSnap) throw new Error('OffRamp snapshot missing for OffRamp_Execute tx')

      expect(executeSnap.before.balance).toBeGreaterThan(0n)
      // CARRY_ALL_REMAINING_MESSAGE_VALUE keeps the OffRamp's reserve.
      expect(executeSnap.before.balance).toEqual(executeSnap.after.balance)

      // Handler 2: onExecuteValidated — triggered by MerkleRoot forwarding OffRamp_ExecuteValidated.
      const merkleRootAddress = setup.merkleRootAddress(root)
      const validatedTX = findTransaction(transactions, {
        from: merkleRootAddress,
        to: setup.offRamp.address,
        success: true,
        op: of.OffRamp_ExecuteValidated.PREFIX,
      })
      if (!validatedTX) throw new Error('OffRamp_ExecuteValidated transaction not found')
      const validatedSnap = accountSnapshots.get(validatedTX.lt)
      if (!validatedSnap)
        throw new Error('OffRamp snapshot missing for OffRamp_ExecuteValidated tx')

      expect(validatedSnap.before.balance).toBeGreaterThan(0n)
      // reserveToncoinsOnBalance(0, RESERVE_MODE_INCREASE_BY_ORIGINAL_BALANCE) + CARRY_ALL_BALANCE keeps the OffRamp's original balance intact.
      expect(validatedSnap.before.balance).toEqual(validatedSnap.after.balance)
    })
  })

  describe('Manual Execution', () => {
    it('should succeed after permissionlessExecutionThresholdSeconds', async () => {
      const message = setup.createTestMessage(1n, 1n, setup.receiver.address) // empty data (Cell.EMPTY)
      await setup.setupAndCommitMessage(message)
      const report = setup.createExecuteReport([message])

      // Try manual exec when is not enabled
      const manualExecFirstAttempt = await setup.manualExecuteReport(report)
      expect(manualExecFirstAttempt.transactions).toHaveTransaction({
        from: setup.offRamp.address,
        success: false,
        exitCode: mr.MerkleRoot.Errors['MerkleRoot_Error.ManualExecutionNotYetEnabled'],
      })

      // Almost there, still needs to fail
      warpTime(Number(PERMISSIONLESS_EXECUTION_THRESHOLD_SECONDS))

      const manualExecSecondAttempt = await setup.manualExecuteReport(report)
      expect(manualExecSecondAttempt.transactions).toHaveTransaction({
        from: setup.offRamp.address,
        success: false,
        exitCode: mr.MerkleRoot.Errors['MerkleRoot_Error.ManualExecutionNotYetEnabled'],
      })

      // One more sec and we are ready to go
      warpTime(1)

      const manualExecThirdAttempt = await setup.manualExecuteReport(report, undefined, true)
      expect(manualExecThirdAttempt.transactions).toHaveTransaction({
        from: setup.router.address,
        to: setup.receiver.address,
        value: message.gasLimit,
        success: true,
      })

      assertLog(
        manualExecThirdAttempt.transactions,
        setup.offRamp.address,
        CCIPLogs.LogTypes.ExecutionStateChanged,
        {
          sourceChainSelector: ChainSelectors.testselectors.CHAINSEL_EVM_TEST_90000001,
          sequenceNumber: 1n,
          messageId: 1n,
          state: of.ExecutionState.InProgress,
        },
      )

      assertLog(
        manualExecThirdAttempt.transactions,
        setup.offRamp.address,
        CCIPLogs.LogTypes.ExecutionStateChanged,
        {
          sourceChainSelector: ChainSelectors.testselectors.CHAINSEL_EVM_TEST_90000001,
          sequenceNumber: 1n,
          messageId: 1n,
          state: of.ExecutionState.Success,
        },
      )

      assertLog(
        manualExecThirdAttempt.transactions,
        setup.receiver.address,
        CCIPLogs.LogTypes.ReceiverCCIPMessageReceived,
        {
          message: of.Any2TVMMessage.create({
            messageId: message.header.messageId,
            sourceChainSelector: ChainSelectors.testselectors.CHAINSEL_EVM_TEST_90000001,
            sender: message.sender,
            data: message.data,
            tokenAmounts: null,
          }),
        },
      )
    })

    it('should succeed when receiver initially fails', async () => {
      const message = setup.createTestMessage(1n, 1n, setup.receiver.address) // empty data (Cell.EMPTY)
      await setup.setupAndCommitMessage(message)
      const report = setup.createExecuteReport([message])

      const result = await setup.receiver.sendTestReceiverUpdateBehavior(
        setup.deployer.getSender(),
        toNano('0.1'),
        {
          behavior: tr.TestReceiver_Behavior.RejectAll,
        },
      )
      expect(result.transactions).toHaveTransaction({
        from: setup.deployer.address,
        to: setup.receiver.address,
        success: true,
      })

      const result2 = await setup.executeReport(report)
      expect(result2.transactions).toHaveTransaction({
        from: setup.router.address,
        to: setup.receiver.address,
        success: false,
      })

      assertLog(
        result2.transactions,
        setup.offRamp.address,
        CCIPLogs.LogTypes.ExecutionStateChanged,
        {
          sourceChainSelector: ChainSelectors.testselectors.CHAINSEL_EVM_TEST_90000001,
          sequenceNumber: 1n,
          messageId: 1n,
          state: of.ExecutionState.Failure,
        },
      )

      const result3 = await setup.receiver.sendTestReceiverUpdateBehavior(
        setup.deployer.getSender(),
        toNano('0.1'),
        {
          behavior: tr.TestReceiver_Behavior.Accept,
        },
      )
      expect(result3.transactions).toHaveTransaction({
        from: setup.deployer.address,
        to: setup.receiver.address,
        success: true,
      })

      //try manual exec
      const gasOverride = { receiverExecutionGasLimit: toNano('0.05') }
      const result4 = await setup.manualExecuteReport(report, gasOverride, true)

      expect(result4.transactions).toHaveTransaction({
        from: setup.router.address,
        to: setup.receiver.address,
        value: gasOverride.receiverExecutionGasLimit,
        success: true,
      })

      assertLog(
        result4.transactions,
        setup.offRamp.address,
        CCIPLogs.LogTypes.ExecutionStateChanged,
        {
          sourceChainSelector: ChainSelectors.testselectors.CHAINSEL_EVM_TEST_90000001,
          sequenceNumber: 1n,
          messageId: 1n,
          state: of.ExecutionState.InProgress,
        },
      )

      assertLog(
        result4.transactions,
        setup.offRamp.address,
        CCIPLogs.LogTypes.ExecutionStateChanged,
        {
          sourceChainSelector: ChainSelectors.testselectors.CHAINSEL_EVM_TEST_90000001,
          sequenceNumber: 1n,
          messageId: 1n,
          state: of.ExecutionState.Success,
        },
      )

      assertLog(
        result4.transactions,
        setup.receiver.address,
        CCIPLogs.LogTypes.ReceiverCCIPMessageReceived,
        {
          message: of.Any2TVMMessage.create({
            messageId: message.header.messageId,
            sourceChainSelector: ChainSelectors.testselectors.CHAINSEL_EVM_TEST_90000001,
            sender: message.sender,
            data: message.data,
            tokenAmounts: null,
          }),
        },
      )
    })

    it('should fail manual execute when gasOverride is lower than original gasLimit', async () => {
      const message = setup.createTestMessage(1n, 1n, setup.receiver.address) // empty data (Cell.EMPTY)
      await setup.setupAndCommitMessage(message)
      const report = setup.createExecuteReport([message])
      const result = await setup.receiver.sendTestReceiverUpdateBehavior(
        setup.deployer.getSender(),
        toNano('0.1'),
        {
          behavior: tr.TestReceiver_Behavior.RejectAll,
        },
      )
      expect(result.transactions).toHaveTransaction({
        from: setup.deployer.address,
        to: setup.receiver.address,
        success: true,
      })

      const result2 = await setup.executeReport(report)
      expect(result2.transactions).toHaveTransaction({
        from: setup.router.address,
        to: setup.receiver.address,
        success: false,
      })

      assertLog(
        result2.transactions,
        setup.offRamp.address,
        CCIPLogs.LogTypes.ExecutionStateChanged,
        {
          sourceChainSelector: ChainSelectors.testselectors.CHAINSEL_EVM_TEST_90000001,
          sequenceNumber: 1n,
          messageId: 1n,
          state: of.ExecutionState.Failure,
        },
      )

      const result3 = await setup.receiver.sendTestReceiverUpdateBehavior(
        setup.deployer.getSender(),
        toNano('0.1'),
        {
          behavior: tr.TestReceiver_Behavior.Accept,
        },
      )
      expect(result3.transactions).toHaveTransaction({
        from: setup.deployer.address,
        to: setup.receiver.address,
        success: true,
      })

      const gasOverride = { receiverExecutionGasLimit: message.gasLimit - 100n }

      // Rejected by the OffRamp before the root is asked to validate (and mark) the message.
      const result4 = await setup.manualExecuteReport(report, gasOverride, false)
      expect(result4.transactions).toHaveTransaction({
        from: setup.transmitters[0].address,
        to: setup.offRamp.address,
        exitCode: of.OffRamp.Errors['OffRamp_Error.InvalidManualExecutionGasLimit'],
        success: false,
      })
      expect(result4.transactions).not.toHaveTransaction({ op: mr.MerkleRoot_Validate.PREFIX })
    })

    it('should reject manual execute when gasOverride is lower than original gasLimit, allowing retry', async () => {
      const message = setup.createTestMessage(1n, 1n, setup.receiver.address) // empty data (Cell.EMPTY)
      await setup.setupAndCommitMessage(message)
      const report = setup.createExecuteReport([message])

      // 1. First DON execution: make the receiver reject so the message
      //    ends in Failure.
      await setup.receiver.sendTestReceiverUpdateBehavior(
        setup.deployer.getSender(),
        toNano('0.1'),
        {
          behavior: tr.TestReceiver_Behavior.RejectAll,
        },
      )
      await setup.executeReport(report)

      // Warp time past the permissionless execution threshold so manual exec is allowed.
      warpTime(Number(PERMISSIONLESS_EXECUTION_THRESHOLD_SECONDS) + 1)

      // 2. Manual execute with a receiverExecutionGasLimit lower than the
      //    message gasLimit.
      //    The OffRamp rejects it before the root is asked to validate the message.
      const badGasOverride = { receiverExecutionGasLimit: message.gasLimit - 100n }
      const badResult = await setup.manualExecuteReport(report, badGasOverride, false)
      expect(badResult.transactions).toHaveTransaction({
        from: setup.transmitters[0].address,
        to: setup.offRamp.address,
        exitCode: of.OffRamp.Errors['OffRamp_Error.InvalidManualExecutionGasLimit'],
        success: false,
      })
      expect(badResult.transactions).not.toHaveTransaction({ op: mr.MerkleRoot_Validate.PREFIX })

      await setup.receiver.sendTestReceiverUpdateBehavior(
        setup.deployer.getSender(),
        toNano('0.1'),
        {
          behavior: tr.TestReceiver_Behavior.Accept,
        },
      )

      const goodGasOverride = { receiverExecutionGasLimit: message.gasLimit + toNano('0.01') }
      const retryResult = await setup.manualExecuteReport(report, goodGasOverride, true)

      expect(retryResult.transactions).toHaveTransaction({
        from: setup.router.address,
        to: setup.receiver.address,
        value: goodGasOverride.receiverExecutionGasLimit,
        success: true,
      })

      assertLog(
        retryResult.transactions,
        setup.offRamp.address,
        CCIPLogs.LogTypes.ExecutionStateChanged,
        {
          sourceChainSelector: ChainSelectors.testselectors.CHAINSEL_EVM_TEST_90000001,
          sequenceNumber: 1n,
          messageId: 1n,
          state: of.ExecutionState.Success,
        },
      )
    })

    it('should retry a message whose first (Untouched) execution failed OffRamp validation', async () => {
      // Regression: a failed first attempt (root state Untouched) used to bounce back to the root,
      // which marked the message Failure while the ReceiveExecutor deploy was reverted. A retry
      // arrives with executionState=Failure and does not deploy the executor, so the message could
      // never be executed. Invalid gas overrides are now rejected by the OffRamp before the root is
      // involved, so the message stays Untouched and the retry deploys the executor.
      const message = setup.createTestMessage(1n, 1n, setup.receiver.address) // empty data (Cell.EMPTY)
      await setup.setupAndCommitMessage(message)
      const report = setup.createExecuteReport([message])

      // Manual execution is the first attempt, so the root still holds the message as Untouched.
      warpTime(Number(PERMISSIONLESS_EXECUTION_THRESHOLD_SECONDS) + 1)

      // 1. First attempt with a token gas override on a message without token transfers: the
      //    OffRamp rejects it with ManualExecutionGasAmountCountMismatch.
      const first = await setup.offRamp.sendOffRampManuallyExecute(
        setup.transmitters[0].getSender(),
        toNano('0.5'),
        {
          report,
          gasOverride: of.GasOverride.create({
            receiverExecutionGasLimit: 0n,
            tokenGasOverrides: [toNano('0.01')], // mismatch: message has 0 token transfers
          }),
        },
      )
      expect(first.transactions).toHaveTransaction({
        from: setup.transmitters[0].address,
        to: setup.offRamp.address,
        exitCode: of.OffRamp.Errors['OffRamp_Error.ManualExecutionGasAmountCountMismatch'],
        success: false,
      })
      expect(first.transactions).not.toHaveTransaction({ op: mr.MerkleRoot_Validate.PREFIX })

      // 2. Retry without an override: the message must reach the receiver and succeed.
      const retry = await setup.manualExecuteReport(report)
      expect(retry.transactions).toHaveTransaction({
        from: setup.router.address,
        to: setup.receiver.address,
        value: message.gasLimit,
        success: true,
      })
      assertLog(
        retry.transactions,
        setup.offRamp.address,
        CCIPLogs.LogTypes.ExecutionStateChanged,
        {
          sourceChainSelector: ChainSelectors.testselectors.CHAINSEL_EVM_TEST_90000001,
          sequenceNumber: 1n,
          messageId: 1n,
          state: of.ExecutionState.Success,
        },
      )
    })

    it('should deploy the executor on a retry after the OffRamp bounced the first attempt', async () => {
      // Regression: when OffRamp_ExecuteValidated bounces (anything throwing in
      // onExecuteValidated, in the compute or action phase), the executor deploy it carried is
      // reverted while the root marks the message Failure. The retry must still deploy the
      // executor, or the message can never be executed.
      const message = setup.createTestMessage(1n, 1n, setup.receiver.address) // empty data (Cell.EMPTY)
      const { root } = await setup.setupAndCommitMessage(message)
      const rootAddress = setup.merkleRootAddress(root)
      const report = setup.createExecuteReport([message])

      // Manual execution is the first attempt, so the root still holds the message as Untouched.
      warpTime(Number(PERMISSIONLESS_EXECUTION_THRESHOLD_SECONDS) + 1)

      // 1. First attempt: once the root has validated the message, the OffRamp rejects
      //    OffRamp_ExecuteValidated (it is temporarily replaced by a contract that bounces
      //    everything) and is restored right after.
      const bouncerCode = await contractCode.ccip.local('tests.mock.Bouncer')
      // Snapshot serialized: getContract() returns a cached, mutable instance.
      let savedOffRamp: Cell | undefined
      let phase: 'validate' | 'bounce' | 'done' = 'validate'
      const txs = await sendMessageAsync(blockchain, setup.transmitters[0].address, {
        to: setup.offRamp.address,
        value: toNano('0.5'),
        body: of.OffRamp_ManuallyExecute.toCell(
          of.OffRamp_ManuallyExecute.create({ report, gasOverride: of.GasOverride.create({}) }),
        ),
      })
      const first: Awaited<ReturnType<Blockchain['sendMessage']>>['transactions'] = []
      for await (const tx of txs) {
        first.push(tx)
        const info = tx.inMessage?.info
        if (info?.type !== 'internal') continue
        if (phase === 'validate' && info.dest.equals(rootAddress)) {
          // The root validated the message: the OffRamp bounces the OffRamp_ExecuteValidated
          // it answers with.
          const account = (await blockchain.getContract(setup.offRamp.address)).account
          savedOffRamp = beginCell().store(storeShardAccount(account)).endCell()
          await blockchain.setShardAccount(
            setup.offRamp.address,
            createShardAccount({
              address: setup.offRamp.address,
              code: bouncerCode,
              data: Cell.EMPTY,
              balance: account.account!.storage.balance.coins,
            }),
          )
          phase = 'bounce'
        } else if (phase === 'bounce' && info.dest.equals(setup.offRamp.address)) {
          // OffRamp_ExecuteValidated bounced: restore the OffRamp.
          await blockchain.setShardAccount(
            setup.offRamp.address,
            loadShardAccount(savedOffRamp!.beginParse()),
          )
          phase = 'done'
        }
      }
      expect(phase).toBe('done')
      expect(first).toHaveTransaction({
        from: rootAddress,
        to: setup.offRamp.address,
        op: of.OffRamp_ExecuteValidated.PREFIX,
        success: false,
      })
      // The root marked the message Failure on the bounce.
      assertLog(first, setup.offRamp.address, CCIPLogs.LogTypes.ExecutionStateChanged, {
        sourceChainSelector: ChainSelectors.testselectors.CHAINSEL_EVM_TEST_90000001,
        sequenceNumber: 1n,
        messageId: 1n,
        state: of.ExecutionState.Failure,
      })

      // 2. Retry: the executor is deployed and the message is delivered.
      const retry = await setup.manualExecuteReport(report)
      expect(retry.transactions).toHaveTransaction({
        from: setup.offRamp.address,
        deploy: true,
        success: true,
      })
      expect(retry.transactions).toHaveTransaction({
        from: setup.router.address,
        to: setup.receiver.address,
        value: message.gasLimit,
        success: true,
      })
      assertLog(
        retry.transactions,
        setup.offRamp.address,
        CCIPLogs.LogTypes.ExecutionStateChanged,
        {
          sourceChainSelector: ChainSelectors.testselectors.CHAINSEL_EVM_TEST_90000001,
          sequenceNumber: 1n,
          messageId: 1n,
          state: of.ExecutionState.Success,
        },
      )
    })

    it('should ignore gasOverride when 0', async () => {
      const message = setup.createTestMessage(1n, 1n, setup.receiver.address) // empty data (Cell.EMPTY)
      await setup.setupAndCommitMessage(message)
      const report = setup.createExecuteReport([message])
      const result = await setup.receiver.sendTestReceiverUpdateBehavior(
        setup.deployer.getSender(),
        toNano('0.1'),
        {
          behavior: tr.TestReceiver_Behavior.RejectAll,
        },
      )
      expect(result.transactions).toHaveTransaction({
        from: setup.deployer.address,
        to: setup.receiver.address,
        success: true,
      })

      const result2 = await setup.executeReport(report)
      expect(result2.transactions).toHaveTransaction({
        from: setup.router.address,
        to: setup.receiver.address,
        success: false,
      })

      assertLog(
        result2.transactions,
        setup.offRamp.address,
        CCIPLogs.LogTypes.ExecutionStateChanged,
        {
          sourceChainSelector: ChainSelectors.testselectors.CHAINSEL_EVM_TEST_90000001,
          sequenceNumber: 1n,
          messageId: 1n,
          state: of.ExecutionState.Failure,
        },
      )

      const result3 = await setup.receiver.sendTestReceiverUpdateBehavior(
        setup.deployer.getSender(),
        toNano('0.1'),
        {
          behavior: tr.TestReceiver_Behavior.Accept,
        },
      )
      expect(result3.transactions).toHaveTransaction({
        from: setup.deployer.address,
        to: setup.receiver.address,
        success: true,
      })

      const gasOverride = { receiverExecutionGasLimit: 0n }

      const result4 = await setup.manualExecuteReport(report, gasOverride, true)

      expect(result4.transactions).toHaveTransaction({
        from: setup.router.address,
        to: setup.receiver.address,
        value: message.gasLimit,
        success: true,
      })

      assertLog(
        result4.transactions,
        setup.offRamp.address,
        CCIPLogs.LogTypes.ExecutionStateChanged,
        {
          sourceChainSelector: ChainSelectors.testselectors.CHAINSEL_EVM_TEST_90000001,
          sequenceNumber: 1n,
          messageId: 1n,
          state: of.ExecutionState.InProgress,
        },
      )

      assertLog(
        result4.transactions,
        setup.offRamp.address,
        CCIPLogs.LogTypes.ExecutionStateChanged,
        {
          sourceChainSelector: ChainSelectors.testselectors.CHAINSEL_EVM_TEST_90000001,
          sequenceNumber: 1n,
          messageId: 1n,
          state: of.ExecutionState.Success,
        },
      )

      assertLog(
        result4.transactions,
        setup.receiver.address,
        CCIPLogs.LogTypes.ReceiverCCIPMessageReceived,
        {
          message: of.Any2TVMMessage.create({
            messageId: message.header.messageId,
            sourceChainSelector: ChainSelectors.testselectors.CHAINSEL_EVM_TEST_90000001,
            sender: message.sender,
            data: message.data,
            tokenAmounts: null,
          }),
        },
      )
    })
  })

  describe('Commit multiple messages in one root and execute with proof', () => {
    it('Test commit two messages in one root and execute first message with proof', async () => {
      const message1 = setup.createTestMessage(1n, 1n, setup.receiver.address)
      const message2 = setup.createTestMessage(2n, 2n, setup.receiver.address)
      const metadataHash = s.getDefaultMetadataHash(
        ChainSelectors.testselectors.CHAINSEL_EVM_TEST_90000001,
      )

      // Generate message IDs
      const messageId1 = any2tvm.messageId(message1, metadataHash)
      const messageId2 = any2tvm.messageId(message2, metadataHash)

      // Create merkle tree with both messages
      const merkleHelper = new MerkleHelper()

      const { proof, root: rootBytes } = merkleHelper.createTreeAndProve(
        [messageId1, messageId2],
        [0],
      )

      const root = setup.createMerkleRoot(1n, 2n, rootBytes)

      await setup.setupOCRConfigs()
      await setup.commitReport([root])

      // Convert proof to proofFlagBits format
      let proofFlagBits = 0n
      for (let i = 0; i < proof.sourceFlags.length; i++) {
        if (proof.sourceFlags[i]) {
          proofFlagBits |= 1n << BigInt(i)
        }
      }

      // Execute first message with proof
      const report = of.ExecutionReport.create({
        sourceChainSelector: ChainSelectors.testselectors.CHAINSEL_EVM_TEST_90000001,
        messages: [message1],
        offchainTokenData: [[]],
        proofs: proof.hashes,
        proofFlagBits,
      })

      const result = await setup.executeReport(report)

      // First message should be successfully processed
      expect(result.transactions).toHaveTransaction({
        from: setup.router.address,
        to: setup.receiver.address,
        success: true,
      })

      assertLog(
        result.transactions,
        setup.offRamp.address,
        CCIPLogs.LogTypes.ExecutionStateChanged,
        {
          sourceChainSelector: ChainSelectors.testselectors.CHAINSEL_EVM_TEST_90000001,
          sequenceNumber: 1n,
          messageId: 1n,
          state: of.ExecutionState.Success,
        },
      )
    })

    it('Test commit two messages in one root and execute second message with proof', async () => {
      const message1 = setup.createTestMessage(1n, 1n, setup.receiver.address)
      const message2 = setup.createTestMessage(2n, 2n, setup.receiver.address)
      const metadataHash = s.getDefaultMetadataHash(
        ChainSelectors.testselectors.CHAINSEL_EVM_TEST_90000001,
      )

      // Generate message IDs
      const messageId1 = any2tvm.messageId(message1, metadataHash)
      const messageId2 = any2tvm.messageId(message2, metadataHash)

      // Create merkle tree with both messages
      const merkleHelper = new MerkleHelper()

      const { proof, root: rootBytes } = merkleHelper.createTreeAndProve(
        [messageId1, messageId2],
        [1],
      )

      const root = setup.createMerkleRoot(1n, 2n, rootBytes)

      await setup.setupOCRConfigs()
      await setup.commitReport([root])

      // Convert proof to proofFlagBits format
      let proofFlagBits = 0n
      for (let i = 0; i < proof.sourceFlags.length; i++) {
        if (proof.sourceFlags[i]) {
          proofFlagBits |= 1n << BigInt(i)
        }
      }

      // Execute second message with proof
      const report = of.ExecutionReport.create({
        sourceChainSelector: ChainSelectors.testselectors.CHAINSEL_EVM_TEST_90000001,
        messages: [message2],
        offchainTokenData: [[]],
        proofs: proof.hashes,
        proofFlagBits,
      })

      const result = await setup.executeReport(report)

      // Second message should be successfully processed
      expect(result.transactions).toHaveTransaction({
        from: setup.router.address,
        to: setup.receiver.address,
        success: true,
      })

      assertLog(
        result.transactions,
        setup.offRamp.address,
        CCIPLogs.LogTypes.ExecutionStateChanged,
        {
          sourceChainSelector: ChainSelectors.testselectors.CHAINSEL_EVM_TEST_90000001,
          sequenceNumber: 2n,
          messageId: 2n,
          state: of.ExecutionState.Success,
        },
      )
    })

    it('Test commit two messages in one root and execute both messages sequentially', async () => {
      const message1 = setup.createTestMessage(1n, 1n, setup.receiver.address)
      const message2 = setup.createTestMessage(2n, 2n, setup.receiver.address)
      const metadataHash = s.getDefaultMetadataHash(
        ChainSelectors.testselectors.CHAINSEL_EVM_TEST_90000001,
      )

      // Generate message IDs
      const messageId1 = any2tvm.messageId(message1, metadataHash)
      const messageId2 = any2tvm.messageId(message2, metadataHash)

      // Create merkle tree with both messages - IMPORTANT: We create it once and reuse for both proofs
      const merkleHelper = new MerkleHelper()

      const tree = merkleHelper.createTree([messageId1, messageId2])
      const rootBytes = tree.getRoot()
      const root = setup.createMerkleRoot(1n, 2n, rootBytes)

      await setup.setupOCRConfigs()
      await setup.commitReport([root])

      // Execute first message
      {
        const proof = tree.prove([0])
        let proofFlagBits = 0n
        for (let i = 0; i < proof.sourceFlags.length; i++) {
          if (proof.sourceFlags[i]) {
            proofFlagBits |= 1n << BigInt(i)
          }
        }

        const report = of.ExecutionReport.create({
          sourceChainSelector: ChainSelectors.testselectors.CHAINSEL_EVM_TEST_90000001,
          messages: [message1],
          offchainTokenData: [[]],
          proofs: proof.hashes,
          proofFlagBits,
        })

        const result = await setup.executeReport(report)

        expect(result.transactions).toHaveTransaction({
          from: setup.router.address,
          to: setup.receiver.address,
          success: true,
        })

        assertLog(
          result.transactions,
          setup.offRamp.address,
          CCIPLogs.LogTypes.ExecutionStateChanged,
          {
            sourceChainSelector: ChainSelectors.testselectors.CHAINSEL_EVM_TEST_90000001,
            sequenceNumber: 1n,
            messageId: 1n,
            state: of.ExecutionState.Success,
          },
        )
      }

      // Execute second message
      {
        const proof = tree.prove([1])
        let proofFlagBits = 0n
        for (let i = 0; i < proof.sourceFlags.length; i++) {
          if (proof.sourceFlags[i]) {
            proofFlagBits |= 1n << BigInt(i)
          }
        }

        const report = of.ExecutionReport.create({
          sourceChainSelector: ChainSelectors.testselectors.CHAINSEL_EVM_TEST_90000001,
          messages: [message2],
          offchainTokenData: [[]],
          proofs: proof.hashes,
          proofFlagBits,
        })

        const result = await setup.executeReport(report)

        expect(result.transactions).toHaveTransaction({
          from: setup.router.address,
          to: setup.receiver.address,
          success: true,
        })

        assertLog(
          result.transactions,
          setup.offRamp.address,
          CCIPLogs.LogTypes.ExecutionStateChanged,
          {
            sourceChainSelector: ChainSelectors.testselectors.CHAINSEL_EVM_TEST_90000001,
            sequenceNumber: 2n,
            messageId: 2n,
            state: of.ExecutionState.Success,
          },
        )
      }
    })

    it('Test execute with wrong proof fails', async () => {
      const message1 = setup.createTestMessage(1n, 1n, setup.receiver.address)
      const message2 = setup.createTestMessage(2n, 2n, setup.receiver.address)
      const metadataHash = s.getDefaultMetadataHash(
        ChainSelectors.testselectors.CHAINSEL_EVM_TEST_90000001,
      )

      // Generate message IDs
      const messageId1 = any2tvm.messageId(message1, metadataHash)
      const messageId2 = any2tvm.messageId(message2, metadataHash)

      // Create merkle tree with both messages
      const merkleHelper = new MerkleHelper()

      const tree = merkleHelper.createTree([messageId1, messageId2])
      const rootBytes = tree.getRoot()
      const root = setup.createMerkleRoot(1n, 2n, rootBytes)

      await setup.setupOCRConfigs()
      await setup.commitReport([root])

      // Get proof for message2 but try to execute message1 (wrong proof)
      const proof = tree.prove([1])
      let proofFlagBits = 0n
      for (let i = 0; i < proof.sourceFlags.length; i++) {
        if (proof.sourceFlags[i]) {
          proofFlagBits |= 1n << BigInt(i)
        }
      }

      // Try to execute first message with wrong proof (proof for message2)
      const report = of.ExecutionReport.create({
        sourceChainSelector: ChainSelectors.testselectors.CHAINSEL_EVM_TEST_90000001,
        messages: [message1],
        offchainTokenData: [[]],
        proofs: proof.hashes,
        proofFlagBits,
      })

      const result = await setup.offRamp.sendOffRampExecute(
        setup.transmitters[0].getSender(),
        toNano('0.5'),
        {
          reportContext: of.ReportContext.create({
            configDigest: setup.configDigest,
            sequenceBytes: 0x02n,
          }),
          report,
        },
      )

      // The execute call itself should succeed but message verification should fail
      expect(result.transactions).toHaveTransaction({
        from: setup.transmitters[0].address,
        to: setup.offRamp.address,
        success: true,
      })

      // Should have a failed transaction (proof verification failure)
      expect(result.transactions).toHaveTransaction({
        from: setup.offRamp.address,
        success: false,
      })

      // Message should not reach the receiver
      expect(result.transactions).not.toHaveTransaction({
        from: setup.router.address,
        to: setup.receiver.address,
      })
    })

    it('Test commit three messages in one root and execute middle message with proof', async () => {
      const message1 = setup.createTestMessage(1n, 1n, setup.receiver.address)
      const message2 = setup.createTestMessage(2n, 2n, setup.receiver.address)
      const message3 = setup.createTestMessage(3n, 3n, setup.receiver.address)
      const metadataHash = s.getDefaultMetadataHash(
        ChainSelectors.testselectors.CHAINSEL_EVM_TEST_90000001,
      )

      // Generate message IDs
      const messageId1 = any2tvm.messageId(message1, metadataHash)
      const messageId2 = any2tvm.messageId(message2, metadataHash)
      const messageId3 = any2tvm.messageId(message3, metadataHash)

      // Create merkle tree with all three messages
      const merkleHelper = new MerkleHelper()

      const { proof, root: rootBytes } = merkleHelper.createTreeAndProve(
        [messageId1, messageId2, messageId3],
        [1],
      )

      const root = setup.createMerkleRoot(1n, 3n, rootBytes)

      await setup.setupOCRConfigs()
      await setup.commitReport([root])

      // Convert proof to proofFlagBits format
      let proofFlagBits = 0n
      for (let i = 0; i < proof.sourceFlags.length; i++) {
        if (proof.sourceFlags[i]) {
          proofFlagBits |= 1n << BigInt(i)
        }
      }

      // Execute middle message with proof
      const report = of.ExecutionReport.create({
        sourceChainSelector: ChainSelectors.testselectors.CHAINSEL_EVM_TEST_90000001,
        messages: [message2],
        offchainTokenData: [[]],
        proofs: proof.hashes,
        proofFlagBits,
      })

      const result = await setup.executeReport(report)

      // Middle message should be successfully processed
      expect(result.transactions).toHaveTransaction({
        from: setup.router.address,
        to: setup.receiver.address,
        success: true,
      })

      assertLog(
        result.transactions,
        setup.offRamp.address,
        CCIPLogs.LogTypes.ExecutionStateChanged,
        {
          sourceChainSelector: ChainSelectors.testselectors.CHAINSEL_EVM_TEST_90000001,
          sequenceNumber: 2n,
          messageId: 2n,
          state: of.ExecutionState.Success,
        },
      )
    })

    it('Test commit five messages in one root and execute each individually with proofs', async () => {
      // Create 5 messages
      const messages = [
        setup.createTestMessage(1n, 1n, setup.receiver.address),
        setup.createTestMessage(2n, 2n, setup.receiver.address),
        setup.createTestMessage(3n, 3n, setup.receiver.address),
        setup.createTestMessage(4n, 4n, setup.receiver.address),
        setup.createTestMessage(5n, 5n, setup.receiver.address),
      ]

      const metadataHash = s.getDefaultMetadataHash(
        ChainSelectors.testselectors.CHAINSEL_EVM_TEST_90000001,
      )

      // Generate message IDs for all messages
      const messageIds = messages.map((msg) => any2tvm.messageId(msg, metadataHash))

      // Create merkle tree with all five messages
      const merkleHelper = new MerkleHelper()

      const tree = merkleHelper.createTree(messageIds)
      const rootBytes = tree.getRoot()
      const root = setup.createMerkleRoot(1n, 5n, rootBytes)

      await setup.setupOCRConfigs()
      await setup.commitReport([root])

      // Execute each message individually with its proof
      for (let i = 0; i < messages.length; i++) {
        const message = messages[i]
        const proof = tree.prove([i])

        // Convert proof to proofFlagBits format
        let proofFlagBits = 0n
        for (let j = 0; j < proof.sourceFlags.length; j++) {
          if (proof.sourceFlags[j]) {
            proofFlagBits |= 1n << BigInt(j)
          }
        }

        const report = of.ExecutionReport.create({
          sourceChainSelector: ChainSelectors.testselectors.CHAINSEL_EVM_TEST_90000001,
          messages: [message],
          offchainTokenData: [[]],
          proofs: proof.hashes,
          proofFlagBits,
        })

        const result = await setup.executeReport(report)

        // Each message should be successfully processed
        expect(result.transactions).toHaveTransaction({
          from: setup.router.address,
          to: setup.receiver.address,
          success: true,
        })

        assertLog(
          result.transactions,
          setup.offRamp.address,
          CCIPLogs.LogTypes.ExecutionStateChanged,
          {
            sourceChainSelector: ChainSelectors.testselectors.CHAINSEL_EVM_TEST_90000001,
            sequenceNumber: BigInt(i + 1),
            messageId: BigInt(i + 1),
            state: of.ExecutionState.Success,
          },
        )
      }
    })

    it('Test commit five messages and execute them in non-sequential order', async () => {
      // Create 5 messages
      const messages = [
        setup.createTestMessage(1n, 1n, setup.receiver.address),
        setup.createTestMessage(2n, 2n, setup.receiver.address),
        setup.createTestMessage(3n, 3n, setup.receiver.address),
        setup.createTestMessage(4n, 4n, setup.receiver.address),
        setup.createTestMessage(5n, 5n, setup.receiver.address),
      ]

      const metadataHash = s.getDefaultMetadataHash(
        ChainSelectors.testselectors.CHAINSEL_EVM_TEST_90000001,
      )

      // Generate message IDs for all messages
      const messageIds = messages.map((msg) => any2tvm.messageId(msg, metadataHash))

      // Create merkle tree with all five messages
      const merkleHelper = new MerkleHelper()

      const tree = merkleHelper.createTree(messageIds)
      const rootBytes = tree.getRoot()
      const root = setup.createMerkleRoot(1n, 5n, rootBytes)

      await setup.setupOCRConfigs()
      await setup.commitReport([root])

      // Execute messages in non-sequential order: 3rd, 1st, 5th, 2nd, 4th
      const executionOrder = [2, 0, 4, 1, 3]

      for (const index of executionOrder) {
        const message = messages[index]
        const proof = tree.prove([index])

        // Convert proof to proofFlagBits format
        let proofFlagBits = 0n
        for (let j = 0; j < proof.sourceFlags.length; j++) {
          if (proof.sourceFlags[j]) {
            proofFlagBits |= 1n << BigInt(j)
          }
        }

        const report = of.ExecutionReport.create({
          sourceChainSelector: ChainSelectors.testselectors.CHAINSEL_EVM_TEST_90000001,
          messages: [message],
          offchainTokenData: [[]],
          proofs: proof.hashes,
          proofFlagBits,
        })

        const result = await setup.executeReport(report)

        // Each message should be successfully processed
        expect(result.transactions).toHaveTransaction({
          from: setup.router.address,
          to: setup.receiver.address,
          success: true,
        })

        assertLog(
          result.transactions,
          setup.offRamp.address,
          CCIPLogs.LogTypes.ExecutionStateChanged,
          {
            sourceChainSelector: ChainSelectors.testselectors.CHAINSEL_EVM_TEST_90000001,
            sequenceNumber: BigInt(index + 1),
            messageId: BigInt(index + 1),
            state: of.ExecutionState.Success,
          },
        )
      }
    })
  })

  describe('Token transfer execution', () => {
    let setup: OffRampWithTokenPoolTestSetup

    beforeAll(async () => {
      setup = await s.OffRampWithTokenPoolTestSetup.Init(blockchain)
    })

    beforeEach(async () => {
      await setup.SetupContracts()
    }, 60000) // setup can take a while, since we deploy contracts

    it('executes a token transfer end to end', async () => {
      const message = setup.createTestMessageWithToken()

      await setup.setupAndCommitMessage(message)
      const report = setup.createExecuteReport([message])
      const result = await setup.executeReport(report)

      // 1. OffRamp -> ReceiveExecutor (deploy + InitExecute)
      const executorAddress = setup.receiveExecutorAddress(message)
      expect(result.transactions).toHaveTransaction({
        from: setup.offRamp.address,
        to: executorAddress,
        deploy: true,
        success: true,
      })

      // 2. ReceiveExecutor -> TokenAdminRegistry -> entry -> TokenAdminRegistry -> ReceiveExecutor
      const entryAddress = setup.tokenRegistryAddress()
      expect(result.transactions).toHaveTransaction({
        from: executorAddress,
        to: setup.tokenAdminRegistry,
        op: tar.TokenAdminRegistry_GetTokenInfo.PREFIX,
        success: true,
      })
      expect(result.transactions).toHaveTransaction({
        from: setup.tokenAdminRegistry,
        to: entryAddress,
        op: trg.TokenAdminRegistryEntry_MessageFromRoot.PREFIX,
        success: true,
      })
      expect(result.transactions).toHaveTransaction({
        from: entryAddress,
        to: setup.tokenAdminRegistry,
        op: tar.TokenAdminRegistryEntry_TokenInfo.PREFIX,
        success: true,
      })
      expect(result.transactions).toHaveTransaction({
        from: setup.tokenAdminRegistry,
        to: executorAddress,
        op: tar.TokenAdminRegistry_TokenInfo.PREFIX,
        success: true,
      })

      // 3. ReceiveExecutor -> OffRamp (ReleaseOrMint) -> Router (relay) -> TokenPool
      expect(result.transactions).toHaveTransaction({
        from: executorAddress,
        to: setup.offRamp.address,
        op: of.OffRamp_ReleaseOrMint.PREFIX,
        success: true,
      })
      expect(result.transactions).toHaveTransaction({
        from: setup.offRamp.address,
        to: setup.router.address,
        op: rt.Router_RelayReleaseOrMint.PREFIX,
        success: true,
        // The relay carries the caller of Execute, so the jetton's unused TON returns to it.
        body: (body) =>
          !!body &&
          rt.Router_RelayReleaseOrMint.fromSlice(body.beginParse()).sendExcessesTo.equals(
            setup.transmitters[0].address,
          ),
      })
      expect(result.transactions).toHaveTransaction({
        from: setup.router.address,
        to: setup.tokenPool.address,
        op: tp.TokenPool_ReleaseOrMint.PREFIX,
        success: true,
      })

      // 4. The Router deploys the receiver's deposit account, which learns its jetton wallet from the token.
      const receiverAccount = setup.receiverDepositAccount()
      expect(result.transactions).toHaveTransaction({
        from: setup.router.address,
        to: receiverAccount,
        deploy: true,
        success: true,
      })
      expect(result.transactions).toHaveTransaction({
        from: receiverAccount,
        to: setup.router.address,
        op: deposit.DepositAccount_Initialized.PREFIX,
        success: true,
      })
      expect(result.transactions).toHaveTransaction({
        from: receiverAccount,
        to: setup.token,
        op: deposit.RequestWalletAddress.PREFIX,
        success: true,
      })
      expect(result.transactions).toHaveTransaction({
        from: setup.token,
        to: receiverAccount,
        op: deposit.ResponseWalletAddress.PREFIX,
        success: true,
      })

      // 5. The released tokens reach the account, which forwards the notification to the executor.
      expect(result.transactions).toHaveTransaction({
        from: receiverAccount,
        to: executorAddress,
        op: deposit.DepositAccount_ForwardNotification.PREFIX,
        success: true,
      })

      // The receiver's jetton wallet returns the transfer's unused TON to the caller of Execute.
      expect(result.transactions).toHaveTransaction({
        from: await setup.jettonMinter.getWalletAddress(receiverAccount),
        to: setup.transmitters[0].address,
        op: CCT_ReturnExcessesBack.PREFIX,
        success: true,
        value: (v) => v !== undefined && v > 0n,
      })

      // 6. The delivery is reported independently of execution: ReceiveExecutor
      //    -> OffRamp (TokenTransferDelivered) -> Router -> TokenPool, which emits
      //    ReleasedOrMinted and confirms back to the executor.
      expect(result.transactions).toHaveTransaction({
        from: executorAddress,
        to: setup.offRamp.address,
        op: of.OffRamp_TokenTransferDelivered.PREFIX,
        success: true,
        body(body) {
          if (!body) return false
          const delivered = of.OffRamp_TokenTransferDelivered.fromSlice(body.beginParse()).delivered
          return (
            delivered.tokenPool.equals(setup.tokenPool.address) &&
            delivered.transfer.amount === setup.DEFAULT_TOKEN_AMOUNT
          )
        },
      })
      expect(result.transactions).toHaveTransaction({
        from: setup.offRamp.address,
        to: setup.router.address,
        op: rt.Router_TokenTransferDelivered.PREFIX,
        success: true,
      })
      expect(result.transactions).toHaveTransaction({
        from: setup.router.address,
        to: setup.tokenPool.address,
        op: tp.TokenPool_ReleaseOrMintDelivered.PREFIX,
        success: true,
        body(body) {
          if (body?.beginParse().preloadUint(32) !== tp.TokenPool_ReleaseOrMintDelivered.PREFIX)
            return false
          return tp.TokenPool_ReleaseOrMintDelivered.fromSlice(body.beginParse()).replyTo.equals(
            executorAddress,
          )
        },
      })
      expect(result.transactions).toHaveTransaction({
        from: setup.tokenPool.address,
        to: executorAddress,
        op: tp.TokenPool_ReleaseOrMintFinalized.PREFIX,
        success: true,
      })

      // 7. The message has a non-zero gasLimit, so it is dispatched to the
      //    receiver even though it has no data: ReceiveExecutor -> OffRamp
      //    (DispatchValidated) -> Router -> Receiver.
      expect(result.transactions).toHaveTransaction({
        from: executorAddress,
        to: setup.offRamp.address,
        op: of.OffRamp_DispatchValidated.PREFIX,
        success: true,
      })
      expect(result.transactions).toHaveTransaction({
        from: setup.router.address,
        to: setup.receiver.address,
        success: true,
      })

      // 8. Receiver confirms back -> ReceiveExecutor (NotifySuccess) -> OffRamp
      //    -> MerkleRoot (MarkState).
      expect(result.transactions).toHaveTransaction({
        from: executorAddress,
        to: setup.offRamp.address,
        op: of.OffRamp_NotifySuccess.PREFIX,
        success: true,
      })

      // 8. ExecutionStateChanged: InProgress -> Success
      assertLog(
        result.transactions,
        setup.offRamp.address,
        CCIPLogs.LogTypes.ExecutionStateChanged,
        {
          sourceChainSelector: setup.SOURCE_CHAIN_SELECTOR,
          sequenceNumber: 1n,
          messageId: 1n,
          state: of.ExecutionState.InProgress,
        },
      )
      assertLog(
        result.transactions,
        setup.offRamp.address,
        CCIPLogs.LogTypes.ExecutionStateChanged,
        {
          sourceChainSelector: setup.SOURCE_CHAIN_SELECTOR,
          sequenceNumber: 1n,
          messageId: 1n,
          state: of.ExecutionState.Success,
        },
      )

      // The tokens are held by the receiver's deposit account for the token.
      expect(await setup.getTokenBalance()).toEqual(setup.DEFAULT_TOKEN_AMOUNT)
    })

    it('finalizes a pure token transfer with gasLimit 0 without dispatching to the receiver', async () => {
      const message = setup.createTestMessageWithToken()
      message.gasLimit = 0n

      await setup.setupAndCommitMessage(message)
      const report = setup.createExecuteReport([message])
      const result = await setup.executeReport(report)

      const executorAddress = setup.receiveExecutorAddress(message)

      // The released tokens reach the receiver's deposit account, which
      // forwards the notification to the executor.
      expect(result.transactions).toHaveTransaction({
        from: setup.receiverDepositAccount(),
        to: executorAddress,
        op: deposit.DepositAccount_ForwardNotification.PREFIX,
        success: true,
      })

      // Empty data AND gasLimit == 0: the message is finalized right after the
      // delivery, carrying it in NotifySuccess. No DispatchValidated and no
      // CCIPReceive to the receiver.
      expect(result.transactions).not.toHaveTransaction({
        from: executorAddress,
        op: of.OffRamp_DispatchValidated.PREFIX,
      })
      expect(result.transactions).not.toHaveTransaction({
        to: setup.receiver.address,
        op: tr.Receiver_CCIPReceiveV2.PREFIX,
      })
      expect(result.transactions).toHaveTransaction({
        from: executorAddress,
        to: setup.offRamp.address,
        op: of.OffRamp_NotifySuccess.PREFIX,
        success: true,
        body(body) {
          if (!body) return false
          const delivered = of.OffRamp_NotifySuccess.fromSlice(body.beginParse()).delivered
          return (
            delivered != null &&
            delivered.tokenPool.equals(setup.tokenPool.address) &&
            delivered.transfer.amount === setup.DEFAULT_TOKEN_AMOUNT
          )
        },
      })
      assertLog(
        result.transactions,
        setup.offRamp.address,
        CCIPLogs.LogTypes.ExecutionStateChanged,
        {
          sourceChainSelector: setup.SOURCE_CHAIN_SELECTOR,
          sequenceNumber: 1n,
          messageId: 1n,
          state: of.ExecutionState.InProgress,
        },
      )
      assertLog(
        result.transactions,
        setup.offRamp.address,
        CCIPLogs.LogTypes.ExecutionStateChanged,
        {
          sourceChainSelector: setup.SOURCE_CHAIN_SELECTOR,
          sequenceNumber: 1n,
          messageId: 1n,
          state: of.ExecutionState.Success,
        },
      )

      // Verify the receiver actually received the tokens.
      expect(await setup.getTokenBalance()).toEqual(setup.DEFAULT_TOKEN_AMOUNT)
    })

    it('fails a PTT with gasLimit 0 because the OffRamp rejects the low-gas dispatch', async () => {
      const data = snakeData('0xdeadbeef')
      const message = setup.createTestMessageWithToken({ data })
      message.gasLimit = 0n

      await setup.setupAndCommitMessage(message)
      const report = setup.createExecuteReport([message])
      const result = await setup.executeReport(report)

      const executorAddress = setup.receiveExecutorAddress(message)

      // The released tokens reach the receiver's deposit account, which
      // forwards the notification to the executor. Since data is present, the
      // executor reports the delivery and still attempts the dispatch.
      expect(result.transactions).toHaveTransaction({
        from: setup.receiverDepositAccount(),
        to: executorAddress,
        op: deposit.DepositAccount_ForwardNotification.PREFIX,
        success: true,
      })
      expect(result.transactions).toHaveTransaction({
        from: executorAddress,
        to: setup.offRamp.address,
        op: of.OffRamp_TokenTransferDelivered.PREFIX,
        success: true,
      })
      // With effectiveGasLimit 0 the OffRamp rejects the dispatch (below
      // minGasLimit); the bounce fails the execution on the executor.
      expect(result.transactions).toHaveTransaction({
        from: executorAddress,
        to: setup.offRamp.address,
        op: of.OffRamp_DispatchValidated.PREFIX,
        success: false,
        exitCode: of.OffRamp.Errors['OffRamp_Error.NotEnoughGas'],
      })

      // The executor notifies failure and the message ends in Failure.
      expect(result.transactions).toHaveTransaction({
        from: executorAddress,
        to: setup.offRamp.address,
        op: of.OffRamp_NotifyFailure.PREFIX,
        success: true,
      })
      assertLog(
        result.transactions,
        setup.offRamp.address,
        CCIPLogs.LogTypes.ExecutionStateChanged,
        {
          sourceChainSelector: setup.SOURCE_CHAIN_SELECTOR,
          sequenceNumber: 1n,
          messageId: 1n,
          state: of.ExecutionState.Failure,
        },
      )

      // The receiver never gets the message.
      expect(result.transactions).not.toHaveTransaction({
        to: setup.receiver.address,
        op: tr.Receiver_CCIPReceiveV2.PREFIX,
      })
    })

    it('rejects a Router_TokenPoolReleaseOrMintFailed from a non-router sender', async () => {
      await setup.setupSourceChainConfig()

      const result = await setup.offRamp.sendRouterTokenPoolReleaseOrMintFailed(
        setup.deployer.getSender(),
        toNano('0.5'),
        {
          queryId: 1n,
          sourceChainSelector: setup.SOURCE_CHAIN_SELECTOR,
          replyTo: setup.deployer.address,
          tokenPool: setup.tokenPool.address,
          errorCode: 0n,
        },
      )

      expect(result.transactions).toHaveTransaction({
        from: setup.deployer.address,
        to: setup.offRamp.address,
        success: false,
        exitCode: of.OffRamp.Errors['OffRamp_Error.Unauthorized'],
      })
    })

    it('rejects a report with non-empty offchainTokenData', async () => {
      const message = setup.createTestMessageWithToken()
      const offchainTokenData = beginCell().storeUint(0xdeadbeef, 32).endCell()

      await setup.setupAndCommitMessage(message)
      const report = setup.createExecuteReport([message], setup.SOURCE_CHAIN_SELECTOR, [
        [offchainTokenData],
      ])
      await setup.executeReportExpectingFailure(
        report,
        of.OffRamp.Errors['OffRamp_Error.UnexpectedTokenData'],
      )
    })

    it('rejects a report whose data exceeds OFFRAMP_MAX_DATA_BYTES', async () => {
      const message = setup.createTestMessageWithToken({ data: testSnakeData(2001) })
      await setup.setupAndCommitMessage(message)
      await setup.executeReportExpectingFailure(
        setup.createExecuteReport([message]),
        of.OffRamp.Errors['OffRamp_Error.MsgDataTooLarge'],
      )
    })

    it('accepts a report whose data is exactly OFFRAMP_MAX_DATA_BYTES', async () => {
      const message = setup.createTestMessageWithToken({ data: testSnakeData(2000) })
      await setup.setupAndCommitMessage(message)
      const result = await setup.executeReport(setup.createExecuteReport([message]))
      expect(result.transactions).toHaveTransaction({
        to: setup.offRamp.address,
        op: of.OffRamp_NotifySuccess.PREFIX,
        success: true,
      })
    })

    it('rejects a token transfer whose extraData is larger than the encoded decimals', async () => {
      const message = setup.createTestMessageWithToken({
        extraData: beginCell().storeUint(0, 256).storeUint(0, 1).endCell(),
      })
      await setup.setupAndCommitMessage(message)
      await setup.executeReportExpectingFailure(
        setup.createExecuteReport([message]),
        of.OffRamp.Errors['OffRamp_Error.UnexpectedExtraData'],
      )
    })

    it('rejects an execution one nanoton below the min value', async () => {
      const message = setup.createTestMessageWithToken()
      await setup.setupAndCommitMessage(message)
      const result = await setup.executeReport(
        setup.createExecuteReport([message]),
        0x02,
        false,
        executeValue(message) - 1n,
      )
      expect(result.transactions).toHaveTransaction({
        from: setup.transmitters[0].address,
        to: setup.offRamp.address,
        success: false,
        exitCode: of.OffRamp.Errors['OffRamp_Error.InsufficientFee'],
      })
    })

    it('executes a token transfer with gas limit > 0 to a non-contract receiver', async () => {
      const stranger = await blockchain.treasury('stranger')
      const message = setup.createTestMessageWithToken({ receiverAddress: stranger.address })

      await setup.setupAndCommitMessage(message)
      const report = setup.createExecuteReport([message])
      const result = await setup.executeReport(report)

      // Token transfer should complete. Since the message has a non-zero gas
      // limit, it is dispatched to the receiver even though it has no data.
      // The Router is the pool's only inbound entrypoint, so the pool hop
      // originates from the Router relay.
      expect(result.transactions).toHaveTransaction({
        from: setup.router.address,
        to: setup.tokenPool.address,
        op: tp.TokenPool_ReleaseOrMint.PREFIX,
        success: true,
      })
      expect(result.transactions).toHaveTransaction({
        from: setup.router.address,
        to: stranger.address,
        op: tr.Receiver_CCIPReceiveV2.PREFIX,
        success: true,
      })

      // CCIPReceiveConfirm comes back and the message stays InProgress.
      assertLog(
        result.transactions,
        setup.offRamp.address,
        CCIPLogs.LogTypes.ExecutionStateChanged,
        {
          sourceChainSelector: setup.SOURCE_CHAIN_SELECTOR,
          sequenceNumber: 1n,
          messageId: 1n,
          state: of.ExecutionState.InProgress,
        },
      )

      // The tokens are held by the stranger's deposit account for the token.
      expect(await setup.getTokenBalance({ receiver: stranger.address })).toEqual(
        setup.DEFAULT_TOKEN_AMOUNT,
      )
    })

    it('lets only the receiver withdraw the delivered tokens from its deposit account', async () => {
      const stranger = await blockchain.treasury('withdrawingReceiver')
      const attacker = await blockchain.treasury('attacker')
      const message = setup.createTestMessageWithToken({ receiverAddress: stranger.address })
      await setup.setupAndCommitMessage(message)
      await setup.executeReport(setup.createExecuteReport([message]))

      const accountAddress = setup.receiverDepositAccount(stranger.address)
      const account = blockchain.openContract(deposit.DepositAccount.fromAddress(accountAddress))
      const withdrawTo = (requester: Address) => ({
        walletAddress: setup.walletAddress({ address: accountAddress }),
        ask: deposit.AskToTransfer.create({
          jettonAmount: setup.DEFAULT_TOKEN_AMOUNT,
          transferRecipient: requester,
          sendExcessesTo: requester,
          customPayload: null,
          forwardTonAmount: 0n,
          forwardPayload: beginCell().storeMaybeRef(null).asSlice(),
        }),
      })

      const denied = await account.sendDepositAccountWithdraw(
        attacker.getSender(),
        toNano('0.5'),
        withdrawTo(attacker.address),
      )
      expect(denied.transactions).toHaveTransaction({
        from: attacker.address,
        to: accountAddress,
        success: false,
      })
      expect(await setup.getTokenBalance({ receiver: stranger.address })).toEqual(
        setup.DEFAULT_TOKEN_AMOUNT,
      )

      await account.sendDepositAccountWithdraw(
        stranger.getSender(),
        toNano('0.5'),
        withdrawTo(stranger.address),
      )
      expect(await setup.getTokenBalance({ receiver: stranger.address })).toEqual(0n)
      const strangerWallet = blockchain.openContract(
        JettonWallet.fromAddress(setup.walletAddress({ address: stranger.address })),
      )
      expect((await strangerWallet.getWalletData()).jettonBalance).toEqual(
        setup.DEFAULT_TOKEN_AMOUNT,
      )
    })

    it('executes a token transfer whose extraData encodes higher source decimals', async () => {
      // 18 source decimals scale down to the pool's 9 local decimals: 5e18 -> 5e9.
      const message = setup.createTestMessageWithToken({
        amount: 5n * 10n ** 18n,
        extraData: beginCell().storeUint(18, 256).endCell(),
      })
      await setup.setupAndCommitMessage(message)
      const result = await setup.executeReport(setup.createExecuteReport([message]))

      assertLog(
        result.transactions,
        setup.offRamp.address,
        CCIPLogs.LogTypes.ExecutionStateChanged,
        {
          sourceChainSelector: setup.SOURCE_CHAIN_SELECTOR,
          sequenceNumber: 1n,
          messageId: 1n,
          state: of.ExecutionState.Success,
        },
      )
      expect(await setup.getTokenBalance()).toEqual(setup.DEFAULT_TOKEN_AMOUNT)
    })

    it('executes a token transfer whose extraData encodes lower source decimals', async () => {
      // 6 source decimals scale up to the pool's 9 local decimals: 5e6 -> 5e9.
      const message = setup.createTestMessageWithToken({
        amount: 5n * 10n ** 6n,
        extraData: beginCell().storeUint(6, 256).endCell(),
      })
      await setup.setupAndCommitMessage(message)
      const result = await setup.executeReport(setup.createExecuteReport([message]))

      assertLog(
        result.transactions,
        setup.offRamp.address,
        CCIPLogs.LogTypes.ExecutionStateChanged,
        {
          sourceChainSelector: setup.SOURCE_CHAIN_SELECTOR,
          sequenceNumber: 1n,
          messageId: 1n,
          state: of.ExecutionState.Success,
        },
      )
      expect(await setup.getTokenBalance()).toEqual(setup.DEFAULT_TOKEN_AMOUNT)
    })

    it('fails when the extraData decimals are out of range', async () => {
      // 256 does not fit a uint8, so the pool rejects the decimals encoding.
      const message = setup.createTestMessageWithToken({
        extraData: beginCell().storeUint(256, 256).endCell(),
      })
      await setup.setupAndCommitMessage(message)
      const result = await setup.executeReport(setup.createExecuteReport([message]))

      expect(result.transactions).toHaveTransaction({
        from: setup.router.address,
        to: setup.tokenPool.address,
        op: tp.TokenPool_ReleaseOrMint.PREFIX,
        success: false,
        exitCode: tp.TokenPool.Errors['TokenPool_Error.InvalidRemoteChainDecimals'],
      })
      assertLog(
        result.transactions,
        setup.offRamp.address,
        CCIPLogs.LogTypes.ExecutionStateChanged,
        {
          sourceChainSelector: setup.SOURCE_CHAIN_SELECTOR,
          sequenceNumber: 1n,
          messageId: 1n,
          state: of.ExecutionState.Failure,
        },
      )
    })

    it('fails when the extraData is not exactly 256 bits of decimals', async () => {
      // Passes the OffRamp size check, but the pool requires exactly 256 bits.
      const message = setup.createTestMessageWithToken({
        extraData: beginCell().storeUint(9, 128).endCell(),
      })
      await setup.setupAndCommitMessage(message)
      const result = await setup.executeReport(setup.createExecuteReport([message]))

      expect(result.transactions).toHaveTransaction({
        from: setup.router.address,
        to: setup.tokenPool.address,
        op: tp.TokenPool_ReleaseOrMint.PREFIX,
        success: false,
        exitCode: tp.TokenPool.Errors['TokenPool_Error.InvalidRemoteChainDecimals'],
      })
      assertLog(
        result.transactions,
        setup.offRamp.address,
        CCIPLogs.LogTypes.ExecutionStateChanged,
        {
          sourceChainSelector: setup.SOURCE_CHAIN_SELECTOR,
          sequenceNumber: 1n,
          messageId: 1n,
          state: of.ExecutionState.Failure,
        },
      )
    })

    it('rejects a token transfer whose extraData carries references', async () => {
      const message = setup.createTestMessageWithToken({
        extraData: beginCell().storeUint(0, 256).storeRef(Cell.EMPTY).endCell(),
      })
      await setup.setupAndCommitMessage(message)
      await setup.executeReportExpectingFailure(
        setup.createExecuteReport([message]),
        of.OffRamp.Errors['OffRamp_Error.UnexpectedExtraData'],
      )
    })

    it('fails when the token is not enabled in the TokenRegistry', async () => {
      await setup.disableToken()

      const message = setup.createTestMessageWithToken()

      await setup.setupAndCommitMessage(message)
      const report = setup.createExecuteReport([message])
      const result = await setup.executeReport(report)

      // The registry returns tokenPool = null, so the ReceiveExecutor should
      // fail (bounce) and the message should end in FAILURE state.
      const executorAddress = setup.receiveExecutorAddress(message)
      expect(result.transactions).toHaveTransaction({
        from: executorAddress,
        success: true,
        op: of.OffRamp_NotifyFailure.PREFIX,
      })

      assertLog(
        result.transactions,
        setup.offRamp.address,
        CCIPLogs.LogTypes.ExecutionStateChanged,
        {
          sourceChainSelector: setup.SOURCE_CHAIN_SELECTOR,
          sequenceNumber: 1n,
          messageId: 1n,
          state: of.ExecutionState.Failure,
        },
      )
    })

    it('fails when the message has more than one token transfer, deploying its executor on retry', async () => {
      const message = setup.createTestMessageWithToken()
      // Add a second token transfer.
      message.tokenAmounts!.push(
        of.Any2TVMTokenTransfer.create({
          sourcePoolAddress: beginCell().storeBuffer(Buffer.from('source-pool-2')).asSlice(),
          token: generateMockTonAddress(),
          destGasAmount: 0n,
          extraData: Cell.EMPTY,
          amount: setup.DEFAULT_TOKEN_AMOUNT,
        }),
      )

      const { root } = await setup.setupAndCommitMessage(message)
      const rootAddress = setup.merkleRootAddress(root)
      const executorAddress = setup.receiveExecutorAddress(message)
      const report = setup.createExecuteReport([message])
      const result = await setup.executeReport(report)

      // The OffRamp rejects the message with UnsupportedNumberOfTokens: its transaction fails and
      // bounces back to the root, reverting the executor deploy it carried.
      expect(result.transactions).toHaveTransaction({
        from: rootAddress,
        to: setup.offRamp.address,
        op: of.OffRamp_ExecuteValidated.PREFIX,
        success: false,
        exitCode: of.OffRamp.Errors['OffRamp_Error.UnsupportedNumberOfTokens'],
      })
      expect(result.transactions).not.toHaveTransaction({ to: executorAddress })

      assertLog(
        result.transactions,
        setup.offRamp.address,
        CCIPLogs.LogTypes.ExecutionStateChanged,
        {
          sourceChainSelector: setup.SOURCE_CHAIN_SELECTOR,
          sequenceNumber: 1n,
          messageId: 1n,
          state: of.ExecutionState.Failure,
        },
      )

      // A manual retry is allowed right away (Failure). The executor was never deployed, so the
      // root asks the OffRamp to deploy it: once more token transfers are supported, the retry
      // can execute the message.
      const retry = await setup.manualExecuteReport(report)
      expect(retry.transactions).toHaveTransaction({
        from: rootAddress,
        to: setup.offRamp.address,
        op: of.OffRamp_ExecuteValidated.PREFIX,
        body(x) {
          if (!x) return false
          return of.OffRamp_ExecuteValidated.fromSlice(x.beginParse()).deployExecutor
        },
      })
    })

    it('fails when the token pool rejects the releaseOrMint (rate limit)', async () => {
      // Rate limit capacity is 0, so the releaseOrMint will be rejected.
      await setup.updateRateLimit(0n, 0n)

      const message = setup.createTestMessageWithToken()

      await setup.setupAndCommitMessage(message)
      const report = setup.createExecuteReport([message])
      const result = await setup.executeReport(report)

      // The token pool should reject the releaseOrMint (rate limit exceeded).
      // The Router holds the pool bounce and reports it to the OffRamp, which
      // is the executor's only authority and forwards the failure.
      expect(result.transactions).toHaveTransaction({
        from: setup.router.address,
        to: setup.tokenPool.address,
        op: tp.TokenPool_ReleaseOrMint.PREFIX,
        success: false,
      })
      expect(result.transactions).toHaveTransaction({
        from: setup.router.address,
        to: setup.offRamp.address,
        op: rt.Router_TokenPoolReleaseOrMintFailed.PREFIX,
        success: true,
      })
      expect(result.transactions).toHaveTransaction({
        from: setup.offRamp.address,
        to: setup.receiveExecutorAddress(message),
        op: of.ReceiveExecutor_ReleaseOrMintFailed.PREFIX,
        success: true,
      })

      // The ReceiveExecutor should notify failure and the message ends in FAILURE.
      assertLog(
        result.transactions,
        setup.offRamp.address,
        CCIPLogs.LogTypes.ExecutionStateChanged,
        {
          sourceChainSelector: setup.SOURCE_CHAIN_SELECTOR,
          sequenceNumber: 1n,
          messageId: 1n,
          state: of.ExecutionState.Failure,
        },
      )
    })

    it('manual execute retries releaseOrMint after a token pool failure', async () => {
      // initial rate limit of 0 so the first releaseOrMint fails
      await setup.updateRateLimit(0n, 0n)

      const message = setup.createTestMessageWithToken()

      await setup.setupAndCommitMessage(message)
      const report = setup.createExecuteReport([message])

      // First execution fails due to rate limit.
      const firstResult = await setup.executeReport(report)
      expect(firstResult.transactions).toHaveTransaction({
        from: setup.router.address,
        to: setup.tokenPool.address,
        op: tp.TokenPool_ReleaseOrMint.PREFIX,
        success: false,
      })
      assertLog(
        firstResult.transactions,
        setup.offRamp.address,
        CCIPLogs.LogTypes.ExecutionStateChanged,
        {
          sourceChainSelector: setup.SOURCE_CHAIN_SELECTOR,
          sequenceNumber: 1n,
          messageId: 1n,
          state: of.ExecutionState.Failure,
        },
      )

      // Increase the rate limit so the retry succeeds.
      await setup.updateRateLimit(
        setup.DEFAULT_TOKEN_AMOUNT * 10n,
        setup.DEFAULT_TOKEN_AMOUNT * 10n,
      )

      // Manual execute from another caller should retry the releaseOrMint and succeed.
      const manualExecutor = await blockchain.treasury('manualExecutor')
      const manualResult = await setup.manualExecuteReport(report, undefined, true, manualExecutor)
      // The executor is reused, and the jetton's unused TON returns to the caller of the retry.
      expect(manualResult.transactions).toHaveTransaction({
        from: setup.offRamp.address,
        to: setup.router.address,
        op: rt.Router_RelayReleaseOrMint.PREFIX,
        success: true,
        body: (body) =>
          !!body &&
          rt.Router_RelayReleaseOrMint.fromSlice(body.beginParse()).sendExcessesTo.equals(
            manualExecutor.address,
          ),
      })
      expect(manualResult.transactions).toHaveTransaction({
        from: setup.router.address,
        to: setup.tokenPool.address,
        op: tp.TokenPool_ReleaseOrMintDelivered.PREFIX,
        success: true,
      })
      assertLog(
        manualResult.transactions,
        setup.offRamp.address,
        CCIPLogs.LogTypes.ExecutionStateChanged,
        {
          sourceChainSelector: setup.SOURCE_CHAIN_SELECTOR,
          sequenceNumber: 1n,
          messageId: 1n,
          state: of.ExecutionState.Success,
        },
      )

      // The tokens are held by the receiver's deposit account after the retry.
      expect(await setup.getTokenBalance()).toEqual(setup.DEFAULT_TOKEN_AMOUNT)
    })

    it('manual execute rejects offchainTokenData supplied on retry', async () => {
      await setup.updateRateLimit(0n, 0n)

      const message = setup.createTestMessageWithToken()
      await setup.setupAndCommitMessage(message)

      const firstResult = await setup.executeReport(setup.createExecuteReport([message]))
      assertLog(
        firstResult.transactions,
        setup.offRamp.address,
        CCIPLogs.LogTypes.ExecutionStateChanged,
        {
          sourceChainSelector: setup.SOURCE_CHAIN_SELECTOR,
          sequenceNumber: 1n,
          messageId: 1n,
          state: of.ExecutionState.Failure,
        },
      )

      await setup.updateRateLimit(
        setup.DEFAULT_TOKEN_AMOUNT * 10n,
        setup.DEFAULT_TOKEN_AMOUNT * 10n,
      )

      const offchainTokenData = beginCell().storeUint(0xdeadbeef, 32).endCell()
      const retryReport = setup.createExecuteReport([message], setup.SOURCE_CHAIN_SELECTOR, [
        [offchainTokenData],
      ])
      const manualResult = await setup.manualExecuteReport(retryReport, undefined, false)
      expect(manualResult.transactions).toHaveTransaction({
        from: setup.transmitters[0].address,
        to: setup.offRamp.address,
        exitCode: of.OffRamp.Errors['OffRamp_Error.UnexpectedTokenData'],
        success: false,
      })
    })

    it('executes a PTT (token transfer + data) end to end', async () => {
      const data = snakeData('0xdeadbeef')
      const message = setup.createTestMessageWithToken({ data })

      await setup.setupAndCommitMessage(message)
      const report = setup.createExecuteReport([message])
      const result = await setup.executeReport(report)

      // 1. OffRamp -> ReceiveExecutor (deploy + InitExecute)
      const executorAddress = setup.receiveExecutorAddress(message)
      expect(result.transactions).toHaveTransaction({
        from: setup.offRamp.address,
        to: executorAddress,
        deploy: true,
        success: true,
      })

      // 2. ReceiveExecutor -> TokenAdminRegistry -> entry -> TokenAdminRegistry -> ReceiveExecutor
      const entryAddress = setup.tokenRegistryAddress()
      expect(result.transactions).toHaveTransaction({
        from: executorAddress,
        to: setup.tokenAdminRegistry,
        op: tar.TokenAdminRegistry_GetTokenInfo.PREFIX,
        success: true,
      })
      expect(result.transactions).toHaveTransaction({
        from: setup.tokenAdminRegistry,
        to: entryAddress,
        op: trg.TokenAdminRegistryEntry_MessageFromRoot.PREFIX,
        success: true,
      })
      expect(result.transactions).toHaveTransaction({
        from: entryAddress,
        to: setup.tokenAdminRegistry,
        op: tar.TokenAdminRegistryEntry_TokenInfo.PREFIX,
        success: true,
      })
      expect(result.transactions).toHaveTransaction({
        from: setup.tokenAdminRegistry,
        to: executorAddress,
        op: tar.TokenAdminRegistry_TokenInfo.PREFIX,
        success: true,
      })

      // 3. ReceiveExecutor -> OffRamp (ReleaseOrMint) -> Router (relay) -> TokenPool
      expect(result.transactions).toHaveTransaction({
        from: executorAddress,
        to: setup.offRamp.address,
        op: of.OffRamp_ReleaseOrMint.PREFIX,
        success: true,
      })
      expect(result.transactions).toHaveTransaction({
        from: setup.offRamp.address,
        to: setup.router.address,
        op: rt.Router_RelayReleaseOrMint.PREFIX,
        success: true,
        // The relay carries the caller of Execute, so the jetton's unused TON returns to it.
        body: (body) =>
          !!body &&
          rt.Router_RelayReleaseOrMint.fromSlice(body.beginParse()).sendExcessesTo.equals(
            setup.transmitters[0].address,
          ),
      })
      expect(result.transactions).toHaveTransaction({
        from: setup.router.address,
        to: setup.tokenPool.address,
        op: tp.TokenPool_ReleaseOrMint.PREFIX,
        success: true,
      })

      // 4. The account forwards the notification to the executor; the delivery is reported
      //    independently of execution, since the receiver may never confirm.
      expect(result.transactions).toHaveTransaction({
        from: setup.receiverDepositAccount(),
        to: executorAddress,
        op: deposit.DepositAccount_ForwardNotification.PREFIX,
        success: true,
      })
      expect(result.transactions).toHaveTransaction({
        from: executorAddress,
        to: setup.offRamp.address,
        op: of.OffRamp_TokenTransferDelivered.PREFIX,
        success: true,
      })
      expect(result.transactions).toHaveTransaction({
        from: setup.router.address,
        to: setup.tokenPool.address,
        op: tp.TokenPool_ReleaseOrMintDelivered.PREFIX,
        success: true,
      })
      expect(result.transactions).toHaveTransaction({
        from: setup.tokenPool.address,
        to: executorAddress,
        op: tp.TokenPool_ReleaseOrMintFinalized.PREFIX,
        success: true,
      })

      // 5. Since there is data, the message is executed: ReceiveExecutor ->
      //    OffRamp (DispatchValidated) -> Router -> Receiver
      expect(result.transactions).toHaveTransaction({
        from: executorAddress,
        to: setup.offRamp.address,
        op: of.OffRamp_DispatchValidated.PREFIX,
        success: true,
      })
      expect(result.transactions).toHaveTransaction({
        from: setup.router.address,
        to: setup.receiver.address,
        success: true,
        body: (body) => {
          const { message: received } = tr.Receiver_CCIPReceiveV2.fromSlice(body!.beginParse())
          return (
            received.tokenAmounts?.length === 1 &&
            received.tokenAmounts[0].amount === setup.DEFAULT_TOKEN_AMOUNT &&
            received.tokenAmounts[0].token.equals(setup.token)
          )
        },
      })

      // 6. Receiver confirms back -> OffRamp (NotifySuccess, without a second delivery) -> MerkleRoot
      expect(result.transactions).toHaveTransaction({
        from: executorAddress,
        to: setup.offRamp.address,
        op: of.OffRamp_NotifySuccess.PREFIX,
        success: true,
        body(body) {
          if (!body) return false
          return of.OffRamp_NotifySuccess.fromSlice(body.beginParse()).delivered == null
        },
      })

      // 7. ExecutionStateChanged: InProgress -> Success
      assertLog(
        result.transactions,
        setup.offRamp.address,
        CCIPLogs.LogTypes.ExecutionStateChanged,
        {
          sourceChainSelector: setup.SOURCE_CHAIN_SELECTOR,
          sequenceNumber: 1n,
          messageId: 1n,
          state: of.ExecutionState.InProgress,
        },
      )
      assertLog(
        result.transactions,
        setup.offRamp.address,
        CCIPLogs.LogTypes.ExecutionStateChanged,
        {
          sourceChainSelector: setup.SOURCE_CHAIN_SELECTOR,
          sequenceNumber: 1n,
          messageId: 1n,
          state: of.ExecutionState.Success,
        },
      )

      // The tokens are held by the receiver's deposit account for the token.
      expect(await setup.getTokenBalance()).toEqual(setup.DEFAULT_TOKEN_AMOUNT)
    })

    it('fails a PTT when the token is not enabled in the TokenRegistry', async () => {
      await setup.disableToken()

      const data = snakeData('0xdeadbeef')
      const message = setup.createTestMessageWithToken({ data })

      await setup.setupAndCommitMessage(message)
      const report = setup.createExecuteReport([message])
      const result = await setup.executeReport(report)

      // The registry returns tokenPool = null, so the ReceiveExecutor should
      // fail (bounce) and the message should end in FAILURE state.
      const executorAddress = setup.receiveExecutorAddress(message)
      expect(result.transactions).toHaveTransaction({
        from: executorAddress,
        success: true,
        op: of.OffRamp_NotifyFailure.PREFIX,
      })

      assertLog(
        result.transactions,
        setup.offRamp.address,
        CCIPLogs.LogTypes.ExecutionStateChanged,
        {
          sourceChainSelector: setup.SOURCE_CHAIN_SELECTOR,
          sequenceNumber: 1n,
          messageId: 1n,
          state: of.ExecutionState.Failure,
        },
      )
    })

    it('fails a PTT when the token pool rejects the releaseOrMint (rate limit)', async () => {
      // Rate limit capacity is 0, so the releaseOrMint will be rejected.
      await setup.updateRateLimit(0n, 0n)

      const data = snakeData('0xdeadbeef')
      const message = setup.createTestMessageWithToken({ data })

      await setup.setupAndCommitMessage(message)
      const report = setup.createExecuteReport([message])
      const result = await setup.executeReport(report)

      // The token pool should reject the releaseOrMint (rate limit exceeded).
      // The Router holds the pool bounce and reports it to the OffRamp, which
      // is the executor's only authority and forwards the failure.
      expect(result.transactions).toHaveTransaction({
        from: setup.router.address,
        to: setup.tokenPool.address,
        op: tp.TokenPool_ReleaseOrMint.PREFIX,
        success: false,
      })
      expect(result.transactions).toHaveTransaction({
        from: setup.router.address,
        to: setup.offRamp.address,
        op: rt.Router_TokenPoolReleaseOrMintFailed.PREFIX,
        success: true,
      })
      expect(result.transactions).toHaveTransaction({
        from: setup.offRamp.address,
        to: setup.receiveExecutorAddress(message),
        op: of.ReceiveExecutor_ReleaseOrMintFailed.PREFIX,
        success: true,
      })

      // The ReceiveExecutor should notify failure and the message ends in FAILURE.
      assertLog(
        result.transactions,
        setup.offRamp.address,
        CCIPLogs.LogTypes.ExecutionStateChanged,
        {
          sourceChainSelector: setup.SOURCE_CHAIN_SELECTOR,
          sequenceNumber: 1n,
          messageId: 1n,
          state: of.ExecutionState.Failure,
        },
      )
    })

    it('manual execute retries a PTT after a token pool failure', async () => {
      // initial rate limit of 0 so the first releaseOrMint fails
      await setup.updateRateLimit(0n, 0n)

      const data = snakeData('0xdeadbeef')
      const message = setup.createTestMessageWithToken({ data })

      await setup.setupAndCommitMessage(message)
      const report = setup.createExecuteReport([message])

      // First execution fails due to rate limit.
      const firstResult = await setup.executeReport(report)
      expect(firstResult.transactions).toHaveTransaction({
        from: setup.router.address,
        to: setup.tokenPool.address,
        op: tp.TokenPool_ReleaseOrMint.PREFIX,
        success: false,
      })
      assertLog(
        firstResult.transactions,
        setup.offRamp.address,
        CCIPLogs.LogTypes.ExecutionStateChanged,
        {
          sourceChainSelector: setup.SOURCE_CHAIN_SELECTOR,
          sequenceNumber: 1n,
          messageId: 1n,
          state: of.ExecutionState.Failure,
        },
      )

      // Increase the rate limit so the retry succeeds.
      await setup.updateRateLimit(
        setup.DEFAULT_TOKEN_AMOUNT * 10n,
        setup.DEFAULT_TOKEN_AMOUNT * 10n,
      )

      // Manual execute should retry the releaseOrMint, then execute the message
      // (since there is data) and deliver it to the receiver.
      const manualResult = await setup.manualExecuteReport(report, undefined, true)
      expect(manualResult.transactions).toHaveTransaction({
        from: setup.router.address,
        to: setup.tokenPool.address,
        op: tp.TokenPool_ReleaseOrMintDelivered.PREFIX,
        success: true,
      })
      expect(manualResult.transactions).toHaveTransaction({
        from: setup.router.address,
        to: setup.receiver.address,
        success: true,
      })
      assertLog(
        manualResult.transactions,
        setup.offRamp.address,
        CCIPLogs.LogTypes.ExecutionStateChanged,
        {
          sourceChainSelector: setup.SOURCE_CHAIN_SELECTOR,
          sequenceNumber: 1n,
          messageId: 1n,
          state: of.ExecutionState.Success,
        },
      )

      // The tokens are held by the receiver's deposit account after the retry.
      expect(await setup.getTokenBalance()).toEqual(setup.DEFAULT_TOKEN_AMOUNT)
    })

    it('retries the same executor with a token gas override after the pool admission check fails', async () => {
      const message = setup.createTestMessageWithToken()
      await setup.setupAndCommitMessage(message)
      const report = setup.createExecuteReport([message])
      const executorAddress = setup.receiveExecutorAddress(message)

      // Raise the pool's release admission above the message's source destGasAmount (0.1005 TON).
      await setup.tokenPool.sendTokenPoolSetBudget(setup.deployer.getSender(), toNano('0.1'), {
        queryId: 900n,
        budget: tp.TokenPool_Budget.create({
          lockOrBurn: tp.TokenPool_LockOrBurnBudget.create({ admission: 0n, safety: 0n }),
          releaseOrMint: tp.TokenPool_ReleaseOrMintBudget.create({
            admission: toNano('0.5'),
            safety: toNano('0.025'),
          }),
        }),
      })
      await setup.registry.sendTokenAdminRegistryRefreshPoolConfig(
        setup.deployer.getSender(),
        toNano('0.1'),
        { queryId: 901n, tokenAddress: setup.token },
      )
      expect((await setup.tokenRegistry.getTokenInfo()).admission?.releaseOrMint).toEqual(
        toNano('0.5'),
      )

      // 1. Normal execution: 0.1005 TON destGasAmount is below the 0.5 TON pool admission. The
      // ReceiveExecutor must fail before calling the pool, leaving the executor in Failure.
      const first = await setup.executeReport(report)
      expect(first.transactions).toHaveTransaction({
        from: setup.offRamp.address,
        to: executorAddress,
        deploy: true,
        success: true,
      })
      expect(first.transactions).not.toHaveTransaction({
        from: setup.router.address,
        to: setup.tokenPool.address,
        op: tp.TokenPool_ReleaseOrMintDelivered.PREFIX,
      })
      assertLog(
        first.transactions,
        setup.offRamp.address,
        CCIPLogs.LogTypes.ExecutionStateChanged,
        {
          sourceChainSelector: setup.SOURCE_CHAIN_SELECTOR,
          sequenceNumber: 1n,
          messageId: 1n,
          state: of.ExecutionState.Failure,
        },
      )

      warpTime(Number(PERMISSIONLESS_EXECUTION_THRESHOLD_SECONDS) + 1)

      // 2. Manual execution raises the token gas override to the admission. The OffRamp applies
      // it to the transfer before InitExecute, and the same executor retries and releases.
      const manual = await setup.manualExecuteReport(report, {
        tokenGasOverrides: [toNano('0.5')],
      })
      expect(manual.transactions).toHaveTransaction({
        to: executorAddress,
        op: rx.ReceiveExecutor_InitExecute.PREFIX,
        success: true,
      })
      expect(manual.transactions).toHaveTransaction({
        from: setup.router.address,
        to: setup.tokenPool.address,
        op: tp.TokenPool_ReleaseOrMintDelivered.PREFIX,
        success: true,
      })
      assertLog(
        manual.transactions,
        setup.offRamp.address,
        CCIPLogs.LogTypes.ExecutionStateChanged,
        {
          sourceChainSelector: setup.SOURCE_CHAIN_SELECTOR,
          sequenceNumber: 1n,
          messageId: 1n,
          state: of.ExecutionState.Success,
        },
      )
      expect(await setup.getTokenBalance()).toEqual(setup.DEFAULT_TOKEN_AMOUNT)
    })

    // --- gasOverride validation ---

    it('fails manual execute when token gas override count does not match token transfers', async () => {
      const data = snakeData('0xdeadbeef')
      const message = setup.createTestMessageWithToken({ data })

      await setup.setupAndCommitMessage(message)
      const report = setup.createExecuteReport([message])

      // First execution: make the receiver reject so the message ends in Failure.
      await setup.receiver.sendTestReceiverUpdateBehavior(
        setup.deployer.getSender(),
        toNano('0.1'),
        {
          behavior: tr.TestReceiver_Behavior.RejectAll,
        },
      )
      await setup.executeReport(report)

      // Warp time past the permissionless execution threshold so manual exec is allowed.
      warpTime(Number(PERMISSIONLESS_EXECUTION_THRESHOLD_SECONDS) + 1)

      // Manual execute with a gasOverride that has an empty tokenGasOverrides array
      // while the message has a token transfer.
      const gasOverride = of.GasOverride.create({
        receiverExecutionGasLimit: toNano('0.05'),
        tokenGasOverrides: [], // mismatch: message has 1 token transfer
      })
      const result = await setup.offRamp.sendOffRampManuallyExecute(
        setup.transmitters[0].getSender(),
        toNano('0.5'),
        {
          report,
          gasOverride,
        },
      )

      // Rejected by the OffRamp before the root is asked to validate (and mark) the message.
      expect(result.transactions).toHaveTransaction({
        from: setup.transmitters[0].address,
        to: setup.offRamp.address,
        exitCode: of.OffRamp.Errors['OffRamp_Error.ManualExecutionGasAmountCountMismatch'],
        success: false,
      })
      expect(result.transactions).not.toHaveTransaction({ op: mr.MerkleRoot_Validate.PREFIX })
    })

    it('fails manual execute when token gas override is provided but message has no token transfer', async () => {
      // A plain message with no token transfer.
      const message = setup.createTestMessage(1n, 1n, setup.receiver.address)

      await setup.setupAndCommitMessage(message)
      const report = setup.createExecuteReport([message])

      // First execution: make the receiver reject so the message ends in Failure.
      await setup.receiver.sendTestReceiverUpdateBehavior(
        setup.deployer.getSender(),
        toNano('0.1'),
        {
          behavior: tr.TestReceiver_Behavior.RejectAll,
        },
      )
      await setup.executeReport(report)

      // Warp time past the permissionless execution threshold so manual exec is allowed.
      warpTime(Number(PERMISSIONLESS_EXECUTION_THRESHOLD_SECONDS) + 1)

      // Manual execute with a gasOverride that has a tokenGasOverrides entry
      // while the message has no token transfer.
      const gasOverride = of.GasOverride.create({
        receiverExecutionGasLimit: toNano('0.05'),
        tokenGasOverrides: [toNano('0.01')], // mismatch: message has 0 token transfers
      })
      const result = await setup.offRamp.sendOffRampManuallyExecute(
        setup.transmitters[0].getSender(),
        toNano('0.5'),
        {
          report,
          gasOverride,
        },
      )

      // Rejected by the OffRamp before the root is asked to validate (and mark) the message.
      expect(result.transactions).toHaveTransaction({
        from: setup.transmitters[0].address,
        to: setup.offRamp.address,
        exitCode: of.OffRamp.Errors['OffRamp_Error.ManualExecutionGasAmountCountMismatch'],
        success: false,
      })
      expect(result.transactions).not.toHaveTransaction({ op: mr.MerkleRoot_Validate.PREFIX })
    })

    it('fails manual execute when token gas override is non-zero but lower than destGasAmount', async () => {
      // Create a message with a destGasAmount below minTTGasLimit so that the
      // first DON execution fails (token transfer gas too low).
      const destGasAmount = DEFAULT_MIN_TT_GASLIMIT - 1n
      const message = setup.createTestMessageWithToken({ destGasAmount })

      await setup.setupAndCommitMessage(message)
      const report = setup.createExecuteReport([message])

      // 1. Regular execution: destGasAmount (0.001) is below minTTGasLimit,
      //    so the message should fail.
      const firstResult = await setup.executeReport(report)
      assertLog(
        firstResult.transactions,
        setup.offRamp.address,
        CCIPLogs.LogTypes.ExecutionStateChanged,
        {
          sourceChainSelector: setup.SOURCE_CHAIN_SELECTOR,
          sequenceNumber: 1n,
          messageId: 1n,
          state: of.ExecutionState.Failure,
        },
      )

      // Warp time past the permissionless execution threshold so manual exec is allowed.
      warpTime(Number(PERMISSIONLESS_EXECUTION_THRESHOLD_SECONDS) + 1)

      const gasOverride = of.GasOverride.create({
        receiverExecutionGasLimit: toNano('0.05'),
        tokenGasOverrides: [destGasAmount - 1n], // non-zero but lower than destGasAmount
      })
      const result = await setup.offRamp.sendOffRampManuallyExecute(
        setup.transmitters[0].getSender(),
        toNano('0.5'),
        {
          report,
          gasOverride,
        },
      )

      // Rejected by the OffRamp before the root is asked to validate (and mark) the message.
      expect(result.transactions).toHaveTransaction({
        from: setup.transmitters[0].address,
        to: setup.offRamp.address,
        exitCode: of.OffRamp.Errors['OffRamp_Error.InvalidManualExecutionGasLimit'],
        success: false,
      })
      expect(result.transactions).not.toHaveTransaction({ op: mr.MerkleRoot_Validate.PREFIX })
    })

    it('fails execute when incoming value is not enough to cover totalGas', async () => {
      const message = setup.createTestMessageWithToken({
        destGasAmount: toNano('0.5'),
      })

      await setup.setupAndCommitMessage(message)
      const report = setup.createExecuteReport([message])

      // Send with very low value — not enough to cover execute cost + totalGas.
      const result = await setup.offRamp.sendOffRampExecute(
        setup.transmitters[0].getSender(),
        toNano('0.01'),
        {
          reportContext: of.ReportContext.create({
            configDigest: setup.configDigest,
            sequenceBytes: 0x02n,
          }),
          report,
        },
      )

      expect(result.transactions).toHaveTransaction({
        from: setup.transmitters[0].address,
        to: setup.offRamp.address,
        success: false,
        exitCode: of.OffRamp.Errors['OffRamp_Error.InsufficientFee'],
      })
    })

    it('blocks token transfers with gas below minTTGasLimit and allows retry above it', async () => {
      // Create a message with a destGasAmount below minTTGasLimit (0.05 TON).
      const message = setup.createTestMessageWithToken({
        destGasAmount: toNano('0.001'),
      })

      await setup.setupAndCommitMessage(message)
      const report = setup.createExecuteReport([message])

      // 1. Regular execution: destGasAmount (0.001) is below minTTGasLimit,
      //    so the message should fail.
      const firstResult = await setup.executeReport(report)
      assertLog(
        firstResult.transactions,
        setup.offRamp.address,
        CCIPLogs.LogTypes.ExecutionStateChanged,
        {
          sourceChainSelector: setup.SOURCE_CHAIN_SELECTOR,
          sequenceNumber: 1n,
          messageId: 1n,
          state: of.ExecutionState.Failure,
        },
      )

      // Warp time past the permissionless execution threshold so manual exec is allowed.
      warpTime(Number(PERMISSIONLESS_EXECUTION_THRESHOLD_SECONDS) + 1)

      // 2. Manual exec with a tokenGasOverride slightly higher than destGasAmount
      //    but still below minTTGasLimit — should still fail.
      const lowOverrideResult = await setup.manualExecuteReport(
        report,
        { tokenGasOverrides: [toNano('0.01')] },
        false,
      )
      assertLog(
        lowOverrideResult.transactions,
        setup.offRamp.address,
        CCIPLogs.LogTypes.ExecutionStateChanged,
        {
          sourceChainSelector: setup.SOURCE_CHAIN_SELECTOR,
          sequenceNumber: 1n,
          messageId: 1n,
          state: of.ExecutionState.Failure,
        },
      )

      // 3. Manual exec with a tokenGasOverride covering the pool admission — should succeed.
      const successResult = await setup.manualExecuteReport(
        report,
        { tokenGasOverrides: [DEFAULT_TOKEN_DEST_GAS_AMOUNT] },
        true,
      )
      expect(successResult.transactions).toHaveTransaction({
        from: setup.router.address,
        to: setup.tokenPool.address,
        op: tp.TokenPool_ReleaseOrMintDelivered.PREFIX,
        success: true,
      })
      assertLog(
        successResult.transactions,
        setup.offRamp.address,
        CCIPLogs.LogTypes.ExecutionStateChanged,
        {
          sourceChainSelector: setup.SOURCE_CHAIN_SELECTOR,
          sequenceNumber: 1n,
          messageId: 1n,
          state: of.ExecutionState.Success,
        },
      )
    })
  })

  afterAll(async () => {
    if (process.env['COVERAGE'] === 'true') {
      const testSuitePrefix = 'offramp_suite'
      await coverage.generateCoverageArtifacts(blockchain, testSuitePrefix, [
        {
          code: setup.code.offRamp,
          name: 'offramp',
        },
        {
          code: setup.code.router,
          name: 'router',
        },
        {
          code: setup.code.feeQuoter,
          name: 'feequoter',
        },
        {
          code: setup.code.merkleRoot,
          name: 'merkleroot',
        },
        {
          code: setup.code.receiveExecutor,
          name: 'receive_executor',
        },
      ])
    }
  })
})
