import { Address } from '@ton/core'

export const DUMMY_ADDRESS: Address = Address.parse(
  '0:0000000000000000000000000000000000000000000000000000000000000000',
)

export const LINK_TOKEN: Address = Address.parse(
  '0:0000000000000000000000000000000000000000000000000000000000000002',
)

export const ZERO_ADDRESS: Address = Address.parse('0:' + '0'.repeat(64))
