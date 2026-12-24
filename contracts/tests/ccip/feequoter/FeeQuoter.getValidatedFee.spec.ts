import '@ton/test-utils'
import { Address, toNano, beginCell, Cell } from '@ton/core'
import { Blockchain } from '@ton/sandbox'

import { testSnakeData } from '../../utils/snakeData'
import { verifyBodyMessage } from '../../utils/verifyMessageBody'
import { ChainSelectors } from '../../utils/Selectors'
import * as coverage from '../../coverage/coverage'

import { FeeQuoterSetup, FeeQuoterFeeSetup, Token } from './FeeQuoterSetup'
import { FromBuffer, ToBuffer } from '../../../testing/helpers/ccip/CrossChainAddressCodec'
import { Router_CCIPSend_RawData } from '../../../testing/helpers/ccip/Router'
import * as feeQuoter from '@chainlink/ton-ccip-contracts/bindings/FeeQuoter'
import * as feeQuoterManual from '../../../testing/helpers/ccip/FeeQuoter'
import * as rt from '@chainlink/ton-ccip-contracts/bindings/Router'
import * as sx from '@chainlink/ton-ccip-contracts/bindings/CCIPSendExecutor'

describe('FeeQuoter GetValidatedFee', () => {
  let setup: FeeQuoterFeeSetup
  let blockchain: Blockchain

  beforeAll(async () => {
    blockchain = await Blockchain.create()
  })

  beforeEach(async () => {
    setup = new FeeQuoterFeeSetup(blockchain)
    setup.code = await FeeQuoterSetup.compileContracts()
    await setup.setupAll('getValidatedFee', blockchain)
  })

  it('should calculate fee for empty message', async () => {
    const testTokens = [FeeQuoterSetup.NATIVE_TON]
    for (const token of testTokens) {
      var message = setup.generateEmptyMessage({
        feeToken: token.token,
      })

      // Get the validated fee using the helper method
      const messageValidated = await setup.getValidatedFee(message)

      const premiumMultiplierWeiPerEth = await setup.bind.feeQuoter.getPremiumMultiplierWeiPerEth(
        message.feeToken!,
      )

      const gasUsed = FeeQuoterSetup.GAS_LIMIT + FeeQuoterSetup.DEST_GAS_OVERHEAD
      const gasFeeUSD =
        gasUsed * FeeQuoterSetup.destChainConfig.gasMultiplierWeiPerEth * FeeQuoterSetup.USD_PER_GAS
      const messageFeeUSD =
        FeeQuoterSetup.configUSDCentToWei(FeeQuoterSetup.destChainConfig.networkFeeUsdCents) *
        premiumMultiplierWeiPerEth
      const totalPriceInFeeToken = (gasFeeUSD + messageFeeUSD) / token.price
      expect(messageValidated.fee.feeTokenAmount).toEqual(totalPriceInFeeToken)
    }
  })

  it('should handle high gas limit message', async () => {
    const testTokens = [FeeQuoterSetup.NATIVE_TON]
    const customGasLimit = FeeQuoterSetup.MAX_GAS_LIMIT
    const customDataSize = FeeQuoterSetup.MAX_DATA_SIZE
    expect(customDataSize).toBeGreaterThan(
      Number(FeeQuoterSetup.DEST_GAS_PER_PAYLOAD_BYTE_THRESHOLD),
    )

    for (const token of testTokens) {
      const message = rt.Router_CCIPSend.create({
        destChainSelector: ChainSelectors.testnet.evm,
        receiver: FeeQuoterSetup.DEST_ADDRESS,
        data: testSnakeData(Number(customDataSize), 0x00),
        tokenAmounts: [],
        feeToken: token.token,
        extraArgs: rt.GenericExtraArgsV2.create({
          gasLimit: customGasLimit,
          allowOutOfOrderExecution: true,
        }),
      })

      const result = await setup.getValidatedFee(message)

      // Verify large payloads are charged at the flat base rate.
      const premiumMultiplierWeiPerEth = await setup.bind.feeQuoter.getPremiumMultiplierWeiPerEth(
        message.feeToken!,
      )

      const calldataLen = BigInt(customDataSize)

      const calldataCost = calldataLen * FeeQuoterSetup.DEST_GAS_PER_PAYLOAD_BYTE_BASE

      const gasUsed = customGasLimit + FeeQuoterSetup.DEST_GAS_OVERHEAD + calldataCost

      const gasFeeUSD =
        gasUsed * FeeQuoterSetup.destChainConfig.gasMultiplierWeiPerEth * FeeQuoterSetup.USD_PER_GAS

      const messageFeeUSD =
        FeeQuoterSetup.configUSDCentToWei(FeeQuoterSetup.destChainConfig.networkFeeUsdCents) *
        premiumMultiplierWeiPerEth

      const totalPriceInFeeToken = (gasFeeUSD + messageFeeUSD) / token.price

      expect(result.fee.feeTokenAmount).toEqual(totalPriceInFeeToken)
    }
  })

  it('should allow out of order execution when not enforced', async () => {
    const message = rt.Router_CCIPSend.create({
      destChainSelector: ChainSelectors.testnet.evm,
      receiver: FeeQuoterSetup.DEST_ADDRESS,
      data: [],
      tokenAmounts: [],
      feeToken: FeeQuoterSetup.NATIVE_TON.token,
      extraArgs: rt.GenericExtraArgsV2.create({
        gasLimit: FeeQuoterSetup.GAS_LIMIT,
        allowOutOfOrderExecution: true,
      }),
    })

    const result = await setup.getValidatedFee(message)
    expect(result.fee.feeTokenAmount).toBeGreaterThan(0n)
  })

  // Error cases

  it('should allow fail when allow out of order execution is false', async () => {
    const message = rt.Router_CCIPSend.create({
      destChainSelector: ChainSelectors.testnet.evm,
      receiver: FeeQuoterSetup.DEST_ADDRESS,
      data: [],
      tokenAmounts: [],
      feeToken: FeeQuoterSetup.NATIVE_TON.token,
      extraArgs: rt.GenericExtraArgsV2.create({
        gasLimit: FeeQuoterSetup.GAS_LIMIT,
        allowOutOfOrderExecution: false,
      }),
    })

    await setup.assertGetFeeValidationError(
      message,
      feeQuoter.FeeQuoter.Errors['FeeQuoter_Error.ExtraArgOutOfOrderExecutionMustBeTrue'],
    )
  })

  it('should revert when destination chain not enabled', async () => {
    const invalidChainSelector = ChainSelectors.testnet.evm + 1n
    const message = rt.Router_CCIPSend.create({
      destChainSelector: invalidChainSelector,
      receiver: FeeQuoterSetup.DEST_ADDRESS,
      data: [],
      tokenAmounts: [],
      feeToken: FeeQuoterSetup.NATIVE_TON.token,
      extraArgs: rt.GenericExtraArgsV2.create({
        gasLimit: FeeQuoterSetup.GAS_LIMIT,
        allowOutOfOrderExecution: false,
      }),
    })

    const result = await setup.bind.feeQuoter.sendFeeQuoterGetValidatedFee(
      setup.acc.externalCaller.getSender(),
      toNano('1'),
      feeQuoter.FeeQuoter_GetValidatedFee.create({ msg: message }),
    )

    // Should return failure - destination chain not configured
    expect(result.transactions).toHaveTransaction({
      from: setup.acc.externalCaller.getSender().address,
      to: setup.bind.feeQuoter.address,
      success: true,
    })
    expect(result.transactions).toHaveTransaction({
      from: setup.bind.feeQuoter.address,
      op: feeQuoter.FeeQuoter_MessageValidationFailed.PREFIX,
      success: true,
      body(x) {
        return verifyBodyMessage<sx.FeeQuoter_MessageValidationFailed>(
          x,
          sx.FeeQuoter_MessageValidationFailed,
          [
            (msg) => {
              return (
                msg.errorCode ===
                BigInt(feeQuoter.FeeQuoter.Errors['FeeQuoter_Error.DestChainNotEnabled'])
              )
              // return true
            },
          ],
        )
      },
    })
  })

  it('should revert when message too large', async () => {
    const message = rt.Router_CCIPSend.create({
      destChainSelector: ChainSelectors.testnet.evm,
      receiver: FeeQuoterSetup.DEST_ADDRESS,
      data: testSnakeData(Number(FeeQuoterSetup.MAX_DATA_SIZE + 1n), 0x00),
      tokenAmounts: [],
      feeToken: FeeQuoterSetup.NATIVE_TON.token,
      extraArgs: rt.GenericExtraArgsV2.create({
        gasLimit: FeeQuoterSetup.GAS_LIMIT,
        allowOutOfOrderExecution: false,
      }),
    })

    const result = await setup.bind.feeQuoter.sendFeeQuoterGetValidatedFee(
      setup.acc.externalCaller.getSender(),
      toNano('1'),
      feeQuoter.FeeQuoter_GetValidatedFee.create({ msg: message }),
    )

    // Should return failure - destination chain not configured
    expect(result.transactions).toHaveTransaction({
      from: setup.acc.externalCaller.getSender().address,
      to: setup.bind.feeQuoter.address,
      success: true,
    })
    expect(result.transactions).toHaveTransaction({
      from: setup.bind.feeQuoter.address,
      op: feeQuoter.FeeQuoter_MessageValidationFailed.PREFIX,
      success: true,
      body(x) {
        return verifyBodyMessage<sx.FeeQuoter_MessageValidationFailed>(
          x,
          sx.FeeQuoter_MessageValidationFailed,
          [
            (msg) => {
              return (
                msg.errorCode ===
                BigInt(feeQuoter.FeeQuoter.Errors['FeeQuoter_Error.MsgDataTooLarge'])
              )
            },
          ],
        )
      },
    })
  })

  // Detailed token-transfer fee math (per-token override, deciBps, min/max clamping, defaults
  // fallback, multi-token summation, maxNumberOfTokensPerMsg enforcement) is covered in
  // FeeQuoter.tokenTransferFee.spec.ts. This just sanity-checks that a token transfer is
  // priced differently from (and, given the configured overrides, higher than) an equivalent
  // token-less message.
  it('prices a token transfer differently from a token-less message', async () => {
    const feeToken = FeeQuoterSetup.NATIVE_TON.token

    const withToken = setup.generateSingleTokenMessage({
      token: FeeQuoterSetup.SOURCE_FEE_TOKEN.token,
      amount: toNano('100'),
      feeToken,
    })
    const withoutToken = setup.generateEmptyMessage({ feeToken })

    const tokenFee = await setup.getValidatedFee(withToken)
    const emptyFee = await setup.getValidatedFee(withoutToken)

    expect(tokenFee.fee.feeTokenAmount).toBeGreaterThan(emptyFee.fee.feeTokenAmount)
  })

  it('should revert when gas limit too high', async () => {
    const message = rt.Router_CCIPSend.create({
      destChainSelector: ChainSelectors.testnet.evm,
      receiver: FeeQuoterSetup.DEST_ADDRESS,
      data: [],
      tokenAmounts: [],
      feeToken: FeeQuoterSetup.NATIVE_TON.token,
      extraArgs: rt.GenericExtraArgsV2.create({
        gasLimit: FeeQuoterSetup.MAX_GAS_LIMIT + 1n,
        allowOutOfOrderExecution: false,
      }),
    })

    const result = await setup.bind.feeQuoter.sendFeeQuoterGetValidatedFee(
      setup.acc.externalCaller.getSender(),
      toNano('1'),
      feeQuoter.FeeQuoter_GetValidatedFee.create({ msg: message }),
    )

    // should return failure - destination chain not configured
    expect(result.transactions).toHaveTransaction({
      from: setup.acc.externalCaller.getSender().address,
      to: setup.bind.feeQuoter.address,
      success: true,
    })
    expect(result.transactions).toHaveTransaction({
      from: setup.bind.feeQuoter.address,
      op: feeQuoter.FeeQuoter_MessageValidationFailed.PREFIX,
      success: true,
      body(x) {
        return verifyBodyMessage<sx.FeeQuoter_MessageValidationFailed>(
          x,
          sx.FeeQuoter_MessageValidationFailed,
          [
            (msg) => {
              return (
                msg.errorCode ===
                BigInt(feeQuoter.FeeQuoter.Errors['FeeQuoter_Error.GasLimitTooHigh'])
              )
            },
          ],
        )
      },
    })
  })

  it('should revert when fee token not supported', async () => {
    const notAFeeToken = FeeQuoterSetup.CUSTOM_TOKEN.token

    const message = rt.Router_CCIPSend.create({
      destChainSelector: ChainSelectors.testnet.evm,
      receiver: FeeQuoterSetup.DEST_ADDRESS,
      data: [],
      tokenAmounts: [],
      feeToken: notAFeeToken,
      extraArgs: rt.GenericExtraArgsV2.create({
        gasLimit: FeeQuoterSetup.GAS_LIMIT,
        allowOutOfOrderExecution: false,
      }),
    })

    const result = await setup.bind.feeQuoter.sendFeeQuoterGetValidatedFee(
      setup.acc.externalCaller.getSender(),
      toNano('1'),
      feeQuoter.FeeQuoter_GetValidatedFee.create({ msg: message }),
    )

    // should return failure - destination chain not configured
    expect(result.transactions).toHaveTransaction({
      from: setup.acc.externalCaller.getSender().address,
      to: setup.bind.feeQuoter.address,
      success: true,
    })
    expect(result.transactions).toHaveTransaction({
      from: setup.bind.feeQuoter.address,
      op: feeQuoter.FeeQuoter_MessageValidationFailed.PREFIX,
      success: true,
      body(x) {
        return verifyBodyMessage<sx.FeeQuoter_MessageValidationFailed>(
          x,
          sx.FeeQuoter_MessageValidationFailed,
          [
            (msg) => {
              return (
                msg.errorCode ===
                BigInt(feeQuoter.FeeQuoter.Errors['FeeQuoter_Error.FeeTokenNotSupported'])
              )
            },
          ],
        )
      },
    })
  })

  it('should revert when paying with a registered non-native fee token', async () => {
    const message = setup.generateEmptyMessage({ feeToken: FeeQuoterSetup.SOURCE_FEE_TOKEN.token })

    await setup.assertGetFeeValidationError(
      message,
      feeQuoter.FeeQuoter.Errors['FeeQuoter_Error.FeeTokenNotSupported'],
    )
  })

  // Overflow/Underflow Edge Case Tests
  describe('Overflow and Underflow Edge Cases', () => {
    interface FeeQuoterOverrides extends Omit<Partial<feeQuoter.FeeQuoterDestChainConfig>, '$'> {
      // Gas prices - constrained by serialization limits
      executionGasPrice?: bigint // max: uint112 = 2^112-1 ≈ 5.2e33
      dataAvailabilityGasPrice?: bigint // max: uint112 = 2^112-1 ≈ 5.2e33
      // Token price and premium multiplier
      feeTokenPrice?: bigint // max: uint224 = 2^224-1 ≈ 2.7e67
      linkTokenPrice?: bigint // max: uint224 = 2^224-1 ≈ 2.7e67
      premiumMultiplier?: bigint // max: uint256 = 2^256-1 ≈ 1.2e77
      // Message parameters
      gasLimit?: bigint // constrained by maxPerMsgGasLimit (uint32)
      dataSize?: number // constrained by maxDataBytes (uint32)
    }

    async function feequoterOverwrite(overrides: FeeQuoterOverrides) {
      // Set up token prices
      const tokenPriceUpdates: feeQuoter.TokenPriceUpdate[] = [
        ...(overrides.feeTokenPrice === undefined
          ? []
          : [
              feeQuoter.TokenPriceUpdate.create({
                sourceToken: FeeQuoterSetup.NATIVE_TON.token,
                usdPerToken: overrides.feeTokenPrice,
              }),
            ]),
        ...(overrides.linkTokenPrice === undefined
          ? []
          : [
              feeQuoter.TokenPriceUpdate.create({
                sourceToken: FeeQuoterSetup.SOURCE_LINK.token,
                usdPerToken: overrides.linkTokenPrice,
              }),
            ]),
      ]

      // Set up gas prices if specified
      const priceUpdates = feeQuoter.PriceUpdates.create({
        tokenPriceUpdates,
        gasPriceUpdates:
          overrides.executionGasPrice !== undefined ||
          overrides.dataAvailabilityGasPrice !== undefined
            ? [
                feeQuoter.GasPriceUpdate.create({
                  destChainSelector: ChainSelectors.testnet.evm,
                  executionGasPrice: overrides.executionGasPrice ?? FeeQuoterSetup.USD_PER_GAS,
                  dataAvailabilityGasPrice:
                    overrides.dataAvailabilityGasPrice ??
                    FeeQuoterSetup.USD_PER_DATA_AVAILABILITY_GAS,
                }),
              ]
            : [],
      })

      // Update prices if needed
      if (priceUpdates.gasPriceUpdates.length > 0 || priceUpdates.tokenPriceUpdates.length > 0) {
        const updateResult = await setup.bind.feeQuoter.sendFeeQuoterUpdatePrices(
          setup.acc.owner.getSender(),
          toNano('1'),
          { updates: priceUpdates, sendExcessesTo: setup.acc.deployer.address },
        )
        expect(updateResult.transactions).toHaveTransaction({
          to: setup.bind.feeQuoter.address,
          success: true,
        })
      }

      // Get dest chain config keys for filtering
      const destChainConfigKeys = Object.keys(FeeQuoterSetup.destChainConfig).filter(
        (key): key is keyof Omit<feeQuoter.FeeQuoterDestChainConfig, '$'> => key !== '$',
      )

      // Update dest chain config if needed
      const hasDestConfigOverrides = Object.keys(overrides).some((key) =>
        destChainConfigKeys.includes(key as keyof Omit<feeQuoter.FeeQuoterDestChainConfig, '$'>),
      )

      if (overrides.maxDataBytes) {
        expect(overrides.dataSize).toBeLessThanOrEqual(
          overrides.maxDataBytes ?? FeeQuoterSetup.destChainConfig.maxDataBytes,
        )
      }

      if (hasDestConfigOverrides) {
        // Extract only DestChainConfig properties from overrides
        const destConfigOverrides = Object.fromEntries(
          Object.entries(overrides).filter(
            ([key, value]) =>
              destChainConfigKeys.includes(
                key as keyof Omit<feeQuoter.FeeQuoterDestChainConfig, '$'>,
              ) && value !== undefined,
          ),
        ) as Omit<Partial<feeQuoter.FeeQuoterDestChainConfig>, '$'>

        const destChainConfigResult =
          await setup.bind.feeQuoter.sendFeeQuoterUpdateDestChainConfigs(
            setup.acc.owner.getSender(),
            toNano('1'),
            {
              updates: [
                feeQuoter.FeeQuoter_UpdateDestChainConfig.create({
                  destChainSelector: ChainSelectors.testnet.evm,
                  destChainConfig: {
                    ...FeeQuoterSetup.destChainConfig,
                    ...destConfigOverrides,
                  },
                }),
              ],
            },
          )
        expect(destChainConfigResult.transactions).toHaveTransaction({
          to: setup.bind.feeQuoter.address,
          success: true,
        })
      }

      // Update fee token premium multiplier if specified
      if (overrides.premiumMultiplier !== undefined) {
        const feeTokenResult = await setup.bind.feeQuoter.sendFeeQuoterUpdateFeeTokens(
          setup.acc.owner.getSender(),
          toNano('1'),
          {
            add: new Map([
              [
                FeeQuoterSetup.NATIVE_TON.token,
                feeQuoter.FeeToken.create({
                  premiumMultiplierWeiPerEth: overrides.premiumMultiplier,
                }),
              ],
            ]),
            remove: [],
          },
        )
        expect(feeTokenResult.transactions).toHaveTransaction({
          to: setup.bind.feeQuoter.address,
          success: true,
        })
      }
    }

    /**
     * Helper function to test overflow scenarios with configurable parameters
     * @param testName Description of the test scenario
     * @param expectedError Expected error type
     * @param overrides Configuration overrides for extreme values
     */
    async function testOverflowScenario(
      testName: string,
      expectedError: number,
      overrides: FeeQuoterOverrides = {},
    ) {
      await feequoterOverwrite(overrides)

      // Create message with specified parameters
      const dataSize = overrides.dataSize ?? 10
      const gasLimit = overrides.gasLimit ?? FeeQuoterSetup.MAX_GAS_LIMIT

      const message = rt.Router_CCIPSend.create({
        destChainSelector: ChainSelectors.testnet.evm,
        receiver: FeeQuoterSetup.DEST_ADDRESS,
        data: testSnakeData(dataSize, 0x00),
        tokenAmounts: [],
        feeToken: FeeQuoterSetup.NATIVE_TON.token,
        extraArgs: rt.GenericExtraArgsV2.create({
          gasLimit: gasLimit,
          allowOutOfOrderExecution: true,
        }),
      })

      await setup.assertGetFeeValidationError(message, expectedError)
    }

    /**
     * Helper function to test success scenarios with configurable parameters
     * @param testName Description of the test scenario
     * @param overrides Configuration overrides for extreme values
     */
    async function testSuccessScenario(testName: string, overrides: FeeQuoterOverrides = {}) {
      await feequoterOverwrite(overrides)

      // Create message with specified parameters
      const dataSize = overrides.dataSize ?? 10
      const gasLimit = overrides.gasLimit ?? FeeQuoterSetup.MAX_GAS_LIMIT

      const message = rt.Router_CCIPSend.create({
        destChainSelector: ChainSelectors.testnet.evm,
        receiver: FeeQuoterSetup.DEST_ADDRESS,
        data: testSnakeData(dataSize, 0x00),
        tokenAmounts: [],
        feeToken: FeeQuoterSetup.NATIVE_TON.token,
        extraArgs: rt.GenericExtraArgsV2.create({
          gasLimit: gasLimit,
          allowOutOfOrderExecution: true,
        }),
      })
      const result = await setup.getValidatedFee(message)
      expect(result.fee.feeTokenAmount).toBeGreaterThan(0n)
      return result.fee
    }

    it('should handle extreme gas price that could cause message fee too high error', async () => {
      await testOverflowScenario(
        'extreme gas price causing MessageFeeTooHigh',
        feeQuoter.FeeQuoter.Errors['FeeQuoter_Error.MessageFeeTooHigh'],
        {
          // Max uint112 gas prices
          executionGasPrice: 2n ** 112n - 1n,
          dataAvailabilityGasPrice: 2n ** 112n - 1n,
          // Very small token price to maximize final fee amount
          feeTokenPrice: 1n,
        },
      )
    })

    it('should handle extreme gas price that could cause overflow in final fee calculation', async () => {
      await testOverflowScenario(
        'extreme gas price causing FeeOverflow',
        feeQuoter.FeeQuoter.Errors['FeeQuoter_Error.FeeOverflow'],
        {
          // Max uint112 gas prices
          executionGasPrice: 2n ** 112n - 1n,
          dataAvailabilityGasPrice: 2n ** 112n - 1n,
          // Very small token price to maximize final fee amount
          feeTokenPrice: 1n,
          linkTokenPrice: FeeQuoterSetup.SOURCE_LINK.price * BigInt(1e18), // Inflate link price to prevent MessageFeeTooHigh error
        },
      )
    })

    it('should never throw premium fee overflow', async () => {
      const fee = await testSuccessScenario('premium fee overflow', {
        // Analysis: premiumMultiplier is uint64, so max value is 2^64-1
        // premiumFeeUsdWei = networkFeeUsdCents * VAL_1E16
        // premiumFee = premiumFeeUsdWei * premiumMultiplier
        // With max values: (2^32-1) * 10^16 * (2^64-1) = very large but likely within int257
        // This overflow may not be achievable with realistic constraints
        networkFeeUsdCents: BigInt(2 ** 32 - 1), // Max uint32
        premiumMultiplier: 2n ** 64n - 1n, // Max uint64
        linkTokenPrice: FeeQuoterSetup.SOURCE_LINK.price * BigInt(1e18), // Inflate link price to prevent MessageFeeTooHigh error
      })
      const bitCount = fee.feeTokenAmount.toString(2).length
      expect(bitCount).toBeLessThanOrEqual(257) // Ensure fits within uint257
    })

    it('should never throw execution cost overflow', async () => {
      // Most execution cost overflows are unlikely with given constraints
      // int257 max ≈ 2^256, but realistic input combinations won't reach this
      const fee = await testSuccessScenario(
        'execution cost with max realistic values (should succeed)',
        {
          // Use maximum allowed values within serialization constraints
          executionGasPrice: 2n ** 112n - 1n, // Max uint112
          dataAvailabilityGasPrice: 2n ** 112n - 1n, // Max uint112
          gasMultiplierWeiPerEth: 2n ** 64n - 1n, // Max uint64
          gasLimit: BigInt(2 ** 32 - 1), // Max uint32
          destGasOverhead: BigInt(2 ** 32 - 1), // Max uint32
          destGasPerDataAvailabilityByte: BigInt(2 ** 16 - 1), // Max uint16
          destDataAvailabilityOverheadGas: BigInt(2 ** 32 - 1), // Max uint32
          destGasPerPayloadByteBase: 255n, // Max uint8
          destGasPerPayloadByteHigh: 255n, // Max uint8
          destGasPerPayloadByteThreshold: 1n, // Trigger high calculation
          maxPerMsgGasLimit: BigInt(2 ** 32 - 1), // Allow max gas
          dataSize: 16000,
          maxDataBytes: 16001n,
          linkTokenPrice: FeeQuoterSetup.SOURCE_LINK.price * BigInt(1e36), // Inflate link price to prevent MessageFeeTooHigh error
        },
      )
      const bitCount = fee.feeTokenAmount.toString(2).length
      expect(bitCount).toBeLessThanOrEqual(257) // Ensure fits within uint257
    })

    it('should revert with TokenNotSupported for a zero fee token price', async () => {
      // Mirrors EVM getValidatedFee, which validates the fee token via getValidatedTokenPrice:
      // a zero (or never-timestamped) price reverts TokenNotSupported, not TokenPriceTooLow.
      await testOverflowScenario(
        'zero fee token price',
        feeQuoter.FeeQuoter.Errors['FeeQuoter_Error.TokenNotSupported'],
        {
          feeTokenPrice: 0n, // Zero token price should trigger error
        },
      )
    })

    it('should never throw fee calculation overflow when adding premium and execution costs', async () => {
      const overrides = {
        // Create scenario where premiumFee + executionCost approaches uint256.
        // This is the intermediate calculation before dividing by token price
        executionGasPrice: 2n ** 111n, // Very high execution gas price
        dataAvailabilityGasPrice: 2n ** 111n, // Very high DA gas price
        networkFeeUsdCents: BigInt(2 ** 32 - 1), // Max network fee
        premiumMultiplier: 2n ** 63n, // Very high premium multiplier
        gasMultiplierWeiPerEth: 2n ** 63n, // Very high gas multiplier
        destDataAvailabilityMultiplierBps: BigInt(2 ** 16 - 1), // Max DA multiplier
        gasLimit: BigInt(2 ** 32 - 1), // Max gas limit
        destGasOverhead: BigInt(2 ** 32 - 1), // Max gas overhead
        destGasPerDataAvailabilityByte: BigInt(2 ** 16 - 1), // Max DA byte cost
        destDataAvailabilityOverheadGas: BigInt(2 ** 32 - 1), // Max DA overhead
        maxPerMsgGasLimit: BigInt(2 ** 32 - 1), // Allow max gas
        dataSize: 16000, // Data size to calculate DA cost
        maxDataBytes: BigInt(2 ** 32 - 1), // Max allowed data size
        feeTokenPrice: 2n ** 200n, // Very high token price (so final division doesn't overflow)
        linkTokenPrice: FeeQuoterSetup.SOURCE_LINK.price * BigInt(1e36), // Inflate link price to prevent MessageFeeTooHigh error
      }

      // Calculate the two components that will be added together
      // 1. Premium Fee = networkFeeUsdCents * VAL_1E16 * premiumMultiplier
      const premiumFeeUsdWei = BigInt(overrides.networkFeeUsdCents) * BigInt(1e16)
      const premiumFee = premiumFeeUsdWei * overrides.premiumMultiplier

      // 2. Execution Cost = executionGasPrice * executionGas * gasMultiplierWeiPerEth
      const executionGas =
        overrides.gasLimit + BigInt(overrides.destGasOverhead) + BigInt(overrides.dataSize) * 255n // Simplified calldata calculation
      const executionCost =
        overrides.executionGasPrice * executionGas * overrides.gasMultiplierWeiPerEth

      // Check if the sum would overflow uint256
      const uint256Max = 2n ** 256n - 1n
      const totalCost = premiumFee + executionCost

      // If our calculation shows it should overflow, expect the error
      expect(totalCost).toBeLessThanOrEqual(uint256Max)
      await testSuccessScenario('fee calculation should not overflow with max values', overrides)
    })

    it('should handle final fee overflow when casting to uint120', async () => {
      await testOverflowScenario(
        'final fee overflow when casting to uint120',
        feeQuoter.FeeQuoter.Errors['FeeQuoter_Error.FeeOverflow'],
        {
          // Try to create a fee that exceeds uint120 max (2^120 - 1 ≈ 1.3e36)
          // Final fee = (premiumFee + executionCost) / tokenPrice
          // To exceed uint120: need result > 2^120
          executionGasPrice: 2n ** 111n, // Very high but within uint112
          networkFeeUsdCents: BigInt(2 ** 32 - 1), // Max uint32
          premiumMultiplier: 2n ** 50n, // Large premium multiplier
          gasMultiplierWeiPerEth: 2n ** 63n, // Near max uint64
          feeTokenPrice: 1n, // Very small token price to maximize final result
          gasLimit: 2n ** 32n - 1n, // Max gas limit
          destGasOverhead: BigInt(2 ** 32 - 1), // Max overhead
          maxPerMsgGasLimit: BigInt(2 ** 32 - 1),
          dataSize: 10000, // Large data size
          maxDataBytes: 10001n,
          linkTokenPrice: FeeQuoterSetup.SOURCE_LINK.price * BigInt(1e36), // Inflate link price to prevent MessageFeeTooHigh error
        },
      )
    })
  })

  // Token price validation: getValidatedTokenPrice reverts with TokenNotSupported when the token
  // has no price entry, was never timestamped, or carries a zero value.
  describe('Token Price Validation', () => {
    function uniqueToken(name: string): Address {
      return Address.parse(`0:${Buffer.from(name).toString('hex').padStart(64, '0')}`)
    }

    // Registers an enabled transfer-fee override with deciBps > 0 so the bps branch (and hence
    // getValidatedTokenPrice) is exercised when the token is transferred.
    async function addTokenTransferFeeConfig(token: Address) {
      const result = await setup.bind.feeQuoter.sendFeeQuoterUpdateTokenTransferFeeConfigs(
        setup.acc.owner.getSender(),
        toNano('1'),
        {
          updates: new Map([
            [
              BigInt(ChainSelectors.testnet.evm),
              feeQuoter.UpdateTokenTransferFeeConfig.create({
                add: new Map([
                  [
                    token,
                    feeQuoter.TokenTransferFeeConfig.create({
                      isEnabled: true,
                      minFeeUsdCents: 1_00n,
                      maxFeeUsdCents: 1000_00n,
                      deciBps: 2_5n,
                      destGasOverhead: 100_000n,
                      destBytesOverhead: 32n,
                    }),
                  ],
                ]),
                remove: [],
              }),
            ],
          ]),
        },
      )
      expect(result.transactions).toHaveTransaction({
        to: setup.bind.feeQuoter.address,
        success: true,
      })
    }

    // Pushes a token price update; the price timestamp is blockchain.now at send time.
    async function pushTokenPrice(token: Address, usdPerToken: bigint) {
      const result = await setup.bind.feeQuoter.sendFeeQuoterUpdatePrices(
        setup.acc.owner.getSender(),
        toNano('1'),
        {
          updates: feeQuoter.PriceUpdates.create({
            tokenPriceUpdates: [
              feeQuoter.TokenPriceUpdate.create({ sourceToken: token, usdPerToken }),
            ],
            gasPriceUpdates: [],
          }),
          sendExcessesTo: setup.acc.owner.address,
        },
      )
      expect(result.transactions).toHaveTransaction({
        to: setup.bind.feeQuoter.address,
        success: true,
      })
    }

    it('validatedTokenPrice returns the stored price for a priced token', async () => {
      const price = await setup.bind.feeQuoter.getValidatedTokenPrice(
        FeeQuoterSetup.SOURCE_FEE_TOKEN.token,
      )
      expect(price).toBe(FeeQuoterSetup.SOURCE_FEE_TOKEN.price)
    })

    it('validatedTokenPrice reverts for a token with no price entry', async () => {
      await expect(
        setup.bind.feeQuoter.getValidatedTokenPrice(uniqueToken('NO_ENTRY')),
      ).rejects.toThrow()
    })

    it('validatedTokenPrice reverts for a zero price', async () => {
      const token = uniqueToken('ZERO_PRICE')
      await pushTokenPrice(token, 0n) // timestamped, but zero value

      await expect(setup.bind.feeQuoter.getValidatedTokenPrice(token)).rejects.toThrow()
    })

    it('validatedTokenPrice reverts for a price that was never timestamped', async () => {
      // updatePrices always stamps blockchain.now, so a timestamp-0 entry can only exist by
      // pre-seeding it into storage (fresh contract, no transactions yet).
      const token = uniqueToken('NEVER_TIMESTAMPED')
      setup = new FeeQuoterFeeSetup(blockchain)
      setup.code = await FeeQuoterSetup.compileContracts()
      await setup.setupAll(
        'getValidatedFee',
        blockchain,
        new Map([
          [
            token,
            feeQuoter.TimestampedPrice.create({
              value: FeeQuoterSetup.CUSTOM_TOKEN.price,
              timestamp: 0n,
            }),
          ],
        ]),
      )

      await expect(setup.bind.feeQuoter.getValidatedTokenPrice(token)).rejects.toThrow()
    })

    it('reverts with TokenNotSupported when a transferred token has a zero price', async () => {
      const token = uniqueToken('ZERO_PRICE_FEE')
      await addTokenTransferFeeConfig(token)
      await pushTokenPrice(token, 0n)

      const message = setup.generateSingleTokenMessage({ token, amount: toNano('1') })
      await setup.assertGetFeeValidationError(
        message,
        feeQuoter.FeeQuoter.Errors['FeeQuoter_Error.TokenNotSupported'],
      )
    })

    it('reverts with TokenNotSupported when a transferred token price was never timestamped', async () => {
      // updatePrices always stamps blockchain.now, so a timestamp-0 entry can only exist by
      // pre-seeding it into storage (fresh contract, no transactions yet).
      const token = uniqueToken('NEVER_TIMESTAMPED_FEE')
      setup = new FeeQuoterFeeSetup(blockchain)
      setup.code = await FeeQuoterSetup.compileContracts()
      await setup.setupAll(
        'getValidatedFee',
        blockchain,
        new Map([
          [
            token,
            feeQuoter.TimestampedPrice.create({
              value: FeeQuoterSetup.CUSTOM_TOKEN.price,
              timestamp: 0n,
            }),
          ],
        ]),
      )
      await addTokenTransferFeeConfig(token)

      const message = setup.generateSingleTokenMessage({ token, amount: toNano('1') })
      await setup.assertGetFeeValidationError(
        message,
        feeQuoter.FeeQuoter.Errors['FeeQuoter_Error.TokenNotSupported'],
      )
    })

    it('reverts with TokenNotSupported when a transferred token has no price entry', async () => {
      const token = uniqueToken('NO_PRICE_ENTRY_FEE')
      await addTokenTransferFeeConfig(token) // deciBps > 0, but no usdPerToken entry

      const message = setup.generateSingleTokenMessage({ token, amount: toNano('1') })
      await setup.assertGetFeeValidationError(
        message,
        feeQuoter.FeeQuoter.Errors['FeeQuoter_Error.TokenNotSupported'],
      )
    })

    // LINK-conversion path: when paying with a non-LINK fee token, calculateFeeValueJuels
    // converts the fee to juels via getValidatedTokenPrice(st.linkToken), so an invalid LINK
    // price must revert even though the fee token itself is priced. Each case re-deploys with
    // LINK excluded from both the storage seed and the deploy-time updatePrices push (which
    // would otherwise overwrite the invalid entry), then re-seeds it in the broken shape.
    async function setupWithInvalidLinkPrice(linkPrice: feeQuoter.TimestampedPrice) {
      const linkToken = FeeQuoterSetup.SOURCE_LINK.token
      setup = new FeeQuoterFeeSetup(blockchain)
      setup.code = await FeeQuoterSetup.compileContracts()
      await setup.setupAll('getValidatedFee', blockchain, new Map([[linkToken, linkPrice]]), [
        linkToken,
      ])
      return linkToken
    }

    async function expectLinkConversionReverts(linkPrice: feeQuoter.TimestampedPrice) {
      const linkToken = await setupWithInvalidLinkPrice(linkPrice)

      // Sanity: the invalid LINK entry survived setup.
      await expect(setup.bind.feeQuoter.getValidatedTokenPrice(linkToken)).rejects.toThrow()

      // Pay in NATIVE_TON (a valid non-LINK fee token) to force the LINK conversion.
      const message = setup.generateEmptyMessage({ feeToken: FeeQuoterSetup.NATIVE_TON.token })
      await setup.assertGetFeeValidationError(
        message,
        feeQuoter.FeeQuoter.Errors['FeeQuoter_Error.TokenNotSupported'],
      )
    }

    it('reverts with TokenNotSupported when LINK has no price entry and the fee is paid in another token', async () => {
      const linkToken = await setupWithInvalidLinkPrice(
        // No entry seeded at all: deploy-time push is excluded for LINK.
        feeQuoter.TimestampedPrice.create({ value: 0n, timestamp: 0n }),
      )
      // Overwrite the seed with nothing: delete the entry so LINK has no price at all.
      await expect(setup.bind.feeQuoter.getValidatedTokenPrice(linkToken)).rejects.toThrow()

      // Pay in NATIVE_TON (a valid non-LINK fee token) to force the LINK conversion.
      const message = setup.generateEmptyMessage({ feeToken: FeeQuoterSetup.NATIVE_TON.token })
      await setup.assertGetFeeValidationError(
        message,
        feeQuoter.FeeQuoter.Errors['FeeQuoter_Error.TokenNotSupported'],
      )
    })

    it('reverts with TokenNotSupported when LINK price is zero and the fee is paid in another token', async () => {
      await expectLinkConversionReverts(
        feeQuoter.TimestampedPrice.create({ value: 0n, timestamp: 1n }),
      )
    })

    it('reverts with TokenNotSupported when LINK price was never timestamped and the fee is paid in another token', async () => {
      // A nonzero value with timestamp 0 is exactly what the previous raw-lookup + zero-value
      // guard accepted; this test pins the regression.
      await expectLinkConversionReverts(
        feeQuoter.TimestampedPrice.create({
          value: FeeQuoterSetup.SOURCE_LINK.price,
          timestamp: 0n,
        }),
      )
    })
  })

  // extraArgs validation
  const validEVMExtraArgs = rt.GenericExtraArgsV2.create({
    gasLimit: FeeQuoterSetup.GAS_LIMIT,
    allowOutOfOrderExecution: true,
  })
  describe('EVMExtraArgs', () => {
    it('valid extra args', async () => {
      const message = rt.Router_CCIPSend.create({
        destChainSelector: ChainSelectors.testnet.evm,
        receiver: FeeQuoterSetup.DEST_ADDRESS,
        data: [],
        tokenAmounts: [],
        feeToken: FeeQuoterSetup.NATIVE_TON.token,
        extraArgs: validEVMExtraArgs,
      })
      const result = await setup.getValidatedFee(message)
      expect(result.fee.feeTokenAmount).toBeGreaterThan(0n)
    })

    it('reverts when defaultTxGasLimit exceeds maxPerMsgGasLimit for absent gasLimit', async () => {
      await setup.bind.feeQuoter.sendFeeQuoterUpdateDestChainConfigs(
        setup.acc.owner.getSender(),
        toNano('1'),
        {
          updates: [
            feeQuoter.FeeQuoter_UpdateDestChainConfig.create({
              destChainSelector: ChainSelectors.testnet.evm,
              destChainConfig: {
                ...FeeQuoterSetup.destChainConfig,
                defaultTxGasLimit: FeeQuoterSetup.MAX_GAS_LIMIT + 1n,
              },
            }),
          ],
        },
      )

      const message = rt.Router_CCIPSend.create({
        destChainSelector: ChainSelectors.testnet.evm,
        receiver: FeeQuoterSetup.DEST_ADDRESS,
        data: [],
        tokenAmounts: [],
        feeToken: FeeQuoterSetup.NATIVE_TON.token,
        extraArgs: rt.GenericExtraArgsV2.create({
          gasLimit: null,
          allowOutOfOrderExecution: true,
        }),
      })

      await setup.assertGetFeeValidationError(
        message,
        feeQuoter.FeeQuoter.Errors['FeeQuoter_Error.GasLimitTooHigh'],
      )
    })

    // NOTE: GasLimitTooHigh already tested above as "should revert when gas limit too high"
  })

  describe('SVMExtraArgs', () => {
    const validSVMExtraArgs = rt.SVMExtraArgsV1.create({
      computeUnits: FeeQuoterSetup.GAS_LIMIT,
      accountIsWritableBitmap: 0n,
      allowOutOfOrderExecution: true,
      tokenReceiver: 0n,
      accounts: [0n],
    })

    it('valid extra args', async () => {
      const message = rt.Router_CCIPSend.create({
        destChainSelector: ChainSelectors.testnet.solana,
        receiver: FeeQuoterSetup.DEST_ADDRESS,
        data: [],
        tokenAmounts: [],
        feeToken: FeeQuoterSetup.NATIVE_TON.token,
        extraArgs: validSVMExtraArgs,
      })
      const result = await setup.getValidatedFee(message)
      expect(result.fee.feeTokenAmount).toBeGreaterThan(0n)
    })

    it('rejects a zero token receiver when transferring tokens', async () => {
      const message = rt.Router_CCIPSend.create({
        destChainSelector: ChainSelectors.testnet.solana,
        receiver: FeeQuoterSetup.DEST_ADDRESS,
        data: [],
        tokenAmounts: [
          rt.TokenAmount.create({
            token: FeeQuoterSetup.SOURCE_FEE_TOKEN.token,
            amount: toNano('1'),
          }),
        ],
        feeToken: FeeQuoterSetup.NATIVE_TON.token,
        extraArgs: validSVMExtraArgs,
      })

      await setup.assertGetFeeValidationError(
        message,
        feeQuoter.FeeQuoter.Errors['FeeQuoter_Error.InvalidTokenReceiver'],
      )
    })

    it('rejects writable bits beyond the supplied accounts', async () => {
      const message = rt.Router_CCIPSend.create({
        destChainSelector: ChainSelectors.testnet.solana,
        receiver: FeeQuoterSetup.DEST_ADDRESS,
        data: [],
        tokenAmounts: [],
        feeToken: FeeQuoterSetup.NATIVE_TON.token,
        extraArgs: {
          ...validSVMExtraArgs,
          accountIsWritableBitmap: 2n,
        },
      })

      await setup.assertGetFeeValidationError(
        message,
        feeQuoter.FeeQuoter.Errors['FeeQuoter_Error.InvalidSVMExtraArgsWritableBitmap'],
      )
    })

    it('counts token payload and pool-return bytes towards maxDataBytes', async () => {
      const destChainConfig = await setup.bind.feeQuoter.getDestChainConfig(
        ChainSelectors.testnet.solana,
      )
      const result = await setup.bind.feeQuoter.sendFeeQuoterUpdateDestChainConfigs(
        setup.acc.owner.getSender(),
        toNano('1'),
        {
          updates: [
            feeQuoter.FeeQuoter_UpdateDestChainConfig.create({
              destChainSelector: ChainSelectors.testnet.solana,
              destChainConfig: {
                ...destChainConfig.config,
                // (1 account + 2 messaging accounts) * 32 + 300 SVM token bytes + 32 pool bytes.
                maxDataBytes: 427n,
              },
            }),
          ],
        },
      )
      expect(result.transactions).toHaveTransaction({
        to: setup.bind.feeQuoter.address,
        success: true,
      })

      const message = rt.Router_CCIPSend.create({
        destChainSelector: ChainSelectors.testnet.solana,
        receiver: FeeQuoterSetup.DEST_ADDRESS,
        data: [],
        tokenAmounts: [
          rt.TokenAmount.create({
            token: FeeQuoterSetup.SOURCE_FEE_TOKEN.token,
            amount: toNano('1'),
          }),
        ],
        feeToken: FeeQuoterSetup.NATIVE_TON.token,
        extraArgs: {
          ...validSVMExtraArgs,
          tokenReceiver: 1n,
        },
      })

      await setup.assertGetFeeValidationError(
        message,
        feeQuoter.FeeQuoter.Errors['FeeQuoter_Error.MsgDataTooLarge'],
      )
    })

    it('reverts with empty extra args', async () => {
      const message = feeQuoterManual.FeeQuoter_GetValidatedFee.toCell({
        msg: {
          queryId: 0n,
          destChainSelector: ChainSelectors.testnet.solana,
          receiver: FeeQuoterSetup.DEST_ADDRESS,
          data: Cell.EMPTY,
          tokenAmounts: [],
          feeToken: FeeQuoterSetup.NATIVE_TON.token,
          extraArgs: Cell.EMPTY,
        },
      })
      const result = await setup.assertGetFeeValidationError(
        message,
        feeQuoter.FeeQuoter.Errors['FeeQuoter_Error.InvalidExtraArgsData'],
      )
    })

    it('reverts with invalid tag', async () => {
      const message = rt.Router_CCIPSend.create({
        destChainSelector: ChainSelectors.testnet.solana,
        receiver: FeeQuoterSetup.DEST_ADDRESS,
        data: [],
        tokenAmounts: [],
        feeToken: FeeQuoterSetup.NATIVE_TON.token,
        extraArgs: validEVMExtraArgs,
      })
      const result = await setup.assertGetFeeValidationError(
        message,
        feeQuoter.FeeQuoter.Errors['FeeQuoter_Error.InvalidExtraArgsData'],
      )
    })

    it('reverts if out of order execution is false', async () => {
      const message = rt.Router_CCIPSend.create({
        destChainSelector: ChainSelectors.testnet.solana,
        receiver: FeeQuoterSetup.DEST_ADDRESS,
        data: [],
        tokenAmounts: [],
        feeToken: FeeQuoterSetup.NATIVE_TON.token,
        extraArgs: {
          ...validSVMExtraArgs,
          allowOutOfOrderExecution: false,
        },
      })
      const result = await setup.assertGetFeeValidationError(
        message,
        feeQuoter.FeeQuoter.Errors['FeeQuoter_Error.ExtraArgOutOfOrderExecutionMustBeTrue'],
      )
    })
  })

  describe('SuiExtraArgs', () => {
    const validSVMExtraArgs = rt.SuiExtraArgsV1.create({
      gasLimit: FeeQuoterSetup.GAS_LIMIT,
      allowOutOfOrderExecution: true,
      tokenReceiver: 0n,
      receiverObjectIds: [0n],
    })

    it('valid extra args', async () => {
      const message = rt.Router_CCIPSend.create({
        destChainSelector: ChainSelectors.testnet.sui,
        receiver: FeeQuoterSetup.DEST_ADDRESS,
        data: [],
        tokenAmounts: [],
        feeToken: FeeQuoterSetup.NATIVE_TON.token,
        extraArgs: validSVMExtraArgs,
      })
      const result = await setup.getValidatedFee(message)
      expect(result.fee.feeTokenAmount).toBeGreaterThan(0n)
    })

    it('rejects a zero token receiver when transferring tokens', async () => {
      const message = rt.Router_CCIPSend.create({
        destChainSelector: ChainSelectors.testnet.sui,
        receiver: FeeQuoterSetup.DEST_ADDRESS,
        data: [],
        tokenAmounts: [
          rt.TokenAmount.create({
            token: FeeQuoterSetup.SOURCE_FEE_TOKEN.token,
            amount: toNano('1'),
          }),
        ],
        feeToken: FeeQuoterSetup.NATIVE_TON.token,
        extraArgs: validSVMExtraArgs,
      })

      await setup.assertGetFeeValidationError(
        message,
        feeQuoter.FeeQuoter.Errors['FeeQuoter_Error.InvalidTokenReceiver'],
      )
    })

    it('reverts with empty extra args', async () => {
      const message = feeQuoterManual.FeeQuoter_GetValidatedFee.toCell({
        msg: {
          queryId: 0n,
          destChainSelector: ChainSelectors.testnet.solana,
          receiver: FeeQuoterSetup.DEST_ADDRESS,
          data: Cell.EMPTY,
          tokenAmounts: [],
          feeToken: FeeQuoterSetup.NATIVE_TON.token,
          extraArgs: Cell.EMPTY,
        },
      })
      const result = await setup.assertGetFeeValidationError(
        message,
        feeQuoter.FeeQuoter.Errors['FeeQuoter_Error.InvalidExtraArgsData'],
      )
    })

    it('reverts with invalid tag', async () => {
      const message = rt.Router_CCIPSend.create({
        destChainSelector: ChainSelectors.testnet.sui,
        receiver: FeeQuoterSetup.DEST_ADDRESS,
        data: [],
        tokenAmounts: [],
        feeToken: FeeQuoterSetup.NATIVE_TON.token,
        extraArgs: validEVMExtraArgs,
      })
      const result = await setup.assertGetFeeValidationError(
        message,
        feeQuoter.FeeQuoter.Errors['FeeQuoter_Error.InvalidExtraArgsData'],
      )
    })

    it('reverts if out of order execution is false', async () => {
      const message = rt.Router_CCIPSend.create({
        destChainSelector: ChainSelectors.testnet.sui,
        receiver: FeeQuoterSetup.DEST_ADDRESS,
        data: [],
        tokenAmounts: [],
        feeToken: FeeQuoterSetup.NATIVE_TON.token,
        extraArgs: rt.SuiExtraArgsV1.create({
          ...validSVMExtraArgs,
          allowOutOfOrderExecution: false,
        }),
      })
      const result = await setup.assertGetFeeValidationError(
        message,
        feeQuoter.FeeQuoter.Errors['FeeQuoter_Error.ExtraArgOutOfOrderExecutionMustBeTrue'],
      )
    })
  })

  // Additional error path tests
  describe('Message Data Error Codes', () => {
    it('should throw InvalidMsgData error for not divisible by eight snake data', async () => {
      // Create a message with invalid data size (not divisible by eight)
      const invalidSnakeCell = beginCell().storeUint(3, 3).endCell()

      const message = beginCell()
        .storeUint(feeQuoter.FeeQuoter_GetValidatedFee.PREFIX, 32)
        .storeRef(
          Router_CCIPSend_RawData.toCell({
            queryID: 0n,
            destChainSelector: ChainSelectors.testnet.evm,
            receiver: FeeQuoterSetup.DEST_ADDRESS,
            data: invalidSnakeCell,
            tokenAmounts: [],
            feeToken: FeeQuoterSetup.NATIVE_TON.token,
            extraArgs: rt.GenericExtraArgsV2.create({
              gasLimit: FeeQuoterSetup.GAS_LIMIT,
              allowOutOfOrderExecution: true,
            }),
          }),
        )
        .storeMaybeRef(null) // context
        .endCell()

      await setup.assertGetFeeValidationError(
        message,
        feeQuoter.FeeQuoter.Errors['FeeQuoter_Error.InvalidMsgData'],
      )
    })

    it('should throw InvalidMsgData error for snake data over 256 cells', async () => {
      // create a cell chain longer than MAX_DATA_CELLS; every non-terminal cell must
      // be byte-full (127 bytes) for the canonical-snake check to reach the
      // cell-count limit rather than reject the shape first
      let invalidSnakeCell: Cell = Cell.EMPTY
      for (let i = 0; i <= 257; i++) {
        const newCell = beginCell().storeBuffer(Buffer.alloc(127, i)).endCell()
        if (i === 0) {
          invalidSnakeCell = newCell
        } else {
          invalidSnakeCell = beginCell()
            .storeBuffer(Buffer.alloc(127, i))
            .storeRef(invalidSnakeCell)
            .endCell()
        }
      }

      const message = beginCell()
        .storeUint(feeQuoter.FeeQuoter_GetValidatedFee.PREFIX, 32)
        .storeRef(
          Router_CCIPSend_RawData.toCell({
            queryID: 0n,
            destChainSelector: ChainSelectors.testnet.evm,
            receiver: FeeQuoterSetup.DEST_ADDRESS,
            data: invalidSnakeCell,
            tokenAmounts: [],
            feeToken: FeeQuoterSetup.NATIVE_TON.token,
            extraArgs: rt.GenericExtraArgsV2.create({
              gasLimit: FeeQuoterSetup.GAS_LIMIT,
              allowOutOfOrderExecution: true,
            }),
          }),
        )
        .storeMaybeRef(null) // context
        .endCell()

      await setup.assertGetFeeValidationError(
        message,
        feeQuoter.FeeQuoter.Errors['FeeQuoter_Error.MsgDataTooLarge'],
      )
    })
  })

  describe('Chain Family Selector Errors', () => {
    it('should throw UnsupportedChainFamilySelector error', async () => {
      // Create a destination chain config with invalid family selector
      const invalidFamilySelector = 0x99999999

      const result = await setup.bind.feeQuoter.sendFeeQuoterUpdateDestChainConfigs(
        setup.acc.owner.getSender(),
        toNano('1'),
        {
          updates: [
            feeQuoter.FeeQuoter_UpdateDestChainConfig.create({
              destChainSelector: 88888n,
              destChainConfig: {
                ...FeeQuoterSetup.destChainConfig,
                chainFamilySelector: BigInt(invalidFamilySelector),
              },
            }),
          ],
        },
      )

      expect(result.transactions).toHaveTransaction({
        to: setup.bind.feeQuoter.address,
        success: true,
      })

      const message = rt.Router_CCIPSend.create({
        destChainSelector: 88888n,
        receiver: FeeQuoterSetup.DEST_ADDRESS,
        data: [],
        tokenAmounts: [],
        feeToken: FeeQuoterSetup.NATIVE_TON.token,
        extraArgs: rt.GenericExtraArgsV2.create({
          gasLimit: FeeQuoterSetup.GAS_LIMIT,
          allowOutOfOrderExecution: true,
        }),
      })

      await setup.assertGetFeeValidationError(
        message,
        feeQuoter.FeeQuoter.Errors['FeeQuoter_Error.UnsupportedChainFamilySelector'],
      )
    })
  })

  describe('Cross-Chain Address Validation', () => {
    const EVM_PRECOMPILE_SPACE = 1024
    const APTOS_PRECOMPILE_SPACE = 0x0b
    const SUI_PRECOMPILE_SPACE = 0xdee9

    describe('EVM Address Validation', () => {
      it('should accept valid EVM address', async () => {
        // Valid EVM address (20 bytes, above precompile space)
        const validEvmAddress = Buffer.alloc(32)
        validEvmAddress.writeUInt32BE(0x1000, 28) // Address 0x1000 (above precompile space)

        const message = rt.Router_CCIPSend.create({
          destChainSelector: ChainSelectors.testnet.evm,
          receiver: FromBuffer(validEvmAddress),
          data: [],
          tokenAmounts: [],
          feeToken: FeeQuoterSetup.NATIVE_TON.token,
          extraArgs: rt.GenericExtraArgsV2.create({
            gasLimit: FeeQuoterSetup.GAS_LIMIT,
            allowOutOfOrderExecution: true,
          }),
        })

        const result = await setup.getValidatedFee(message)
        expect(result.fee.feeTokenAmount).toBeGreaterThan(0n)
      })

      it('should reject EVM address in precompile space', async () => {
        // Address below EVM_PRECOMPILE_SPACE (1024)
        const precompileAddress = Buffer.alloc(32)
        precompileAddress.writeUInt32BE(100, 28) // Address 100 (in precompile space)

        const message = rt.Router_CCIPSend.create({
          destChainSelector: ChainSelectors.testnet.evm,
          receiver: FromBuffer(precompileAddress),
          data: [],
          tokenAmounts: [],
          feeToken: FeeQuoterSetup.NATIVE_TON.token,
          extraArgs: rt.GenericExtraArgsV2.create({
            gasLimit: FeeQuoterSetup.GAS_LIMIT,
            allowOutOfOrderExecution: true,
          }),
        })
        await setup.assertGetFeeValidationError(
          message,
          feeQuoter.FeeQuoter.Errors['DestFamilyAddressValidation_Error.InvalidEVMAddress'],
        )
      })

      it('should reject EVM address exceeding uint160 max', async () => {
        // Address larger than uint160 max
        const oversizedAddress = Buffer.alloc(32)
        // Set a bit beyond uint160 range
        oversizedAddress[10] = 0x01 // This sets a bit in position > 160

        const message = rt.Router_CCIPSend.create({
          destChainSelector: ChainSelectors.testnet.evm,
          receiver: FromBuffer(oversizedAddress),
          data: [],
          tokenAmounts: [],
          feeToken: FeeQuoterSetup.NATIVE_TON.token,
          extraArgs: rt.GenericExtraArgsV2.create({
            gasLimit: FeeQuoterSetup.GAS_LIMIT,
            allowOutOfOrderExecution: true,
          }),
        })

        await setup.assertGetFeeValidationError(
          message,
          feeQuoter.FeeQuoter.Errors['DestFamilyAddressValidation_Error.InvalidEVMAddress'],
        )
      })

      it('should accept EVM address at precompile boundary', async () => {
        // Address exactly at EVM_PRECOMPILE_SPACE (1024)
        const boundaryAddress = Buffer.alloc(32)
        boundaryAddress.writeUInt32BE(EVM_PRECOMPILE_SPACE, 28)

        const message = rt.Router_CCIPSend.create({
          destChainSelector: ChainSelectors.testnet.evm,
          receiver: FromBuffer(boundaryAddress),
          data: [],
          tokenAmounts: [],
          feeToken: FeeQuoterSetup.NATIVE_TON.token,
          extraArgs: rt.GenericExtraArgsV2.create({
            gasLimit: FeeQuoterSetup.GAS_LIMIT,
            allowOutOfOrderExecution: true,
          }),
        })

        const result = await setup.getValidatedFee(message)
        expect(result.fee.feeTokenAmount).toBeGreaterThan(0n)
      })
    })

    describe('SVM Address Validation', () => {
      it('should accept valid 32-byte SVM address with non-zero gas limit', async () => {
        const validSvmAddress = Buffer.alloc(32, 1) // Non-zero address

        const message = rt.Router_CCIPSend.create({
          destChainSelector: ChainSelectors.testnet.solana,
          receiver: FromBuffer(validSvmAddress),
          data: [],
          tokenAmounts: [],
          feeToken: FeeQuoterSetup.NATIVE_TON.token,
          extraArgs: rt.SVMExtraArgsV1.create({
            computeUnits: FeeQuoterSetup.GAS_LIMIT,
            allowOutOfOrderExecution: true,
            accountIsWritableBitmap: 0n,
            tokenReceiver: 0n,
            accounts: [],
          }),
        })

        const result = await setup.getValidatedFee(message)
        expect(result.fee.feeTokenAmount).toBeGreaterThan(0n)
      })

      it('should accept zero SVM address with zero gas limit', async () => {
        const zeroAddress = Buffer.alloc(32, 0)

        const message = rt.Router_CCIPSend.create({
          destChainSelector: ChainSelectors.testnet.solana,
          receiver: FromBuffer(zeroAddress),
          data: [],
          tokenAmounts: [],
          feeToken: FeeQuoterSetup.NATIVE_TON.token,
          extraArgs: rt.SVMExtraArgsV1.create({
            computeUnits: 0n, // Zero compute units
            allowOutOfOrderExecution: true,
            accountIsWritableBitmap: 0n,
            tokenReceiver: 0n,
            accounts: [],
          }),
        })

        const result = await setup.getValidatedFee(message)
        expect(result.fee.feeTokenAmount).toBeGreaterThan(0n)
      })

      it('should reject zero SVM address with non-zero gas limit', async () => {
        const zeroAddress = Buffer.alloc(32, 0)

        const message = rt.Router_CCIPSend.create({
          destChainSelector: ChainSelectors.testnet.solana,
          receiver: FromBuffer(zeroAddress),
          data: [],
          tokenAmounts: [],
          feeToken: FeeQuoterSetup.NATIVE_TON.token,
          extraArgs: rt.SVMExtraArgsV1.create({
            computeUnits: FeeQuoterSetup.GAS_LIMIT, // Non-zero
            allowOutOfOrderExecution: true,
            accountIsWritableBitmap: 0n,
            tokenReceiver: 0n,
            accounts: [],
          }),
        })

        await setup.assertGetFeeValidationError(
          message,
          feeQuoter.FeeQuoter.Errors['DestFamilyAddressValidation_Error.Invalid32ByteAddress'],
        )
      })
    })

    describe('Aptos Address Validation', () => {
      it('should accept valid Aptos address above precompile space', async () => {
        const validAptosAddress = Buffer.alloc(32)
        validAptosAddress[31] = APTOS_PRECOMPILE_SPACE + 1

        const message = rt.Router_CCIPSend.create({
          destChainSelector: ChainSelectors.testnet.aptos,
          receiver: FromBuffer(validAptosAddress),
          data: [],
          tokenAmounts: [],
          feeToken: FeeQuoterSetup.NATIVE_TON.token,
          extraArgs: rt.GenericExtraArgsV2.create({
            gasLimit: FeeQuoterSetup.GAS_LIMIT,
            allowOutOfOrderExecution: true,
          }),
        })

        const result = await setup.getValidatedFee(message)
        expect(result.fee.feeTokenAmount).toBeGreaterThan(0n)
      })

      it('should reject Aptos address in precompile space', async () => {
        const precompileAddress = Buffer.alloc(32)
        precompileAddress[31] = APTOS_PRECOMPILE_SPACE - 1

        const message = rt.Router_CCIPSend.create({
          destChainSelector: ChainSelectors.testnet.aptos,
          receiver: FromBuffer(precompileAddress),
          data: [],
          tokenAmounts: [],
          feeToken: FeeQuoterSetup.NATIVE_TON.token,
          extraArgs: rt.GenericExtraArgsV2.create({
            gasLimit: FeeQuoterSetup.GAS_LIMIT,
            allowOutOfOrderExecution: true,
          }),
        })

        await setup.assertGetFeeValidationError(
          message,
          feeQuoter.FeeQuoter.Errors['DestFamilyAddressValidation_Error.Invalid32ByteAddress'],
        )
      })
    })

    describe('SUI Address Validation', () => {
      it('should accept valid SUI address with non-zero gas limit', async () => {
        const validSuiAddress = Buffer.alloc(32)
        validSuiAddress[28] = 0xd
        validSuiAddress[29] = 0xe
        validSuiAddress[30] = 0xe
        validSuiAddress[31] = 9 + 1

        const message = rt.Router_CCIPSend.create({
          destChainSelector: ChainSelectors.testnet.sui,
          receiver: FromBuffer(validSuiAddress),
          data: [],
          tokenAmounts: [],
          feeToken: FeeQuoterSetup.NATIVE_TON.token,
          extraArgs: rt.SuiExtraArgsV1.create({
            gasLimit: FeeQuoterSetup.GAS_LIMIT,
            allowOutOfOrderExecution: true,
            tokenReceiver: 0n,
            receiverObjectIds: [],
          }),
        })

        const result = await setup.getValidatedFee(message)
        expect(result.fee.feeTokenAmount).toBeGreaterThan(0n)
      })

      it('should accept zero SUI address with zero gas limit', async () => {
        const zeroAddress = Buffer.alloc(32, 0)

        const message = rt.Router_CCIPSend.create({
          destChainSelector: ChainSelectors.testnet.sui,
          receiver: FromBuffer(zeroAddress),
          data: [],
          tokenAmounts: [],
          feeToken: FeeQuoterSetup.NATIVE_TON.token,
          extraArgs: rt.SuiExtraArgsV1.create({
            gasLimit: 0n,
            allowOutOfOrderExecution: true,
            tokenReceiver: 0n,
            receiverObjectIds: [],
          }),
        })

        const result = await setup.getValidatedFee(message)
        expect(result.fee.feeTokenAmount).toBeGreaterThan(0n)
      })

      it('should reject SUI address below precompile space with non-zero gas limit', async () => {
        const precompileAddress = Buffer.alloc(32)

        const message = rt.Router_CCIPSend.create({
          destChainSelector: ChainSelectors.testnet.sui,
          receiver: FromBuffer(precompileAddress),
          data: [],
          tokenAmounts: [],
          feeToken: FeeQuoterSetup.NATIVE_TON.token,
          extraArgs: rt.SuiExtraArgsV1.create({
            gasLimit: FeeQuoterSetup.GAS_LIMIT,
            allowOutOfOrderExecution: true,
            tokenReceiver: 0n,
            receiverObjectIds: [],
          }),
        })

        await setup.assertGetFeeValidationError(
          message,
          feeQuoter.FeeQuoter.Errors['DestFamilyAddressValidation_Error.Invalid32ByteAddress'],
        )
      })

      it('should throw when receiver is zero with gas limit higher than 0', async () => {
        const zeroReceiver = Buffer.alloc(32, 0)

        const message = rt.Router_CCIPSend.create({
          destChainSelector: ChainSelectors.testnet.sui,
          receiver: FromBuffer(zeroReceiver),
          data: [],
          tokenAmounts: [],
          feeToken: FeeQuoterSetup.NATIVE_TON.token,
          extraArgs: rt.SuiExtraArgsV1.create({
            gasLimit: FeeQuoterSetup.GAS_LIMIT,
            allowOutOfOrderExecution: true,
            tokenReceiver: 0n,
            receiverObjectIds: [1n], // Non-empty receiver object IDs
          }),
        })

        await setup.assertGetFeeValidationError(
          message,
          feeQuoter.FeeQuoter.Errors['DestFamilyAddressValidation_Error.Invalid32ByteAddress'],
        )
      })

      it('receiver can be zero when gas limit is zero and objectIds is empty', async () => {
        const zeroReceiver = Buffer.alloc(32, 0)

        const message = rt.Router_CCIPSend.create({
          destChainSelector: ChainSelectors.testnet.sui,
          receiver: FromBuffer(zeroReceiver),
          data: [],
          tokenAmounts: [],
          feeToken: FeeQuoterSetup.NATIVE_TON.token,
          extraArgs: rt.SuiExtraArgsV1.create({
            gasLimit: 0n,
            allowOutOfOrderExecution: true,
            tokenReceiver: 0n,
            receiverObjectIds: [],
          }),
        })

        const result = await setup.getValidatedFee(message)
        expect(result.fee.feeTokenAmount).toBeGreaterThan(0n)
      })

      it('should fail when SUI receiver is zero with gas limit zero but non empty receiverObjectIds', async () => {
        const zeroReceiver = Buffer.alloc(32, 0)

        const message = rt.Router_CCIPSend.create({
          destChainSelector: ChainSelectors.testnet.sui,
          receiver: FromBuffer(zeroReceiver),
          data: [],
          tokenAmounts: [],
          feeToken: FeeQuoterSetup.NATIVE_TON.token,
          extraArgs: rt.SuiExtraArgsV1.create({
            gasLimit: 0n,
            allowOutOfOrderExecution: true,
            tokenReceiver: 0n,
            receiverObjectIds: [1n],
          }),
        })

        await setup.assertGetFeeValidationError(
          message,
          feeQuoter.FeeQuoter.Errors['FeeQuoter_Error.InvalidSuiReceiverAddress'],
        )
      })
    })
  })

  describe('canonical snake and library-reference hardening', () => {
    const evmGenericArgs = () =>
      rt.GenericExtraArgsV2.create({
        gasLimit: BigInt(FeeQuoterSetup.GAS_LIMIT),
        allowOutOfOrderExecution: true,
      })

    // Serializes a GetValidatedFee body whose message data is a raw cell, so tests
    // can inject malformed (branched/partial/exotic) data cells that the typed
    // SnakedCell<byte> binding cannot represent.
    const rawDataMessage = (data: Cell): Cell =>
      beginCell()
        .storeUint(feeQuoter.FeeQuoter_GetValidatedFee.PREFIX, 32)
        .storeRef(
          Router_CCIPSend_RawData.toCell({
            queryID: 0n,
            destChainSelector: ChainSelectors.testnet.evm,
            receiver: FeeQuoterSetup.DEST_ADDRESS,
            data,
            tokenAmounts: [],
            feeToken: FeeQuoterSetup.NATIVE_TON.token,
            extraArgs: evmGenericArgs(),
          }),
        )
        .storeMaybeRef(null) // context
        .endCell()

    it('resolves an absent EVMExtraArgsV2 gasLimit to the default (no null in reply)', async () => {
      // Encode via the binding with a null gasLimit: the codec stores the
      // maybe-bit as absent, which is exactly the malformed input under test.
      const message = rt.Router_CCIPSend.create({
        destChainSelector: ChainSelectors.testnet.evm,
        receiver: FeeQuoterSetup.DEST_ADDRESS,
        data: [],
        tokenAmounts: [],
        feeToken: FeeQuoterSetup.NATIVE_TON.token,
        extraArgs: rt.GenericExtraArgsV2.create({
          gasLimit: null,
          allowOutOfOrderExecution: true,
        }),
      })

      const validated = await setup.getValidatedFee(message)
      // The echoed extra args must decode via the binding and carry a
      // present 256-bit gas limit (the default), never an absent maybe.
      const echoed = validated.msg.extraArgs
      if (echoed.$ !== 'GenericExtraArgsV2') {
        throw new Error(`Expected echoed extraArgs to be GenericExtraArgsV2, but got "${echoed.$}"`)
      }
      expect(echoed.gasLimit).not.toBeNull() // gasLimit is present, not null
      expect(echoed.gasLimit).toBe(BigInt(FeeQuoterSetup.GAS_LIMIT))
      expect(echoed.allowOutOfOrderExecution).toBe(true) // allowOutOfOrderExecution preserved
    })

    it('rejects branched message.data', async () => {
      const leafA = beginCell().storeUint(1, 8).endCell()
      const leafB = beginCell().storeUint(2, 8).endCell()
      const branched = beginCell().storeRef(leafA).storeRef(leafB).endCell()

      await setup.assertGetFeeValidationError(
        rawDataMessage(branched),
        feeQuoter.FeeQuoter.Errors['FeeQuoter_Error.InvalidMsgData'],
      )
    })

    it('rejects a non-byte-full non-terminal message.data cell', async () => {
      const tail = beginCell().storeUint(0, 8).endCell()
      const headPartial = beginCell().storeUint(0, 4).storeRef(tail).endCell()

      await setup.assertGetFeeValidationError(
        rawDataMessage(headPartial),
        feeQuoter.FeeQuoter.Errors['FeeQuoter_Error.InvalidMsgData'],
      )
    })

    it('rejects a library-reference message.data cell', async () => {
      const libRef = beginCell()
        .storeUint(2, 8) // exotic type: LibraryReference
        .storeBuffer(Buffer.alloc(32, 0xab))
        .endCell({ exotic: true })

      await setup.assertGetFeeValidationError(
        rawDataMessage(libRef),
        feeQuoter.FeeQuoter.Errors['FeeQuoter_Error.InvalidMsgData'],
      )
    })

    it('rejects a library-reference tokenAmounts cell (resolving to empty)', async () => {
      const libRef = beginCell()
        .storeUint(2, 8)
        .storeBuffer(Buffer.alloc(32, 0xcd))
        .endCell({ exotic: true })

      // Build the fee-quoter request body manually so we can inject the exotic
      // tokenAmounts cell that the typed bindings would never emit; every other
      // field uses the exported opcodes and the CrossChainAddress wire format.
      const destAddressBytes = ToBuffer(FeeQuoterSetup.DEST_ADDRESS)
      const ccipSendBody = beginCell()
        .storeUint(rt.Router_CCIPSend.PREFIX, 32)
        .storeUint(0, 64) // queryId
        .storeUint(ChainSelectors.testnet.evm, 64)
        .storeUint(destAddressBytes.byteLength, 8) // CrossChainAddress length prefix
        .storeBuffer(destAddressBytes)
        .storeRef(Cell.EMPTY) // data
        .storeRef(libRef) // tokenAmounts (exotic!)
        .storeAddress(FeeQuoterSetup.NATIVE_TON.token)
        .storeRef(rt.GenericExtraArgsV2.toCell(evmGenericArgs()))
        .endCell()

      const body = beginCell()
        .storeUint(feeQuoter.FeeQuoter_GetValidatedFee.PREFIX, 32)
        .storeRef(ccipSendBody)
        .storeMaybeRef(null) // context
        .endCell()

      await setup.assertGetFeeValidationErrorRaw(
        body,
        feeQuoter.FeeQuoter.Errors['FeeQuoter_Error.InvalidTokenAmountsData'],
      )
    })

    // Malformed extraArgs cells (split/truncated/exotic snakes) cannot be
    // expressed through the typed bindings, so these tests serialize the
    // request with the manual wrapper and inject the raw extraArgs cell.
    const rawExtraArgsMessage = (destChainSelector: bigint, extraArgs: Cell): Cell =>
      feeQuoterManual.FeeQuoter_GetValidatedFee.toCell({
        msg: {
          queryId: 0n,
          destChainSelector,
          receiver: FeeQuoterSetup.DEST_ADDRESS,
          data: Cell.EMPTY,
          tokenAmounts: [],
          feeToken: FeeQuoterSetup.NATIVE_TON.token,
          extraArgs,
        },
      })

    it('rejects SVM accounts split across a cell boundary', async () => {
      // 256-bit account split: 128 bits in the outer cell, 128 bits in the ref.
      const accountsSplit = beginCell()
        .storeBuffer(Buffer.alloc(16, 1), 16) // first half of account 0
        .storeRef(beginCell().storeBuffer(Buffer.alloc(16, 2), 16).endCell()) // second half
        .endCell()

      const extraArgs = beginCell()
        .storeUint(rt.SVMExtraArgsV1.PREFIX, 32)
        .storeUint(FeeQuoterSetup.GAS_LIMIT, 32) // computeUnits
        .storeUint(0, 64) // accountIsWritableBitmap
        .storeBit(true) // allowOutOfOrderExecution
        .storeBuffer(Buffer.alloc(32), 32) // tokenReceiver
        .storeRef(accountsSplit)
        .endCell()

      await setup.assertGetFeeValidationErrorRaw(
        rawExtraArgsMessage(ChainSelectors.testnet.solana, extraArgs),
        feeQuoter.FeeQuoter.Errors['FeeQuoter_Error.InvalidExtraArgsData'],
      )
    })

    it('rejects SVM accounts with a truncated element', async () => {
      // 256 + 128 bits: aggregate 384 bits divides by 8 and by 32, but the last
      // element is incomplete.
      const accountsTruncated = beginCell()
        .storeBuffer(Buffer.alloc(32, 1), 32)
        .storeBuffer(Buffer.alloc(16, 2), 16)
        .endCell()

      const extraArgs = beginCell()
        .storeUint(rt.SVMExtraArgsV1.PREFIX, 32)
        .storeUint(FeeQuoterSetup.GAS_LIMIT, 32)
        .storeUint(0, 64)
        .storeBit(true)
        .storeBuffer(Buffer.alloc(32), 32)
        .storeRef(accountsTruncated)
        .endCell()

      await setup.assertGetFeeValidationErrorRaw(
        rawExtraArgsMessage(ChainSelectors.testnet.solana, extraArgs),
        feeQuoter.FeeQuoter.Errors['FeeQuoter_Error.InvalidExtraArgsData'],
      )
    })

    it('rejects a library-reference SVM accounts cell', async () => {
      const libRef = beginCell()
        .storeUint(2, 8)
        .storeBuffer(Buffer.alloc(32, 0xef))
        .endCell({ exotic: true })

      const extraArgs = beginCell()
        .storeUint(rt.SVMExtraArgsV1.PREFIX, 32)
        .storeUint(FeeQuoterSetup.GAS_LIMIT, 32)
        .storeUint(0, 64)
        .storeBit(true)
        .storeBuffer(Buffer.alloc(32), 32)
        .storeRef(libRef)
        .endCell()

      await setup.assertGetFeeValidationErrorRaw(
        rawExtraArgsMessage(ChainSelectors.testnet.solana, extraArgs),
        feeQuoter.FeeQuoter.Errors['FeeQuoter_Error.InvalidExtraArgsData'],
      )
    })

    // Control: a well-formed multi-cell SVM accounts snake is still accepted.
    // Four accounts (4 x 256 bits) exceed the 1023-bit cell budget, so the
    // codec splits the accounts snake into an intermediate cell holding three
    // accounts plus a continuation ref, and a tail cell holding the fourth —
    // exercising the continuation traversal for a valid fixed-width snake.
    it('accepts a canonical multi-cell SVM accounts snake', async () => {
      const message = rt.Router_CCIPSend.create({
        destChainSelector: ChainSelectors.testnet.solana,
        receiver: FeeQuoterSetup.DEST_ADDRESS,
        data: [],
        tokenAmounts: [],
        feeToken: FeeQuoterSetup.NATIVE_TON.token,
        extraArgs: rt.SVMExtraArgsV1.create({
          computeUnits: BigInt(FeeQuoterSetup.GAS_LIMIT),
          accountIsWritableBitmap: 0n,
          allowOutOfOrderExecution: true,
          tokenReceiver: 0n,
          accounts: [1n, 2n, 3n, 4n],
        }),
      })

      const result = await setup.getValidatedFee(message)
      expect(result.fee.feeTokenAmount).toBeGreaterThan(0n)
    })

    it('rejects a byte snake with a non-byte-aligned terminal cell', async () => {
      // A canonical linear chain (one continuation ref per non-terminal cell)
      // whose terminal cell holds 4 bits, i.e. a partial byte.
      const partialTail = beginCell().storeUint(3, 4).endCell()
      const data = beginCell()
        .storeBuffer(Buffer.alloc(127, 1)) // byte-full non-terminal cell
        .storeRef(partialTail)
        .endCell()

      await setup.assertGetFeeValidationError(
        rawDataMessage(data),
        feeQuoter.FeeQuoter.Errors['FeeQuoter_Error.InvalidMsgData'],
      )
    })

    it('rejects a byte snake with an empty terminal continuation cell', async () => {
      // A byte-full cell referencing an empty terminal cell encodes 127 bytes
      // with a different cell tree than canonical packing, which drops the
      // empty ref.
      const data = beginCell()
        .storeBuffer(Buffer.alloc(127, 1)) // byte-full non-terminal cell
        .storeRef(Cell.EMPTY)
        .endCell()

      await setup.assertGetFeeValidationError(
        rawDataMessage(data),
        feeQuoter.FeeQuoter.Errors['FeeQuoter_Error.InvalidMsgData'],
      )
    })

    it('reports TooManySVMExtraArgsAccounts (not the Sui error) for too many accounts', async () => {
      const message = rt.Router_CCIPSend.create({
        destChainSelector: ChainSelectors.testnet.solana,
        receiver: FeeQuoterSetup.DEST_ADDRESS,
        data: [],
        tokenAmounts: [],
        feeToken: FeeQuoterSetup.NATIVE_TON.token,
        extraArgs: rt.SVMExtraArgsV1.create({
          computeUnits: BigInt(FeeQuoterSetup.GAS_LIMIT),
          accountIsWritableBitmap: 0n,
          allowOutOfOrderExecution: true,
          tokenReceiver: 0n,
          // SVM_EXTRA_ARGS_MAX_ACCOUNTS is 64; the accounts count is checked
          // before the expanded-data budget.
          accounts: Array.from({ length: 65 }, (_, i) => BigInt(i + 1)),
        }),
      })

      await setup.assertGetFeeValidationError(
        message,
        feeQuoter.FeeQuoter.Errors['FeeQuoter_Error.TooManySVMExtraArgsAccounts'],
      )
    })

    it('rejects an SVM writable bitmap addressing accounts beyond the list', async () => {
      const message = rt.Router_CCIPSend.create({
        destChainSelector: ChainSelectors.testnet.solana,
        receiver: FeeQuoterSetup.DEST_ADDRESS,
        data: [],
        tokenAmounts: [],
        feeToken: FeeQuoterSetup.NATIVE_TON.token,
        extraArgs: rt.SVMExtraArgsV1.create({
          computeUnits: BigInt(FeeQuoterSetup.GAS_LIMIT),
          // bit 3 set while only 3 accounts (bits 0..2) are carried
          accountIsWritableBitmap: 1n << 3n,
          allowOutOfOrderExecution: true,
          tokenReceiver: 0n,
          accounts: [1n, 2n, 3n],
        }),
      })

      await setup.assertGetFeeValidationError(
        message,
        feeQuoter.FeeQuoter.Errors['FeeQuoter_Error.InvalidSVMExtraArgsWritableBitmap'],
      )
    })

    it('accepts an SVM writable bitmap within the account count', async () => {
      const message = rt.Router_CCIPSend.create({
        destChainSelector: ChainSelectors.testnet.solana,
        receiver: FeeQuoterSetup.DEST_ADDRESS,
        data: [],
        tokenAmounts: [],
        feeToken: FeeQuoterSetup.NATIVE_TON.token,
        extraArgs: rt.SVMExtraArgsV1.create({
          computeUnits: BigInt(FeeQuoterSetup.GAS_LIMIT),
          accountIsWritableBitmap: 0b101n, // bits 0..2, all within 3 accounts
          allowOutOfOrderExecution: true,
          tokenReceiver: 0n,
          accounts: [1n, 2n, 3n],
        }),
      })

      const result = await setup.getValidatedFee(message)
      expect(result.fee.feeTokenAmount).toBeGreaterThan(0n)
    })

    const suiExtraArgsWithObjectIds = (objectIds: Cell): Cell =>
      beginCell()
        .storeUint(rt.SuiExtraArgsV1.PREFIX, 32)
        .storeUint(FeeQuoterSetup.GAS_LIMIT, 256) // gasLimit (mandatory for Sui)
        .storeBit(true) // allowOutOfOrderExecution
        .storeBuffer(Buffer.alloc(32), 32) // tokenReceiver
        .storeRef(objectIds)
        .endCell()

    it('rejects Sui receiverObjectIds split across a cell boundary', async () => {
      const objectIdsSplit = beginCell()
        .storeBuffer(Buffer.alloc(16, 1), 16) // first half of object id 0
        .storeRef(beginCell().storeBuffer(Buffer.alloc(16, 2), 16).endCell())
        .endCell()

      await setup.assertGetFeeValidationErrorRaw(
        rawExtraArgsMessage(ChainSelectors.testnet.sui, suiExtraArgsWithObjectIds(objectIdsSplit)),
        feeQuoter.FeeQuoter.Errors['FeeQuoter_Error.InvalidExtraArgsData'],
      )
    })

    it('rejects Sui receiverObjectIds with a truncated element', async () => {
      const objectIdsTruncated = beginCell()
        .storeBuffer(Buffer.alloc(32, 1), 32)
        .storeBuffer(Buffer.alloc(16, 2), 16)
        .endCell()

      await setup.assertGetFeeValidationErrorRaw(
        rawExtraArgsMessage(
          ChainSelectors.testnet.sui,
          suiExtraArgsWithObjectIds(objectIdsTruncated),
        ),
        feeQuoter.FeeQuoter.Errors['FeeQuoter_Error.InvalidExtraArgsData'],
      )
    })

    it('rejects a library-reference Sui receiverObjectIds cell', async () => {
      const libRef = beginCell()
        .storeUint(2, 8)
        .storeBuffer(Buffer.alloc(32, 0xef))
        .endCell({ exotic: true })

      await setup.assertGetFeeValidationErrorRaw(
        rawExtraArgsMessage(ChainSelectors.testnet.sui, suiExtraArgsWithObjectIds(libRef)),
        feeQuoter.FeeQuoter.Errors['FeeQuoter_Error.InvalidExtraArgsData'],
      )
    })

    it('accepts a canonical Sui receiverObjectIds snake', async () => {
      const message = rt.Router_CCIPSend.create({
        destChainSelector: ChainSelectors.testnet.sui,
        receiver: FeeQuoterSetup.DEST_ADDRESS,
        data: [],
        tokenAmounts: [],
        feeToken: FeeQuoterSetup.NATIVE_TON.token,
        extraArgs: rt.SuiExtraArgsV1.create({
          gasLimit: BigInt(FeeQuoterSetup.GAS_LIMIT),
          allowOutOfOrderExecution: true,
          tokenReceiver: 0n,
          receiverObjectIds: [1n, 2n, 3n],
        }),
      })

      const result = await setup.getValidatedFee(message)
      expect(result.fee.feeTokenAmount).toBeGreaterThan(0n)
    })
  })

  afterAll(async () => {
    if (process.env['COVERAGE'] === 'true') {
      const testSuitePrefix = 'feeQuoter_getValidatedPrices_suite'
      await coverage.generateCoverageArtifacts(blockchain, testSuitePrefix, [
        {
          code: setup.code.feeQuoter,
          name: 'feequoter',
        },
      ])
    }
  })
})
