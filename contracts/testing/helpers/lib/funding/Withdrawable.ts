import {
  Address,
  beginCell,
  Builder,
  Contract,
  ContractProvider,
  Sender,
  SendMode,
  Slice,
} from '@ton/core'
import { crc32 } from 'zlib'
import { errorCode, facilityId, CellCodec } from '../../common/wrapperUtils'

export const opcodes = {
  Withdraw: 0xf343fc1b, // crc32('Withdrawable_Withdraw')
}

export const FACILITY_NAME = 'link.chain.ton.lib.funding.Withdrawable'
export const FACILITY_ID = facilityId(crc32(FACILITY_NAME))
export const ERROR_CODE = errorCode(crc32(FACILITY_NAME))

export enum Error {
  InsufficientBalance = 57100, // Facility ID * 100
  HitReserve,
  InvalidRequest,
}

export type Withdraw = {
  queryId: bigint
  destination: Address
  amount: bigint
  reserve: bigint | null
  drainAllAvailable: boolean
}

export const builder = {
  message: {
    in: {
      withdraw: ((): CellCodec<Withdraw> => {
        return {
          encode: (msg: Withdraw): Builder => {
            return beginCell()
              .storeUint(opcodes.Withdraw, 32)
              .storeUint(msg.queryId, 64)
              .storeAddress(msg.destination)
              .storeCoins(msg.amount)
              .storeMaybeCoins(msg.reserve)
              .storeBit(msg.drainAllAvailable)
          },
          load: (src: Slice): Withdraw => {
            src.skip(32) // opcode
            return {
              queryId: src.loadUintBig(64),
              destination: src.loadAddress(),
              amount: src.loadCoins(),
              reserve: src.loadMaybeCoins(),
              drainAllAvailable: src.loadBit(),
            }
          },
        }
      })(),
    },
  },
}

export async function sendWithdrawableWithdraw(
  provider: ContractProvider,
  via: Sender,
  value: bigint,
  body: Withdraw,
) {
  await provider.internal(via, {
    value: value,
    sendMode: SendMode.PAY_GAS_SEPARATELY,
    body: builder.message.in.withdraw.encode(body).endCell(),
  })
}

export async function getReserve(provider: ContractProvider): Promise<bigint> {
  const { stack } = await provider.get('reserve', [])
  return stack.readBigNumber()
}

export interface Interface extends Contract {
  sendWithdrawableWithdraw(
    provider: ContractProvider,
    via: Sender,
    value: bigint,
    body: Withdraw,
  ): Promise<void>

  getReserve(provider: ContractProvider): Promise<bigint>
}
