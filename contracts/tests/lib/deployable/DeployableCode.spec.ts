import * as fs from 'fs'
import * as path from 'path'
import * as c from '@ton/core'
import { deployable } from '@chainlink/ton-contracts'
import { contractCode, DEPLOYABLE_HASH } from '../../../testing/helpers/common/codeLoader'

const DEPLOYABLE_BOC = path.resolve(__dirname, '../../../contracts/lib/deployable/Deployable.boc')

describe('deployable.CODE', () => {
  it('has the pinned code hash', () => {
    expect(deployable.CODE.hash()).toEqual(DEPLOYABLE_HASH)
  })

  it('is the code in Deployable.boc', () => {
    const [code] = c.Cell.fromBoc(fs.readFileSync(DEPLOYABLE_BOC))

    expect(deployable.CODE.equals(code)).toBe(true)
  })

  it('is the code the build loads', async () => {
    expect(deployable.CODE.equals(await contractCode.ccip.local('Deployable'))).toBe(true)
  })
})
