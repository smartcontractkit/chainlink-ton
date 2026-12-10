import * as withdrawable from '../../../testing/helpers/lib/funding/Withdrawable'
import { crc32 } from 'zlib'

describe('Withdrawable', () => {
  it('should have correct opcode', async () => {
    expect(withdrawable.opcodes.Withdraw).toBe(crc32('Withdrawable_Withdraw'))
  })
})
