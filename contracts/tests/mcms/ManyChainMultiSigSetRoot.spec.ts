import '@ton/test-utils'
import { toNano, beginCell, Cell } from '@ton/core'
import { computeAddress } from 'ethers'

import { merkleProof } from '../../testing/helpers/mcms/utils'
import * as mcms from '../../testing/helpers/mcms/MCMS'

import { MCMSBaseSetRootAndExecuteTestSetup, TestSigner } from './ManyChainMultiSigBaseTest'

describe('MCMS - ManyChainMultiSigSetRootTest', () => {
  let baseTest: MCMSBaseSetRootAndExecuteTestSetup

  beforeAll(async () => {
    baseTest = await MCMSBaseSetRootAndExecuteTestSetup.beforeAll('set_root', {
      setInitialRoot: false,
    })
  })

  beforeEach(async () => {
    await baseTest.beforeEach()
  })

  describe('SetRootSanityChecks', () => {
    it('should revert on invalid chain ID', async () => {
      const corruptedRootMetadata = { ...baseTest.initialTestRootMetadata }
      corruptedRootMetadata.chainId = corruptedRootMetadata.chainId + 1n

      const signers = baseTest.testSigners.map((s) => s.keyPair)
      const [setRoot, opProofs] = merkleProof.build(
        signers,
        MCMSBaseSetRootAndExecuteTestSetup.TEST_VALID_UNTIL,
        corruptedRootMetadata,
        baseTest.testOps,
      )
      const setRootBody = mcms.builder.message.in.setRoot.encode(setRoot).asCell()

      const result = await baseTest.bind.mcms.sendInternal(
        baseTest.acc.deployer.getSender(),
        toNano('0.05'),
        setRootBody,
      )

      expect(result.transactions).toHaveTransaction({
        from: baseTest.acc.deployer.address,
        to: baseTest.bind.mcms.address,
        success: false,
        exitCode: mcms.Error.WrongChainId,
      })
    })

    it('should revert on invalid multiSig address', async () => {
      const corruptedRootMetadata = { ...baseTest.initialTestRootMetadata }
      corruptedRootMetadata.multiSig = baseTest.acc.multisigOwner.address

      const signers = baseTest.testSigners.map((s) => s.keyPair)
      const [setRoot, opProofs] = merkleProof.build(
        signers,
        MCMSBaseSetRootAndExecuteTestSetup.TEST_VALID_UNTIL,
        corruptedRootMetadata,
        baseTest.testOps,
      )
      const setRootBody = mcms.builder.message.in.setRoot.encode(setRoot).asCell()

      const result = await baseTest.bind.mcms.sendInternal(
        baseTest.acc.deployer.getSender(),
        toNano('0.05'),
        setRootBody,
      )

      expect(result.transactions).toHaveTransaction({
        from: baseTest.acc.deployer.address,
        to: baseTest.bind.mcms.address,
        success: false,
        exitCode: mcms.Error.WrongMultiSig,
      })
    })

    it('should revert on incorrect preOpCount - preOpCount > opCount', async () => {
      const corruptedRootMetadata = { ...baseTest.initialTestRootMetadata }
      corruptedRootMetadata.overridePreviousRoot = true
      corruptedRootMetadata.preOpCount = (await baseTest.bind.mcms.getOpCount()) + 1n

      const signers = baseTest.testSigners.map((s) => s.keyPair)
      const [setRoot, opProofs] = merkleProof.build(
        signers,
        MCMSBaseSetRootAndExecuteTestSetup.TEST_VALID_UNTIL,
        corruptedRootMetadata,
        baseTest.testOps,
      )
      const setRootBody = mcms.builder.message.in.setRoot.encode(setRoot).asCell()

      const result = await baseTest.bind.mcms.sendInternal(
        baseTest.acc.deployer.getSender(),
        toNano('0.05'),
        setRootBody,
      )

      expect(result.transactions).toHaveTransaction({
        from: baseTest.acc.deployer.address,
        to: baseTest.bind.mcms.address,
        success: false,
        exitCode: mcms.Error.WrongPreOpCount,
      })
    })

    it('should revert on incorrect preOpCount - opCount > preOpCount', async () => {
      await baseTest.setInitialRoot()
      await baseTest.executeOperationsUpTo(1)
      const corruptedRootMetadata = { ...baseTest.initialTestRootMetadata }
      corruptedRootMetadata.overridePreviousRoot = true
      corruptedRootMetadata.preOpCount = (await baseTest.bind.mcms.getOpCount()) - 1n

      const signers = baseTest.testSigners.map((s) => s.keyPair)
      const [setRoot, opProofs] = merkleProof.build(
        signers,
        MCMSBaseSetRootAndExecuteTestSetup.TEST_VALID_UNTIL,
        corruptedRootMetadata,
        baseTest.testOps,
      )
      const setRootBody = mcms.builder.message.in.setRoot.encode(setRoot).asCell()

      const result = await baseTest.bind.mcms.sendInternal(
        baseTest.acc.deployer.getSender(),
        toNano('0.05'),
        setRootBody,
      )

      expect(result.transactions).toHaveTransaction({
        from: baseTest.acc.deployer.address,
        to: baseTest.bind.mcms.address,
        success: false,
        exitCode: mcms.Error.WrongPreOpCount,
      })
    })

    it('should revert on incorrect postOpCount', async () => {
      await baseTest.recreateTestOpsNoRevertingOp()

      // await baseTest.setInitialRoot()
      await baseTest.bind.mcms.sendInternal(
        baseTest.acc.deployer.getSender(),
        toNano('10'),
        Cell.EMPTY,
      )
      await baseTest.executeOperationsUpTo(MCMSBaseSetRootAndExecuteTestSetup.OPS_NUM)

      // Now try to set another root with incorrect postOpCount
      const corruptedRootMetadata = { ...baseTest.initialTestRootMetadata }
      corruptedRootMetadata.preOpCount = baseTest.initialTestRootMetadata.postOpCount
      corruptedRootMetadata.postOpCount = corruptedRootMetadata.preOpCount - 1n

      const signers = baseTest.testSigners.map((s) => s.keyPair)
      const [setRoot, opProofs] = merkleProof.build(
        signers,
        MCMSBaseSetRootAndExecuteTestSetup.TEST_VALID_UNTIL,
        corruptedRootMetadata,
        baseTest.testOps,
      )
      const setRootBody = mcms.builder.message.in.setRoot.encode(setRoot).asCell()

      const result = await baseTest.bind.mcms.sendInternal(
        baseTest.acc.deployer.getSender(),
        toNano('0.05'),
        setRootBody,
      )

      expect(result.transactions).toHaveTransaction({
        from: baseTest.acc.deployer.address,
        to: baseTest.bind.mcms.address,
        success: false,
        exitCode: mcms.Error.WrongPostOpCount,
      })
    })

    it('should revert on expired validUntil', async () => {
      // Warp time beyond validUntil
      baseTest.warpTime(Number(MCMSBaseSetRootAndExecuteTestSetup.TEST_VALID_UNTIL) + 1)

      const signers = baseTest.testSigners.map((s) => s.keyPair)
      const [setRoot, opProofs] = merkleProof.build(
        signers,
        MCMSBaseSetRootAndExecuteTestSetup.TEST_VALID_UNTIL,
        baseTest.initialTestRootMetadata,
        baseTest.testOps,
      )
      const setRootBody = mcms.builder.message.in.setRoot.encode(setRoot).asCell()

      const result = await baseTest.bind.mcms.sendInternal(
        baseTest.acc.deployer.getSender(),
        toNano('0.05'),
        setRootBody,
      )

      expect(result.transactions).toHaveTransaction({
        from: baseTest.acc.deployer.address,
        to: baseTest.bind.mcms.address,
        success: false,
        exitCode: mcms.Error.ValidUntilHasAlreadyPassed,
      })
    })

    it('should revert on repeated root and validUntil', async () => {
      const rootMetadata = { ...baseTest.initialTestRootMetadata }
      rootMetadata.overridePreviousRoot = true

      // First call should succeed
      {
        const signers = baseTest.testSigners.map((s) => s.keyPair)

        const [setRoot, opProofs] = merkleProof.build(
          signers,
          MCMSBaseSetRootAndExecuteTestSetup.TEST_VALID_UNTIL,
          rootMetadata,
          baseTest.testOps,
        )
        const setRootBody = mcms.builder.message.in.setRoot.encode(setRoot).asCell()

        const result = await baseTest.bind.mcms.sendInternal(
          baseTest.acc.deployer.getSender(),
          toNano('0.05'),
          setRootBody,
        )
        expect(result.transactions).toHaveTransaction({
          from: baseTest.acc.deployer.address,
          to: baseTest.bind.mcms.address,
          success: true,
        })
      }

      // Second call with same root and validUntil should fail
      {
        const signers = baseTest.testSigners.map((s) => s.keyPair)
        const [setRoot, opProofs] = merkleProof.build(
          signers,
          MCMSBaseSetRootAndExecuteTestSetup.TEST_VALID_UNTIL,
          rootMetadata,
          baseTest.testOps,
        )
        const setRootBody = mcms.builder.message.in.setRoot.encode(setRoot).asCell()

        const result = await baseTest.bind.mcms.sendInternal(
          baseTest.acc.deployer.getSender(),
          toNano('0.05'),
          setRootBody,
        )
        expect(result.transactions).toHaveTransaction({
          from: baseTest.acc.deployer.address,
          to: baseTest.bind.mcms.address,
          success: false,
          exitCode: mcms.Error.SignedHashAlreadySeen,
        })
      }

      // Modify validUntil and setRoot should work
      const signers = baseTest.testSigners.map((s) => s.keyPair)
      const [setRoot, opProofs] = merkleProof.build(
        signers,
        MCMSBaseSetRootAndExecuteTestSetup.TEST_VALID_UNTIL + 1n,
        rootMetadata,
        baseTest.testOps,
      )
      const setRootBody = mcms.builder.message.in.setRoot.encode(setRoot).asCell()

      const result = await baseTest.bind.mcms.sendInternal(
        baseTest.acc.deployer.getSender(),
        toNano('0.05'),
        setRootBody,
      )

      expect(result.transactions).toHaveTransaction({
        from: baseTest.acc.deployer.address,
        to: baseTest.bind.mcms.address,
        success: true,
      })
    })

    it('should revert when no config is set', async () => {
      // Create a fresh MCMS instance without setting config
      {
        await baseTest.setupTestConfiguration()
        await baseTest.setupMCMSContract()
        await baseTest.deployMCMSContract()
        await baseTest.setupCounterContract()
        await baseTest.deployCounterContract()
        // Don't call setInitialConfiguration()

        // Create test root metadata
        baseTest.initialTestRootMetadata = baseTest.createTestRootMetadata(
          0n,
          BigInt(MCMSBaseSetRootAndExecuteTestSetup.OPS_NUM),
          false,
        )

        // Create test operations
        baseTest.testOps = baseTest.createTestOps(MCMSBaseSetRootAndExecuteTestSetup.OPS_NUM)
      }

      const signers = baseTest.testSigners.map((s) => s.keyPair)
      const [setRoot, opProofs] = merkleProof.build(
        signers,
        MCMSBaseSetRootAndExecuteTestSetup.TEST_VALID_UNTIL,
        baseTest.initialTestRootMetadata,
        baseTest.testOps,
      )
      const setRootBody = mcms.builder.message.in.setRoot.encode(setRoot).asCell()

      const result = await baseTest.bind.mcms.sendInternal(
        baseTest.acc.deployer.getSender(),
        toNano('0.05'),
        setRootBody,
      )

      expect(result.transactions).toHaveTransaction({
        from: baseTest.acc.deployer.address,
        to: baseTest.bind.mcms.address,
        success: false,
        exitCode: mcms.Error.MissingConfig,
      })
    })
  })

  describe('SetOverrideRootTest', () => {
    beforeEach(async () => {
      // Set an initial root before each test
      await baseTest.setInitialRoot()
      const result = await baseTest.bind.mcms.sendInternal(
        baseTest.acc.deployer.getSender(),
        toNano('10'),
        Cell.EMPTY,
      )
      expect(result.transactions).toHaveTransaction({
        from: baseTest.acc.deployer.address,
        to: baseTest.bind.mcms.address,
        success: true,
      })
    })

    it('should successfully override root', async () => {
      // Override the existing root
      const overrideMetadata = { ...baseTest.initialTestRootMetadata }
      overrideMetadata.overridePreviousRoot = true

      const signers = baseTest.testSigners.map((s) => s.keyPair)
      const [setRoot, opProofs] = merkleProof.build(
        signers,
        MCMSBaseSetRootAndExecuteTestSetup.TEST_VALID_UNTIL,
        overrideMetadata,
        baseTest.testOps,
      )
      const setRootBody = mcms.builder.message.in.setRoot.encode(setRoot).asCell()

      const result = await baseTest.bind.mcms.sendInternal(
        baseTest.acc.deployer.getSender(),
        toNano('0.05'),
        setRootBody,
      )

      expect(result.transactions).toHaveTransaction({
        from: baseTest.acc.deployer.address,
        to: baseTest.bind.mcms.address,
        success: true,
      })

      // Check that opCount equals preOpCount after override
      const opCount = await baseTest.bind.mcms.getOpCount()
      expect(opCount).toBe(baseTest.initialTestRootMetadata.preOpCount)
    })

    it('should successfully set root after clearing', async () => {
      await baseTest.recreateTestOpsNoRevertingOp()

      // Execute all ops except one
      const targetOpCount = baseTest.initialTestRootMetadata.postOpCount - 1n
      await baseTest.executeOperationsUpTo(Number(targetOpCount))

      // Set config with clearRoot = true
      const setConfigBody = mcms.builder.message.in.setConfig
        .encode({
          queryId: 1n,
          signerAddresses: baseTest.testSigners.map((s) => BigInt(s.address)),
          signerGroups: baseTest.testSigners.map((s) => s.group),
          groupQuorums: baseTest.testGroupQuorums,
          groupParents: baseTest.testGroupParents,
          clearRoot: true,
        })
        .asCell()

      {
        const result = await baseTest.bind.mcms.sendInternal(
          baseTest.acc.multisigOwner.getSender(),
          toNano('1'),
          setConfigBody,
        )

        expect(result.transactions).toHaveTransaction({
          from: baseTest.acc.multisigOwner.address,
          to: baseTest.bind.mcms.address,
          success: true,
        })
      }

      // Create new root metadata with correct preOpCount
      const newRootMetadata = { ...baseTest.initialTestRootMetadata }
      newRootMetadata.preOpCount = targetOpCount

      const signers = baseTest.testSigners.map((s) => s.keyPair)
      const [setRoot, opProofs] = merkleProof.build(
        signers,
        MCMSBaseSetRootAndExecuteTestSetup.TEST_VALID_UNTIL,
        newRootMetadata,
        baseTest.testOps,
      )
      const setRootBody = mcms.builder.message.in.setRoot.encode(setRoot).asCell()

      const result = await baseTest.bind.mcms.sendInternal(
        baseTest.acc.deployer.getSender(),
        toNano('0.05'),
        setRootBody,
      )

      expect(result.transactions).toHaveTransaction({
        from: baseTest.acc.deployer.address,
        to: baseTest.bind.mcms.address,
        success: true,
      })
    })

    it('should revert when no override and there are pending ops', async () => {
      const newRootMetadata = { ...baseTest.initialTestRootMetadata }
      newRootMetadata.overridePreviousRoot = false

      const signers = baseTest.testSigners.map((s) => s.keyPair)
      const [setRoot, opProofs] = merkleProof.build(
        signers,
        MCMSBaseSetRootAndExecuteTestSetup.TEST_VALID_UNTIL + 1n,
        newRootMetadata,
        baseTest.testOps,
      ) // TODO[BUG]: Original test doesn't add this 1, but this test fails with ERROR_SignedHashAlreadySeen if we don't. Thats probably a bug? Should the "override previous root" be used to calculate the hash? Or maybe it is a problem in the order of validations
      const setRootBody = mcms.builder.message.in.setRoot.encode(setRoot).asCell()

      const result = await baseTest.bind.mcms.sendInternal(
        baseTest.acc.deployer.getSender(),
        toNano('0.05'),
        setRootBody,
      )

      expect(result.transactions).toHaveTransaction({
        from: baseTest.acc.deployer.address,
        to: baseTest.bind.mcms.address,
        success: false,
        exitCode: mcms.Error.PendingOps,
      })
    })

    it('should succeed when no override after empty root', async () => {
      // First override with an empty root (preOpCount == postOpCount)
      const emptyRootMetadata = { ...baseTest.initialTestRootMetadata }
      emptyRootMetadata.overridePreviousRoot = true
      emptyRootMetadata.postOpCount = emptyRootMetadata.preOpCount

      {
        const signers = baseTest.testSigners.map((s) => s.keyPair)
        const [setRoot, opProofs] = merkleProof.build(
          signers,
          MCMSBaseSetRootAndExecuteTestSetup.TEST_VALID_UNTIL,
          emptyRootMetadata,
          baseTest.testOps,
        )
        const setRootBody = mcms.builder.message.in.setRoot.encode(setRoot).asCell()

        const result = await baseTest.bind.mcms.sendInternal(
          baseTest.acc.deployer.getSender(),
          toNano('0.05'),
          setRootBody,
        )
      }

      // Now set a new root without override (should work since no pending ops)
      const newRootMetadata = { ...baseTest.initialTestRootMetadata }
      newRootMetadata.overridePreviousRoot = false
      newRootMetadata.postOpCount = newRootMetadata.preOpCount + 1n

      const signers = baseTest.testSigners.map((s) => s.keyPair)
      const [setRoot, opProofs] = merkleProof.build(
        signers,
        MCMSBaseSetRootAndExecuteTestSetup.TEST_VALID_UNTIL,
        newRootMetadata,
        baseTest.testOps,
      )
      const setRootBody = mcms.builder.message.in.setRoot.encode(setRoot).asCell()

      const result = await baseTest.bind.mcms.sendInternal(
        baseTest.acc.deployer.getSender(),
        toNano('0.05'),
        setRootBody,
      )

      expect(result.transactions).toHaveTransaction({
        from: baseTest.acc.deployer.address,
        to: baseTest.bind.mcms.address,
        success: true,
      })
    })

    it('should succeed when no override after everything executed', async () => {
      await baseTest.recreateTestOpsNoRevertingOp()

      const rootMetadata = await baseTest.bind.mcms.getRootMetadata()
      expect(rootMetadata.postOpCount).toBeGreaterThan(0n)

      const newRootMetadata = { ...baseTest.initialTestRootMetadata }
      newRootMetadata.overridePreviousRoot = false
      newRootMetadata.preOpCount = baseTest.initialTestRootMetadata.postOpCount
      newRootMetadata.postOpCount =
        newRootMetadata.preOpCount + BigInt(MCMSBaseSetRootAndExecuteTestSetup.OPS_NUM)

      await baseTest.executeOperationsUpTo(MCMSBaseSetRootAndExecuteTestSetup.OPS_NUM)

      const signers = baseTest.testSigners.map((s) => s.keyPair)
      const [setRoot, opProofs] = merkleProof.build(
        signers,
        MCMSBaseSetRootAndExecuteTestSetup.TEST_VALID_UNTIL,
        newRootMetadata,
        baseTest.testOps,
      )
      const setRootBody = mcms.builder.message.in.setRoot.encode(setRoot).asCell()

      const result = await baseTest.bind.mcms.sendInternal(
        baseTest.acc.deployer.getSender(),
        toNano('0.05'),
        setRootBody,
      )

      expect(result.transactions).toHaveTransaction({
        from: baseTest.acc.deployer.address,
        to: baseTest.bind.mcms.address,
        success: true,
      })
    })

    it('should revert when no override after everything executed but opFinalizationTimeout pending', async () => {
      await baseTest.recreateTestOpsNoRevertingOp()

      const rootMetadata = await baseTest.bind.mcms.getRootMetadata()
      expect(rootMetadata.postOpCount).toBeGreaterThan(0n)

      const newRootMetadata = { ...baseTest.initialTestRootMetadata }
      newRootMetadata.overridePreviousRoot = false
      newRootMetadata.preOpCount = baseTest.initialTestRootMetadata.postOpCount
      newRootMetadata.postOpCount =
        newRootMetadata.preOpCount + BigInt(MCMSBaseSetRootAndExecuteTestSetup.OPS_NUM)
      const newOpFinalizationTimeout = 60 // 1 minute
      {
        const result = await baseTest.bind.mcms.sendInternal(
          baseTest.acc.multisigOwner.getSender(),
          toNano('0.05'),
          mcms.builder.message.in.updateOpFinalizationTimeout
            .encode({
              queryId: 0n,
              newOpFinalizationTimeout,
            })
            .asCell(),
        )
        expect(result.transactions).toHaveTransaction({
          from: baseTest.acc.multisigOwner.address,
          to: baseTest.bind.mcms.address,
          success: true,
        })
      }

      await baseTest.executeOperationsUpTo(
        MCMSBaseSetRootAndExecuteTestSetup.OPS_NUM,
        newOpFinalizationTimeout,
      )

      const signers = baseTest.testSigners.map((s) => s.keyPair)
      const [setRoot, opProofs] = merkleProof.build(
        signers,
        MCMSBaseSetRootAndExecuteTestSetup.TEST_VALID_UNTIL,
        newRootMetadata,
        baseTest.testOps,
      )
      const setRootBody = mcms.builder.message.in.setRoot.encode(setRoot).asCell()

      // It fails before opFinalizationTimeout
      {
        const result = await baseTest.bind.mcms.sendInternal(
          baseTest.acc.deployer.getSender(),
          toNano('0.05'),
          setRootBody,
        )

        expect(result.transactions).toHaveTransaction({
          from: baseTest.acc.deployer.address,
          to: baseTest.bind.mcms.address,
          success: false,
        })
      }

      baseTest.warpTime(newOpFinalizationTimeout)

      // It succeeds after opFinalizationTimeout
      {
        const result = await baseTest.bind.mcms.sendInternal(
          baseTest.acc.deployer.getSender(),
          toNano('0.05'),
          setRootBody,
        )

        expect(result.transactions).toHaveTransaction({
          from: baseTest.acc.deployer.address,
          to: baseTest.bind.mcms.address,
          success: true,
        })
      }
    })
  })

  describe('SetRootVerifyProofTest', () => {
    it('should fail when postOpCount is not consistent with proof', async () => {
      // Corrupt postOpCount. Now postOpCount is not consistent with metadataProof.
      const corruptedMetadata = { ...baseTest.initialTestRootMetadata }
      corruptedMetadata.postOpCount = corruptedMetadata.postOpCount + 1n

      const signers = baseTest.testSigners.map((s) => s.keyPair)
      const [setRoot, opProofs] = merkleProof.build(
        signers,
        MCMSBaseSetRootAndExecuteTestSetup.TEST_VALID_UNTIL,
        baseTest.initialTestRootMetadata,
        baseTest.testOps,
      )
      setRoot.metadata = corruptedMetadata
      const setRootBody = mcms.builder.message.in.setRoot.encode(setRoot).asCell()

      const result = await baseTest.bind.mcms.sendInternal(
        baseTest.acc.deployer.getSender(),
        toNano('0.05'),
        setRootBody,
      )
      expect(result.transactions).toHaveTransaction({
        from: baseTest.acc.deployer.address,
        to: baseTest.bind.mcms.address,
        success: false,
        exitCode: mcms.Error.ProofCannotBeVerified,
      })
    })

    it('should fail when overridePreviousRoot is not consistent with proof', async () => {
      const corruptedMetadata = { ...baseTest.initialTestRootMetadata }
      corruptedMetadata.overridePreviousRoot = !corruptedMetadata.overridePreviousRoot

      const signers = baseTest.testSigners.map((s) => s.keyPair)
      const [setRoot, opProofs] = merkleProof.build(
        signers,
        MCMSBaseSetRootAndExecuteTestSetup.TEST_VALID_UNTIL,
        baseTest.initialTestRootMetadata,
        baseTest.testOps,
      )
      setRoot.metadata = corruptedMetadata
      const setRootBody = mcms.builder.message.in.setRoot.encode(setRoot).asCell()
      const result = await baseTest.bind.mcms.sendInternal(
        baseTest.acc.deployer.getSender(),
        toNano('0.05'),
        setRootBody,
      )
      expect(result.transactions).toHaveTransaction({
        from: baseTest.acc.deployer.address,
        to: baseTest.bind.mcms.address,
        success: false,
        exitCode: mcms.Error.ProofCannotBeVerified,
      })
    })

    it('should fail when preOpCount is not consistent with proof', async () => {
      const corruptedMetadata = { ...baseTest.initialTestRootMetadata }
      corruptedMetadata.preOpCount = corruptedMetadata.preOpCount + 1n

      const signers = baseTest.testSigners.map((s) => s.keyPair)
      const [setRoot, opProofs] = merkleProof.build(
        signers,
        MCMSBaseSetRootAndExecuteTestSetup.TEST_VALID_UNTIL,
        baseTest.initialTestRootMetadata,
        baseTest.testOps,
      )
      setRoot.metadata = corruptedMetadata
      const setRootBody = mcms.builder.message.in.setRoot.encode(setRoot).asCell()
      const result = await baseTest.bind.mcms.sendInternal(
        baseTest.acc.deployer.getSender(),
        toNano('0.05'),
        setRootBody,
      )
      expect(result.transactions).toHaveTransaction({
        from: baseTest.acc.deployer.address,
        to: baseTest.bind.mcms.address,
        success: false,
        exitCode: mcms.Error.ProofCannotBeVerified,
      })
    })

    it('should fail when multiSig is not consistent with proof', async () => {
      const corruptedMetadata = { ...baseTest.initialTestRootMetadata }
      corruptedMetadata.multiSig = baseTest.acc.multisigOwner.address

      const signers = baseTest.testSigners.map((s) => s.keyPair)
      const [setRoot, opProofs] = merkleProof.build(
        signers,
        MCMSBaseSetRootAndExecuteTestSetup.TEST_VALID_UNTIL,
        baseTest.initialTestRootMetadata,
        baseTest.testOps,
      )
      setRoot.metadata = corruptedMetadata
      const setRootBody = mcms.builder.message.in.setRoot.encode(setRoot).asCell()
      const result = await baseTest.bind.mcms.sendInternal(
        baseTest.acc.deployer.getSender(),
        toNano('0.05'),
        setRootBody,
      )
      expect(result.transactions).toHaveTransaction({
        from: baseTest.acc.deployer.address,
        to: baseTest.bind.mcms.address,
        success: false,
        exitCode: mcms.Error.ProofCannotBeVerified,
      })
    })

    it('should fail when chainId is not consistent with proof', async () => {
      const corruptedMetadata = { ...baseTest.initialTestRootMetadata }
      corruptedMetadata.chainId = corruptedMetadata.chainId + 1n
      // Note: We also need to set the blockchain chainId to match for the chainId validation

      const signers = baseTest.testSigners.map((s) => s.keyPair)
      const [setRoot, opProofs] = merkleProof.build(
        signers,
        MCMSBaseSetRootAndExecuteTestSetup.TEST_VALID_UNTIL,
        baseTest.initialTestRootMetadata,
        baseTest.testOps,
      )
      setRoot.metadata = corruptedMetadata
      const setRootBody = mcms.builder.message.in.setRoot.encode(setRoot).asCell()
      const result = await baseTest.bind.mcms.sendInternal(
        baseTest.acc.deployer.getSender(),
        toNano('0.05'),
        setRootBody,
      )
      expect(result.transactions).toHaveTransaction({
        from: baseTest.acc.deployer.address,
        to: baseTest.bind.mcms.address,
        success: false,
        exitCode: mcms.Error.ProofCannotBeVerified,
      })
    })
  })

  describe('SetRootVerifySignaturesTest', () => {
    it('should revert on insufficient signatures for group quorum', async () => {
      const signersNum = 9
      expect(signersNum).toBeGreaterThanOrEqual(MCMSBaseSetRootAndExecuteTestSetup.SIGNERS_NUM)
      // Create a configuration with stricter quorum requirements
      const stricterGroupQuorums = new Map<number, number>()
      stricterGroupQuorums.set(0, 3) // Increase root group quorum to 3
      stricterGroupQuorums.set(1, 3) // Group 1 needs 3 signatures
      stricterGroupQuorums.set(2, 2) // Group 2 needs 2 signatures
      stricterGroupQuorums.set(3, 1) // Group 3 needs 1 signature

      // we assign 3 signers in each group, 0,1,2 in group 1, 3,4,5 in group 2, and
      // 6, 7, 8 in group 3.
      const signerGroups: number[] = []
      const signers: TestSigner[] = []
      for (let i = 0; i < signersNum; i++) {
        signers.push(baseTest.testSigners[i])
        const groupNum = Math.floor(i / 3) + 1
        signers[i].group = groupNum // Update the signer's group assignment
        signerGroups.push(groupNum)
      }

      // set the new partition of signers to groups
      {
        const setConfigBody = mcms.builder.message.in.setConfig
          .encode({
            queryId: 1n,
            signerAddresses: signers.map((s) => BigInt(s.address)),
            signerGroups,
            groupQuorums: stricterGroupQuorums,
            groupParents: baseTest.testGroupParents,
            clearRoot: false,
          })
          .asCell()
        const result = await baseTest.bind.mcms.sendInternal(
          baseTest.acc.multisigOwner.getSender(),
          toNano('1'),
          setConfigBody,
        )
        expect(result.transactions).toHaveTransaction({
          from: baseTest.acc.multisigOwner.address,
          to: baseTest.bind.mcms.address,
          success: true,
        })
      }

      // Create insufficient signatures (not enough for quorum)
      // With the new config:
      // - Group 1 needs 3 signatures but we'll provide only 2 (signers 0,1 - missing signer 2)
      // - Group 2 needs 2 signatures but we'll provide only 1 (signer 3 - missing signers 4,5)
      // - Group 3 needs 1 signature and we'll provide 3 (signers 6,7,8 - more than needed)
      // Root group needs 3 successful subgroups but only group 3 will be successful
      const insufficientSigners: TestSigner[] = [
        // 2 signatures from signers in group 1
        signers[0],
        signers[1],
        // skip s_signatures[2]
        // 1 signature from signers in group 2
        signers[3],
        // skip s_signatures[4]
        // skip s_signatures[5]
        // 3 signatures from signers in group 3
        signers[6],
        signers[7],
        signers[8],
      ]

      const [setRoot, opProofs] = merkleProof.build(
        insufficientSigners.map((s) => s.keyPair),
        MCMSBaseSetRootAndExecuteTestSetup.TEST_VALID_UNTIL,
        baseTest.initialTestRootMetadata,
        baseTest.testOps,
      )
      const setRootBody = mcms.builder.message.in.setRoot.encode(setRoot).asCell()
      const result = await baseTest.bind.mcms.sendInternal(
        baseTest.acc.deployer.getSender(),
        toNano('1'),
        setRootBody,
      )
      expect(result.transactions).toHaveTransaction({
        from: baseTest.acc.deployer.address,
        to: baseTest.bind.mcms.address,
        success: false,
        exitCode: mcms.Error.InsufficientSigners,
      })
    })

    it('should revert on no signatures', async () => {
      const [setRoot, opProofs] = merkleProof.build(
        [],
        MCMSBaseSetRootAndExecuteTestSetup.TEST_VALID_UNTIL,
        baseTest.initialTestRootMetadata,
        baseTest.testOps,
      )
      const setRootBody = mcms.builder.message.in.setRoot.encode(setRoot).asCell()
      const result = await baseTest.bind.mcms.sendInternal(
        baseTest.acc.deployer.getSender(),
        toNano('0.05'),
        setRootBody,
      )
      expect(result.transactions).toHaveTransaction({
        from: baseTest.acc.deployer.address,
        to: baseTest.bind.mcms.address,
        success: false,
        exitCode: mcms.Error.InsufficientSigners,
      })
    })

    it('should revert on repeated signatures', async () => {
      const signers = baseTest.testSigners.map((s) => s.keyPair)
      signers[0] = signers[1] // Repeat the first signer

      const [setRoot, opProofs] = merkleProof.build(
        signers,
        MCMSBaseSetRootAndExecuteTestSetup.TEST_VALID_UNTIL,
        baseTest.initialTestRootMetadata,
        baseTest.testOps,
      )
      const setRootBody = mcms.builder.message.in.setRoot.encode(setRoot).asCell()
      const result = await baseTest.bind.mcms.sendInternal(
        baseTest.acc.deployer.getSender(),
        toNano('0.05'),
        setRootBody,
      )
      expect(result.transactions).toHaveTransaction({
        from: baseTest.acc.deployer.address,
        to: baseTest.bind.mcms.address,
        success: false,
        exitCode: mcms.Error.SignersAdderssesMustBeStrictlyIncreasing,
      })
    })

    it('should revert on invalid signature on root', async () => {
      // Modify a leaf in the merkle tree to get a different root
      const signers = baseTest.testSigners.map((s) => s.keyPair)
      signers[0] = signers[1] // Repeat the first signer
      const [setRoot, opProofs] = merkleProof.build(
        signers,
        MCMSBaseSetRootAndExecuteTestSetup.TEST_VALID_UNTIL,
        baseTest.initialTestRootMetadata,
        baseTest.testOps,
      )
      const corruptOps = [...baseTest.testOps]
      corruptOps[0].data = beginCell().storeUint(0x2222222, 32).endCell()
      const [corruptSetRoot, _] = merkleProof.build(
        signers,
        MCMSBaseSetRootAndExecuteTestSetup.TEST_VALID_UNTIL,
        baseTest.initialTestRootMetadata,
        corruptOps,
      )
      setRoot.root = corruptSetRoot.root

      // Use old signatures (invalid for new root)
      const setRootBody = mcms.builder.message.in.setRoot.encode(setRoot).asCell()
      const result = await baseTest.bind.mcms.sendInternal(
        baseTest.acc.deployer.getSender(),
        toNano('0.05'),
        setRootBody,
      )
      expect(result.transactions).toHaveTransaction({
        from: baseTest.acc.deployer.address,
        to: baseTest.bind.mcms.address,
        success: false,
        exitCode: mcms.Error.InvalidSigner,
      })
    })

    it('should revert on inconsistent validUntil with signature', async () => {
      // Pass different validUntil but use signatures for original validUntil
      const signers = baseTest.testSigners.map((s) => s.keyPair)
      const [setRoot, opProofs] = merkleProof.build(
        signers,
        MCMSBaseSetRootAndExecuteTestSetup.TEST_VALID_UNTIL,
        baseTest.initialTestRootMetadata,
        baseTest.testOps,
      )
      setRoot.validUntil = MCMSBaseSetRootAndExecuteTestSetup.TEST_VALID_UNTIL + 1n

      const result = await baseTest.bind.mcms.sendInternal(
        baseTest.acc.deployer.getSender(),
        toNano('0.05'),
        mcms.builder.message.in.setRoot.encode(setRoot).asCell(),
      )

      expect(result.transactions).toHaveTransaction({
        from: baseTest.acc.deployer.address,
        to: baseTest.bind.mcms.address,
        success: false,
        exitCode: mcms.Error.InvalidSigner,
      })
    })
  })

  describe('SetRootCleanExpired', () => {
    it('should clean root from storage when expired', async () => {
      const signers = baseTest.testSigners.map((s) => s.keyPair)
      const [setRoot, opProofs] = merkleProof.build(
        signers,
        MCMSBaseSetRootAndExecuteTestSetup.TEST_VALID_UNTIL + 100n, // derive different root hash
        baseTest.initialTestRootMetadata,
        baseTest.testOps,
      )
      const setRootBody = mcms.builder.message.in.setRoot.encode(setRoot).asCell()

      const r1 = await baseTest.bind.mcms.sendInternal(
        baseTest.acc.deployer.getSender(),
        toNano('0.05'),
        setRootBody,
      )

      expect(r1.transactions).toHaveTransaction({
        from: baseTest.acc.deployer.address,
        to: baseTest.bind.mcms.address,
        success: true,
      })

      const cleanExpiredRootsBody = mcms.builder.message.in.cleanExpiredRoots
        .encode({
          queryId: 1n,
          roots: [
            {
              root: setRoot.root,
              validUntil: MCMSBaseSetRootAndExecuteTestSetup.TEST_VALID_UNTIL + 100n,
            },
          ],
        })
        .asCell()

      const r2 = await baseTest.bind.mcms.sendInternal(
        baseTest.acc.multisigOwner.getSender(),
        toNano('0.05'),
        cleanExpiredRootsBody,
      )

      expect(r2.transactions).toHaveTransaction({
        from: baseTest.acc.multisigOwner.address,
        to: baseTest.bind.mcms.address,
        success: false,
        exitCode: mcms.Error.RootNotExpired,
      })

      // Move time when root expired
      baseTest.warpTime(Number(MCMSBaseSetRootAndExecuteTestSetup.TEST_VALID_UNTIL) + 100 + 1)
      const r3 = await baseTest.bind.mcms.sendInternal(
        baseTest.acc.multisigOwner.getSender(),
        toNano('0.05'),
        cleanExpiredRootsBody,
      )

      expect(r3.transactions).toHaveTransaction({
        from: baseTest.acc.multisigOwner.address,
        to: baseTest.bind.mcms.address,
        success: true,
      })

      // Verify contract replied
      expect(r3.transactions).toHaveTransaction({
        from: baseTest.bind.mcms.address,
        op: mcms.opcodes.out.ExpiredRootsCleaned,
      })
    })
  })

  describe('SetRootMerkleShape', () => {
    it('should set and execute a root with a non-power-of-two op count and unsorted signers', async () => {
      // 5 ops + metadata => 6 leaves, which used to drop an intermediate level.
      const opCount = 5
      const ops = baseTest.createTestOps(opCount)
      const metadata = baseTest.createTestRootMetadata(0n, BigInt(opCount), false)

      // Pass signers in descending address order; the helper must sort them for setRoot.
      const signers = baseTest.testSigners
        .map((s) => s.keyPair)
        .sort((a, b) => {
          const aAddress = BigInt(computeAddress(a.publicKey))
          const bAddress = BigInt(computeAddress(b.publicKey))
          return aAddress < bAddress ? 1 : aAddress > bAddress ? -1 : 0
        })

      const [setRoot, opProofs] = merkleProof.build(
        signers,
        MCMSBaseSetRootAndExecuteTestSetup.TEST_VALID_UNTIL,
        metadata,
        ops,
      )
      expect(opProofs).toHaveLength(opCount)

      const result = await baseTest.bind.mcms.sendInternal(
        baseTest.acc.deployer.getSender(),
        toNano('0.05'),
        mcms.builder.message.in.setRoot.encode(setRoot).asCell(),
      )

      expect(result.transactions).toHaveTransaction({
        from: baseTest.acc.deployer.address,
        to: baseTest.bind.mcms.address,
        success: true,
      })

      // Every op must be provable against the computed root.
      baseTest.testOps = ops
      baseTest.opProofs = opProofs
      await baseTest.executeOperationsUpTo(opCount)
      expect(await baseTest.bind.mcms.getOpCount()).toEqual(BigInt(opCount))
    })
  })

  afterAll(async () => {
    if (process.env['COVERAGE'] === 'true') {
      await baseTest.generateCoverageArtifacts()
    }
  })
})
