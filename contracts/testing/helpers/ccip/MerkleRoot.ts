import { crc32 } from 'zlib'
import { errorCode, facilityId } from '../common/wrapperUtils'

export const CONTRACT_VERSION = '1.7.0'

export const FACILITY_NAME = 'link.chain.ton.ccip.MerkleRoot'
export const FACILITY_ID = facilityId(crc32(FACILITY_NAME))
export const ERROR_CODE = errorCode(crc32(FACILITY_NAME))
