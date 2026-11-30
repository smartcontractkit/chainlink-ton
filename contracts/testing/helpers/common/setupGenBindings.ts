import * as c from '@ton/core'

import { Router } from '@chainlink/ton-ccip-contracts/bindings/Router'
import { OffRamp } from '@chainlink/ton-ccip-contracts/bindings/OffRamp'
import { OnRamp } from '@chainlink/ton-ccip-contracts/bindings/OnRamp'
import { FeeQuoter } from '@chainlink/ton-ccip-contracts/bindings/FeeQuoter'
import { ReceiveExecutor } from '@chainlink/ton-ccip-contracts/bindings/ReceiveExecutor'
import { CCIPSendExecutor } from '@chainlink/ton-ccip-contracts/bindings/CCIPSendExecutor'
import { MerkleRoot } from '@chainlink/ton-ccip-contracts/bindings/MerkleRoot'

import { Receiver } from '@chainlink/ton-ccip-contracts/bindings/lib/Receiver'

import { TokenPool } from '@chainlink/ton-ccip-contracts/bindings/pool/TokenPool'
import { BurnMintTokenPool } from '@chainlink/ton-ccip-contracts/bindings/pool/BurnMintTokenPool'
import { LockReleaseLockboxTokenPool } from '@chainlink/ton-ccip-contracts/bindings/pool/LockReleaseLockboxTokenPool'

import { TestMsgHasher } from '../../wrappers/lib/TestMsgHasher'
import { TestReceiver } from '../../wrappers/ccip/TestReceiver'

import * as CrossChainAddressCodec from '../ccip/CrossChainAddressCodec'

// Setup custom pack/unpack for CrossChainAddress
export function setupGenBindings() {
  const CCIPContracts = [
    CCIPSendExecutor,
    ReceiveExecutor,
    OffRamp,
    OnRamp,
    FeeQuoter,
    Router,
    MerkleRoot,
    Receiver,
  ]

  const TokenPools = [TokenPool, BurnMintTokenPool, LockReleaseLockboxTokenPool]

  const TestContracts = [TestMsgHasher, TestReceiver]

  for (const wrapper of [...CCIPContracts, ...TokenPools, ...TestContracts]) {
    wrapper.registerCustomPackUnpack(
      'CrossChainAddress',
      CrossChainAddressCodec.packToBuilder,
      CrossChainAddressCodec.unpackFromSlice,
    )
  }
}

export interface CellCodec<T> {
  fromSlice(s: c.Slice): T
  store(self: T, b: c.Builder): void
}
