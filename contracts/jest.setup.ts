import { expect } from '@jest/globals'
import { tonEquals } from './testing/helpers/common/utils'

expect.addEqualityTesters([tonEquals])
