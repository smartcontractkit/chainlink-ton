import { Address, beginCell, Builder, Cell, ContractProvider, Sender, SendMode } from '@ton/core'
import { KeyPair, sign } from '@ton/crypto'
import { uint8ArrayToBigInt } from '../../common/utils'

import { crc32 } from 'zlib'
import { errorCode, facilityId } from '../../common/wrapperUtils'
import { asSnakedCell, fromSnakeData } from '../../common/utils'

export const FACILITY_NAME = 'link.chain.ton.lib.ocr.MultiOCR3Base'
export const FACILITY_ID = facilityId(crc32(FACILITY_NAME))
export const ERROR_CODE = errorCode(crc32(FACILITY_NAME))

export enum Errors {
  BigFMustBePositive = 54500,
  StaticConfigCannotBeChanged,
  TooManySigners,
  BigFTooHigh,
  TooManyTransmitters,
  NoTransmitters,
  RepeatedSigners,
  RepeatedTransmitters,
  ConfigDigestMismatch,
  UnauthorizedTransmitter,
  WrongNumberOfSignatures,
  UnauthorizedSigner,
  NonUniqueSignatures,
  InvalidSignature,
  NonExistentOcrPluginType,
  NoSigners,
}

// TODO[?]: bigints
export const OCR3_PLUGIN_TYPE_COMMIT = BigInt(0x0000)
export const OCR3_PLUGIN_TYPE_EXECUTE = BigInt(0x0001)

export const opcodes = {
  in: {
    OP_SET_OCR3_CONFIG: crc32('OCR3Base_SetOCR3Config'),
  },
}

export type ReportContext = {
  configDigest: bigint
  padding: bigint // 0x00
  sequenceBytes: number
}

export type OCR3Config = {
  configInfo: ConfigInfo
  signers: bigint[] // public keys
  transmitters: Address[]
}

export type ConfigInfo = {
  configDigest: bigint
  bigF: number
  n: number
  isSignatureVerificationEnabled: boolean
}

export type SignatureEd25519 = {
  r: bigint
  s: bigint
  signer: bigint
}

export type Signer = {
  publicKey: Uint8Array // 32 bytes
  sign: (data: Buffer<ArrayBufferLike>) => Buffer
}

export function createSignatureWith(
  signer: Signer,
  data: Buffer<ArrayBufferLike>,
): SignatureEd25519 {
  const signature = signer.sign(data)

  const r = uint8ArrayToBigInt(signature.subarray(0, 32))
  const s = uint8ArrayToBigInt(signature.subarray(32, 64))
  const signerPublicKey = uint8ArrayToBigInt(signer.publicKey)

  return {
    r,
    s,
    signer: signerPublicKey,
  }
}

export function createSignature(key: KeyPair, data: Buffer<ArrayBufferLike>): SignatureEd25519 {
  const signer = {
    publicKey: key.publicKey,
    sign: (data: Buffer<ArrayBufferLike>) => sign(data, key.secretKey),
  }
  return createSignatureWith(signer, data)
}

export function newOCR3BaseExampleContractCell(chainId: number, contractId: number): Cell {
  return beginCell()
    .storeUint(contractId, 64)
    .storeUint(chainId, 8)
    .storeBit(false)
    .storeBit(false)
    .endCell()
}

export function ocr3ConfigFromCell(cell: Cell): OCR3Config {
  var cs = cell.beginParse()
  const configDigest = BigInt(cs.loadUintBig(256))
  const bigF = cs.loadUint(8)
  const n = cs.loadUint(8)
  const isSignatureVerificationEnabled = cs.loadBoolean()
  const signersCell = cs.loadRef()
  const transmittersCell = cs.loadRef()

  const signers = fromSnakeData(signersCell, (cs) => {
    return cs.loadUintBig(256)
  })
  const transmitters = fromSnakeData(transmittersCell, (cs) => {
    return cs.loadAddress()
  })

  return {
    configInfo: {
      configDigest,
      bigF,
      n,
      isSignatureVerificationEnabled,
    },
    signers,
    transmitters,
  }
}

export class OCR3Base {
  async sendSetOCR3Config(
    provider: ContractProvider,
    via: Sender,
    opts: {
      value: bigint
      queryId?: number
      configDigest: bigint
      ocrPluginType: number
      bigF: number
      isSignatureVerificationEnabled: boolean
      signers: bigint[] // public keys
      transmitters: Address[]
    },
  ) {
    await provider.internal(via, {
      value: opts.value,
      sendMode: SendMode.PAY_GAS_SEPARATELY,
      body: beginCell()
        .storeUint(opcodes.in.OP_SET_OCR3_CONFIG, 32)
        .storeUint(opts.queryId ?? 0, 64)
        .storeUint(opts.configDigest, 256)
        .storeUint(opts.ocrPluginType, 16)
        .storeUint(opts.bigF, 8)
        .storeBit(opts.isSignatureVerificationEnabled)
        .storeRef(asSnakedCell<bigint>(opts.signers, (item) => new Builder().storeUint(item, 256)))
        .storeRef(
          asSnakedCell<Address>(opts.transmitters, (item) => new Builder().storeAddress(item)),
        )
        .endCell(),
    })
  }
}

export const hashReport = (report: Cell, context: ReportContext) => {
  return beginCell()
    .storeRef(report)
    .storeUint(context.configDigest, 256)
    .storeUint(context.padding, 192) // padding, should be 0
    .storeUint(context.sequenceBytes, 64)
    .endCell()
    .hash()
}
