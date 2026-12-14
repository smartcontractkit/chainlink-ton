import '@ton/test-utils'
import { Address, beginCell, toNano } from '@ton/core'
import { Blockchain, SandboxContract, TreasuryContract } from '@ton/sandbox'

import { contractCode } from '../../../testing/helpers/common/codeLoader'
import { JettonMinter } from '../../../testing/helpers/jetton/JettonMinter'
import { JettonWallet } from '../../../testing/helpers/jetton/JettonWallet'
import * as rt from '@chainlink/ton-ccip-contracts/bindings/Router'
import { setup } from './Router.Setup'

describe('Router - accidental jetton transfers', () => {
  let blockchain: Blockchain
  let deployer: SandboxContract<TreasuryContract>
  let user: SandboxContract<TreasuryContract>
  let router: SandboxContract<rt.Router>
  let jettonMinter: SandboxContract<JettonMinter>
  let walletOf: (owner: Address) => Promise<SandboxContract<JettonWallet>>

  const MINTED = toNano('10')

  beforeEach(async () => {
    blockchain = await Blockchain.create()
    ;({ deployer, router } = await setup(blockchain))
    user = await blockchain.treasury('user')

    jettonMinter = blockchain.openContract(
      JettonMinter.createFromConfig(
        {
          admin: deployer.address,
          transferAdmin: null,
          walletCode: await contractCode.jetton('JettonWallet'),
          jettonContent: beginCell().storeStringTail('test').endCell(),
          totalSupply: 0n,
        },
        await contractCode.jetton('JettonMinter'),
      ),
    )
    await jettonMinter.sendDeploy(deployer.getSender(), toNano('1'))
    await jettonMinter.sendMint(deployer.getSender(), {
      value: toNano('1'),
      message: {
        queryId: 0n,
        destination: user.address,
        tonAmount: toNano('0.05'),
        jettonAmount: MINTED,
        from: deployer.address,
        responseDestination: deployer.address,
        forwardTonAmount: 0n,
      },
    })

    walletOf = async (owner: Address) =>
      blockchain.openContract(
        JettonWallet.createFromAddress(await jettonMinter.getWalletAddress(owner)),
      )
  })

  it('returns jettons accidentally sent to the Router to the transfer initiator', async () => {
    const userWallet = await walletOf(user.address)
    const routerWallet = await walletOf(router.address)
    const amount = toNano('3')

    const result = await userWallet.sendTransfer(user.getSender(), {
      value: toNano('0.5'),
      message: {
        queryId: 1,
        jettonAmount: amount,
        destination: router.address,
        responseDestination: user.address,
        customPayload: null,
        forwardTonAmount: toNano('0.1'),
        forwardPayload: null,
      },
    })

    expect(result.transactions).toHaveTransaction({
      from: routerWallet.address,
      to: router.address,
      success: true,
    })
    expect(result.transactions).toHaveTransaction({
      from: router.address,
      to: routerWallet.address,
      success: true,
    })
    expect(await routerWallet.getJettonBalance()).toEqual(0n)
    expect(await userWallet.getJettonBalance()).toEqual(MINTED)
  })

  describe('jetton rescue', () => {
    const amount = toNano('3')

    // Without a forward amount the Router gets no notification, so the jettons stay in its wallet.
    const strandJettons = async () => {
      const userWallet = await walletOf(user.address)
      await userWallet.sendTransfer(user.getSender(), {
        value: toNano('0.5'),
        message: {
          queryId: 1,
          jettonAmount: amount,
          destination: router.address,
          responseDestination: user.address,
          customPayload: null,
          forwardTonAmount: 0n,
          forwardPayload: null,
        },
      })
      const routerWallet = await walletOf(router.address)
      expect(await routerWallet.getJettonBalance()).toEqual(amount)
      return routerWallet
    }

    const rescue = (via: SandboxContract<TreasuryContract>, wallet: Address) =>
      router.sendJettonWithdrawableWithdraw(via.getSender(), toNano('0.5'), {
        queryId: 2n,
        transfers: [
          rt.JettonWithdrawable_WithdrawFeeTransfer.create({
            wallet,
            value: toNano('0.2'),
            msg: rt.AskToTransfer.create({
              queryId: 2n,
              jettonAmount: amount,
              transferRecipient: user.address,
              sendExcessesTo: deployer.address,
              customPayload: null,
              forwardTonAmount: 0n,
              forwardPayload: beginCell().storeBit(0).endCell().beginParse(),
            }),
          }),
        ],
      })

    it('lets the owner send jettons stranded in a Router wallet to any recipient', async () => {
      const routerWallet = await strandJettons()
      const routerBalance = (await blockchain.getContract(router.address)).balance

      const result = await rescue(deployer, routerWallet.address)

      expect(result.transactions).toHaveTransaction({
        from: router.address,
        to: routerWallet.address,
        success: true,
      })
      expect(await routerWallet.getJettonBalance()).toEqual(0n)
      expect(await (await walletOf(user.address)).getJettonBalance()).toEqual(MINTED)
      expect((await blockchain.getContract(router.address)).balance).toBeGreaterThanOrEqual(
        routerBalance,
      )
    })

    it('rejects a rescue from anyone but the owner', async () => {
      const routerWallet = await strandJettons()

      const result = await rescue(user, routerWallet.address)

      expect(result.transactions).toHaveTransaction({
        from: user.address,
        to: router.address,
        success: false,
      })
      expect(await routerWallet.getJettonBalance()).toEqual(amount)
    })
  })
})
