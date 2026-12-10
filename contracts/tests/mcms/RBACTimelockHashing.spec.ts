import '@ton/test-utils'

import { asSnakedCell } from '../../testing/helpers/common/utils'

import { rbactl } from '../../testing/helpers/mcms'
import * as counter from '../../testing/helpers/examples/Counter'

import { BaseTestSetup, TestCode } from './BaseTest'

describe('MCMS - RBACTimelockHashingTest', () => {
  let baseTest: BaseTestSetup

  beforeAll(async () => {
    baseTest = await BaseTestSetup.beforeAll('hashing')
  })

  beforeEach(async () => {
    await baseTest.beforeEach()
  })

  it('should hash batch operation correctly', async () => {
    const calls = asSnakedCell<rbactl.Call>(
      [
        {
          target: baseTest.bind.counter.address,
          value: 0n,
          data: counter.builder.message.in.increaseCount.encode({ queryId: 1n }).asCell(),
        },
        {
          target: baseTest.bind.counter.address,
          value: 0n,
          data: counter.builder.message.in.increaseCount.encode({ queryId: 2n }).asCell(),
        },
      ],
      (c) => rbactl.builder.data.call.encode(c),
    )

    // Schedule operation
    const scheduleBody = rbactl.builder.message.in.scheduleBatch.encode({
      queryId: 1n,
      calls,
      predecessor: BaseTestSetup.NO_PREDECESSOR,
      salt: BaseTestSetup.EMPTY_SALT,
      delay: BaseTestSetup.MIN_DELAY,
    })

    // Get operation ID
    const operationBatch: rbactl.OperationBatch = {
      calls,
      predecessor: BaseTestSetup.NO_PREDECESSOR,
      salt: BaseTestSetup.EMPTY_SALT,
    }
    const hashedOperation = await baseTest.bind.timelock.getHashOperationBatch(operationBatch)

    const offchainId = rbactl.builder.data.operationBatch.encode(operationBatch).asCell().hash()
    const expectedHash = BigInt('0x' + offchainId.toString('hex'))

    expect(hashedOperation).toEqual(expectedHash)
  })

  afterAll(async () => {
    if (process.env['COVERAGE'] === 'true') {
      await baseTest.generateCoverageArtifacts()
    }
  })
})
