import '@ton/test-utils'
import { crc32 } from 'zlib'
import { errorCode, facilityId } from '../testing/helpers/common/wrapperUtils'

import * as sx from '../testing/helpers/ccip/CCIPSendExecutor'
import { ERROR_CODE, FACILITY_ID, FACILITY_NAME } from '../testing/helpers/ccip/FeeQuoter'
import * as fq from '@chainlink/ton-ccip-contracts/bindings/FeeQuoter'
import * as mr from '../testing/helpers/ccip/MerkleRoot'
import * as offr from '../testing/helpers/ccip/OffRamp'
import * as onr from '../testing/helpers/ccip/OnRamp'
import * as rx from '../testing/helpers/ccip/ReceiveExecutor'
import * as rt from '../testing/helpers/ccip/Router'
import * as rece from '../testing/helpers/examples/Receiver'

import * as rtGen from '@chainlink/ton-ccip-contracts/bindings/Router'
import * as offrGen from '@chainlink/ton-ccip-contracts/bindings/OffRamp'
import * as onrGen from '@chainlink/ton-ccip-contracts/bindings/OnRamp'
import * as rxGen from '@chainlink/ton-ccip-contracts/bindings/ReceiveExecutor'
import * as sxGen from '@chainlink/ton-ccip-contracts/bindings/CCIPSendExecutor'
import * as mrGen from '@chainlink/ton-ccip-contracts/bindings/MerkleRoot'
import * as receGen from '../testing/wrappers/ccip/TestReceiver'

import * as deployable from '../testing/helpers/lib/Deployable'
import * as ownable2step from '../testing/helpers/lib/access/Ownable2Step'
import * as withdrawable from '../testing/helpers/lib/funding/Withdrawable'
import * as upgradeable from '../testing/helpers/lib/versioning/Upgradeable'
import * as ocr from '../testing/helpers/lib/ocr/MultiOCR3Base'
import * as mmp from '../testing/helpers/lib/merkle_proof/MerkleMultiProof'
import * as ocrbase from '../testing/helpers/lib/ocr/MultiOCR3Base'
import * as utils from '../testing/helpers/lib/utils/Utils'

import * as ac from '../testing/helpers/lib/access/AccessControl'
import * as mcms from '../testing/helpers/mcms/MCMS'
import * as rbact from '../testing/helpers/mcms/RBACTimelock'

describe('Exit Codes', () => {
  const cases = [
    {
      facilityId: sx.FACILITY_ID,
      facilityName: sx.FACILITY_NAME,
      errorCode: sx.ERROR_CODE,
      error0: sxGen.CCIPSendExecutor.Errors['CCIPSendExecutor_Error.StateNotExpected'],
    },
    {
      facilityId: FACILITY_ID,
      facilityName: FACILITY_NAME,
      errorCode: ERROR_CODE,
      error0: fq.FeeQuoter.Errors['FeeQuoter_Error.UnsupportedChainFamilySelector'],
    },
    {
      facilityId: mr.FACILITY_ID,
      facilityName: mr.FACILITY_NAME,
      errorCode: mr.ERROR_CODE,
      error0: mrGen.MerkleRoot.Errors['MerkleRoot_Error.AlreadyExecuted'],
    },
    {
      facilityId: offr.FACILITY_ID,
      facilityName: offr.FACILITY_NAME,
      errorCode: offr.ERROR_CODE,
      error0: offrGen.OffRamp.Errors['OffRamp_Error.MessageNotFromOwnedContract'],
    },
    {
      facilityId: onr.FACILITY_ID,
      facilityName: onr.FACILITY_NAME,
      errorCode: onr.ERROR_CODE,
      error0: onrGen.OnRamp.Errors['OnRamp_Error.UnknownDestChainSelector'],
    },
    {
      facilityId: rx.FACILITY_ID,
      facilityName: rx.FACILITY_NAME,
      errorCode: rx.ERROR_CODE,
      error0:
        rxGen.ReceiveExecutor.Errors['ReceiveExecutor_Error.UpdatingStateOfNonExecutedMessage'],
    },
    {
      facilityId: rt.FACILITY_ID,
      facilityName: rt.FACILITY_NAME,
      errorCode: rt.ERROR_CODE,
      error0: rtGen.Router.Errors['Router_Error.DestChainNotEnabled'],
    },
    {
      facilityId: rece.FACILITY_ID,
      facilityName: rece.FACILITY_NAME,
      errorCode: rece.ERROR_CODE,
      error0: receGen.TestReceiver.Errors['TestReceiver_Error.Rejected'],
    },
    {
      facilityId: ownable2step.FACILITY_ID,
      facilityName: ownable2step.FACILITY_NAME,
      errorCode: ownable2step.ERROR_CODE,
      error0: ownable2step.Errors.OnlyCallableByOwner,
    },
    {
      facilityId: withdrawable.FACILITY_ID,
      facilityName: withdrawable.FACILITY_NAME,
      errorCode: withdrawable.ERROR_CODE,
      error0: withdrawable.Error.InsufficientBalance,
    },
    {
      facilityId: upgradeable.FACILITY_ID,
      facilityName: upgradeable.FACILITY_NAME,
      errorCode: upgradeable.ERROR_CODE,
      error0: upgradeable.Error.VersionMismatch,
    },
    {
      facilityId: ocr.FACILITY_ID,
      facilityName: ocr.FACILITY_NAME,
      errorCode: ocr.ERROR_CODE,
      error0: ocr.Errors.BigFMustBePositive,
    },
    {
      facilityId: deployable.FACILITY_ID,
      facilityName: deployable.FACILITY_NAME,
      errorCode: deployable.ERROR_CODE,
      error0: deployable.Errors.ErrorNotOwner,
    },
    {
      facilityId: mmp.FACILITY_ID,
      facilityName: mmp.FACILITY_NAME,
      errorCode: mmp.ERROR_CODE,
      error0: mmp.Errors.InvalidProofLeavesCannotBeEmpty,
    },
    {
      facilityId: ocrbase.FACILITY_ID,
      facilityName: ocrbase.FACILITY_NAME,
      errorCode: ocrbase.ERROR_CODE,
      error0: ocrbase.Errors.BigFMustBePositive,
    },
    {
      facilityId: utils.FACILITY_ID,
      facilityName: utils.FACILITY_NAME,
      errorCode: utils.ERROR_CODE,
      error0: utils.Errors.InvalidData,
    },
    // MCMS
    {
      facilityId: ac.FACILITY_ID,
      facilityName: ac.FACILITY_NAME,
      errorCode: ac.ERROR_CODE,
      error0: ac.Error.UnauthorizedAccount,
    },
    {
      facilityId: mcms.FACILITY_ID,
      facilityName: mcms.FACILITY_NAME,
      errorCode: mcms.ERROR_CODE,
      error0: mcms.Error.OutOfBoundsNumSigners,
    },
    {
      facilityId: rbact.FACILITY_ID,
      facilityName: rbact.FACILITY_NAME,
      errorCode: rbact.ERROR_CODE,
      error0: rbact.Error.SelectorIsBlocked,
    },
  ]

  for (const { facilityId: id, facilityName, errorCode: ec, error0 } of cases) {
    it(`should have correct facility IDs and error codes for ${facilityName}`, () => {
      expect(id).toEqual(facilityId(crc32(facilityName)))
      expect(ec).toEqual(errorCode(crc32(facilityName)))
      expect(error0).toEqual(errorCode(crc32(facilityName)))
    })
  }
})
