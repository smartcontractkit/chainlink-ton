import * as c from '@ton/core'

import { Router } from '../../../wrappers/gen/ccip/Router'
import { OffRamp } from '../../../wrappers/gen/ccip/OffRamp'
import { OnRamp } from '../../../wrappers/gen/ccip/OnRamp'
import { FeeQuoter } from '../../../wrappers/gen/ccip/FeeQuoter'
import { ReceiveExecutor } from '../../../wrappers/gen/ccip/ReceiveExecutor'
import { CCIPSendExecutor } from '../../../wrappers/gen/ccip/CCIPSendExecutor'
import { MerkleRoot } from '../../../wrappers/gen/ccip/MerkleRoot'

import { Receiver } from '../../../wrappers/gen/ccip/Receiver'

import { TokenPool } from '../../../wrappers/gen/ccip/pools/TokenPool'
import { BurnMintTokenPool } from '../../../wrappers/gen/ccip/pools/BurnMintTokenPool'
import { LockReleaseLockboxTokenPool } from '../../../wrappers/gen/ccip/pools/LockReleaseLockboxTokenPool'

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
