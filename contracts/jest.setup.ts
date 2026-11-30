import { expect } from '@jest/globals'
import { tonEquals } from './testing/helpers/common/utils'
import { setupGenBindings } from './testing/helpers/common/setupGenBindings'

expect.addEqualityTesters([tonEquals])
setupGenBindings()
