import '@ton/test-utils'

import { beginCell, toNano } from '@ton/core'
import { Blockchain } from '@ton/sandbox'

import * as coverage from '../../coverage/coverage'
import { contractCode } from '../../../testing/helpers/common/codeLoader'
import * as ownable2step from '../../../testing/helpers/lib/access/Ownable2Step'
import * as tar from '@chainlink/ton-ccip-contracts/bindings/TokenAdminRegistry'
import * as tare from '@chainlink/ton-ccip-contracts/bindings/TokenAdminRegistryEntry'
import { Costs, ENTRY_VERSION, EventTopics } from '../../../testing/helpers/ccip/TokenAdminRegistry'
import { generateRandomTonAddress } from '../../../testing/helpers/common/utils'
import { TVMError } from '../../utils/tvmErrors'
import {
  EntryErrors,
  Fixture,
  OPERATION_VALUE,
  RegistryErrors,
  accountState,
  answerPoolProbe,
  answerWalletQuery,
  coverageConfig,
  createBlockchain,
  entryAddress,
  entryFor,
  expectRootFailure,
  registerToken,
  returnedTokenInfo,
  rootEvent,
  setup,
  tokenInfo,
} from './TokenAdminRegistry.Setup'

describe('TokenAdminRegistry - Register Token', () => {
  let blockchain: Blockchain
  let fx: Fixture

  beforeAll(async () => {
    blockchain = await createBlockchain()
  })

  beforeEach(async () => {
    fx = await setup(blockchain)
  })

  it('deploys the entry at its deterministic address with a pending administrator', async () => {
    await registerToken(fx)
    const entry = entryFor(fx)

    expect(await entry.getTokenAdminRegistryConfig()).toEqual(
      tare.TokenRegistry_AdminConfig.create({
        tokenAdminRegistry: fx.registry.address,
        administrator: null,
        pendingAdministrator: fx.administrator.address,
      }),
    )
    expect(await entry.getTokenInfo()).toEqual(tokenInfo(fx))
  })

  it('deploys the entry with the entry code compiled into the root', async () => {
    await registerToken(fx)
    expect((await accountState(fx)).code).toEqual(
      await contractCode.ccip.local('TokenAdminRegistryEntry'),
    )
    expect(await entryFor(fx).getEntryVersion()).toEqual(ENTRY_VERSION)
  })

  it('relays the initial administrator proposal event through the root', async () => {
    const result = await registerToken(fx, { queryId: 101n })

    expect(
      tar.TokenAdminRegistry_AdministratorTransferRequested.fromSlice(
        rootEvent(fx, result, EventTopics.AdministratorTransferRequested),
      ),
    ).toEqual(
      tar.TokenAdminRegistry_AdministratorTransferRequested.create({
        queryId: 101n,
        token: fx.token,
        currentAdministrator: null,
        newAdministrator: fx.administrator.address,
      }),
    )
  })

  it('registers tokens into independent entries', async () => {
    await registerToken(fx)
    await registerToken(fx, {
      token: fx.otherToken,
      administrator: fx.replacementAdministrator.address,
    })

    expect(entryAddress(fx)).not.toEqualAddress(entryAddress(fx, fx.otherToken))
    expect((await entryFor(fx).getTokenAdminRegistryConfig()).pendingAdministrator).toEqualAddress(
      fx.administrator.address,
    )
    const otherEntry = entryFor(fx, fx.otherToken)
    expect((await otherEntry.getTokenAdminRegistryConfig()).pendingAdministrator).toEqualAddress(
      fx.replacementAdministrator.address,
    )
    expect(await otherEntry.getTokenInfo()).toEqual(tokenInfo(fx, fx.pool, fx.otherToken))
  })

  it('rejects registration by non-owners', async () => {
    const result = await fx.registry.sendTokenAdminRegistryRegisterToken(
      fx.other.getSender(),
      OPERATION_VALUE,
      {
        tokenAddress: fx.token,
        tokenInfo: tokenInfo(fx),
        administrator: fx.administrator.address,
      },
    )
    expect(result.transactions).toHaveTransaction({
      from: fx.other.address,
      to: fx.registry.address,
      success: false,
      exitCode: ownable2step.Errors.OnlyCallableByOwner,
    })
    expect(result.transactions).not.toHaveTransaction({ to: entryAddress(fx) })
  })

  it('requires value for the entry deployment', async () => {
    const result = await fx.registry.sendTokenAdminRegistryRegisterToken(
      fx.owner.getSender(),
      Costs.registerToken - 1n,
      {
        tokenAddress: fx.token,
        tokenInfo: tokenInfo(fx),
        administrator: fx.administrator.address,
      },
    )
    expectRootFailure(
      fx,
      result,
      fx.owner.address,
      RegistryErrors['TokenAdminRegistry_Error.InsufficientValue'],
    )
    expect(result.transactions).not.toHaveTransaction({ to: entryAddress(fx) })
  })

  // `address` cannot hold addr_none, so the message is rejected while being parsed.
  it('rejects registration without an administrator', async () => {
    const body = beginCell()
      .storeUint(tar.TokenAdminRegistry_RegisterToken.PREFIX, 32)
      .storeUint(0, 64)
      .storeAddress(fx.token)
      .storeRef(tar.TokenRegistry_TokenInfo.toCell(tokenInfo(fx)))
      .storeAddress(null)
      .endCell()
    const result = await fx.owner.send({ to: fx.registry.address, value: OPERATION_VALUE, body })
    expect(result.transactions).toHaveTransaction({
      from: fx.owner.address,
      to: fx.registry.address,
      success: false,
      exitCode: TVMError.ComputePhaseCellUnderflow,
    })
    expect(result.transactions).not.toHaveTransaction({ to: entryAddress(fx) })
  })

  it('is create-only and leaves an existing entry unchanged on retry', async () => {
    await registerToken(fx)
    const entry = entryFor(fx)
    const before = await accountState(fx)

    const retry = await fx.registry.sendTokenAdminRegistryRegisterToken(
      fx.owner.getSender(),
      OPERATION_VALUE,
      {
        tokenAddress: fx.token,
        tokenInfo: tokenInfo(fx, fx.replacementPool),
        administrator: fx.replacementAdministrator.address,
      },
    )
    expect(retry.transactions).toHaveTransaction({
      from: fx.registry.address,
      to: entry.address,
      success: false,
    })
    expect(await accountState(fx)).toEqual(before)
  })

  it('rejects a registration-initialized message not sent by the entry itself', async () => {
    await registerToken(fx)
    const entry = entryFor(fx)

    for (const sender of [fx.other.getSender(), blockchain.sender(fx.registry.address)]) {
      const result = await entry.sendTokenAdminRegistryEntryRegistrationInitialized(
        sender,
        toNano('0.05'),
        { queryId: 1n },
      )
      expect(result.transactions).toHaveTransaction({
        to: entry.address,
        success: false,
        exitCode: EntryErrors['TokenAdminRegistryEntry_Error.Unauthorized'],
      })
    }
  })

  describe('TEP-89 check', () => {
    const verifyToken = (token = fx.token, value = OPERATION_VALUE) =>
      fx.registry.sendTokenAdminRegistryVerifyToken(fx.other.getSender(), value, {
        queryId: 9n,
        tokenAddress: token,
      })

    const expectWalletQuery = (result: Awaited<ReturnType<typeof verifyToken>>, token = fx.token) =>
      expect(result.transactions).toHaveTransaction({
        from: entryAddress(fx, token),
        to: token,
        op: tare.RequestWalletAddress.PREFIX,
        body: (body) =>
          !!body &&
          body.beginParse().preloadUint(32) === tare.RequestWalletAddress.PREFIX &&
          tare.RequestWalletAddress.fromSlice(body.beginParse()).ownerAddress.equals(
            entryAddress(fx, token),
          ),
      })

    it('queries the token and enables it once answered', async () => {
      const result = await registerToken(fx, { answerWalletQuery: false })
      expectWalletQuery(result)
      expect(await entryFor(fx).getEnabled()).toBe(false)

      await answerWalletQuery(fx)
      expect(await entryFor(fx).getEnabled()).toBe(true)
    })

    it('is only enabled once both the token and the registered pool answered', async () => {
      await registerToken(fx, { answerWalletQuery: false, answerPoolProbe: false })
      await answerWalletQuery(fx)
      expect(await entryFor(fx).getEnabled()).toBe(false)

      await answerPoolProbe(fx)
      expect(await entryFor(fx).getEnabled()).toBe(true)
    })

    it('reports a disabled token without a pool', async () => {
      await registerToken(fx, { answerWalletQuery: false })
      const result = await fx.registry.sendTokenAdminRegistryGetTokenInfo(
        fx.other.getSender(),
        OPERATION_VALUE,
        { queryId: 1n, token: fx.token },
      )
      const info = returnedTokenInfo(fx, result, fx.other.address)
      expect(info.poolInfo).toBeNull()
      expect(await entryFor(fx).getTokenInfo()).toEqual(tokenInfo(fx))
    })

    it('ignores a wallet response not sent by the token', async () => {
      await registerToken(fx, { answerWalletQuery: false })
      await answerWalletQuery(fx, { from: fx.other.address })
      expect(await entryFor(fx).getEnabled()).toBe(false)
    })

    it('keeps the token disabled when the token reports no wallet', async () => {
      await registerToken(fx, { answerWalletQuery: false })
      await answerWalletQuery(fx, { wallet: null })
      expect(await entryFor(fx).getEnabled()).toBe(false)
    })

    it('keeps the token disabled when the query bounces', async () => {
      const token = await generateRandomTonAddress()
      const result = await registerToken(fx, { token, answerWalletQuery: false })
      expect(result.transactions).toHaveTransaction({
        from: entryAddress(fx, token),
        to: token,
        op: tare.RequestWalletAddress.PREFIX,
        success: false,
      })
      expect(await entryFor(fx, token).getEnabled()).toBe(false)
    })

    it('re-sends the query on VerifyToken and enables the token once answered', async () => {
      await registerToken(fx, { answerWalletQuery: false })
      const result = await verifyToken()
      expect(result.transactions).toHaveTransaction({
        from: fx.registry.address,
        to: entryAddress(fx),
        success: true,
      })
      expectWalletQuery(result)

      await answerWalletQuery(fx)
      expect(await entryFor(fx).getEnabled()).toBe(true)
    })

    it('does not query an enabled token on VerifyToken', async () => {
      await registerToken(fx)
      const result = await verifyToken()
      expect(result.transactions).toHaveTransaction({
        from: fx.registry.address,
        to: entryAddress(fx),
        success: true,
      })
      expect(result.transactions).not.toHaveTransaction({
        from: entryAddress(fx),
        to: fx.token,
      })
    })

    it('rejects VerifyToken without enough value for the query', async () => {
      await registerToken(fx, { answerWalletQuery: false })
      const result = await verifyToken(fx.token, Costs.verifyToken - 1n)
      expect(result.transactions).toHaveTransaction({
        from: fx.other.address,
        to: fx.registry.address,
        success: false,
        exitCode: RegistryErrors['TokenAdminRegistry_Error.InsufficientValue'],
      })
      expect(result.transactions).not.toHaveTransaction({ to: entryAddress(fx) })
    })
  })

  afterAll(async () => {
    if (process.env['COVERAGE'] === 'true') {
      await coverage.generateCoverageArtifacts(
        blockchain,
        'token_admin_registry_register_token',
        await coverageConfig(),
      )
    }
  })
})
