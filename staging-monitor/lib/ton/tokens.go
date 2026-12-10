package ton

import (
	"context"
	"encoding/hex"
	"errors"
	"fmt"
	"math/big"
	"strconv"
	"time"

	"github.com/xssnick/tonutils-go/address"
	"github.com/xssnick/tonutils-go/tlb"
	"github.com/xssnick/tonutils-go/ton/jetton"
	"github.com/xssnick/tonutils-go/ton/nft"
	"github.com/xssnick/tonutils-go/ton/wallet"
	"github.com/xssnick/tonutils-go/tvm/cell"

	commonconfig "github.com/smartcontractkit/chainlink-common/pkg/config"
	"github.com/smartcontractkit/chainlink-common/pkg/logger"
	"github.com/smartcontractkit/chainlink-common/pkg/types/ccip/consts"

	tonhash "github.com/smartcontractkit/chainlink-ton/cciplib/ton/hash"
	"github.com/smartcontractkit/chainlink-ton/cciplib/ton/tvm"
	"github.com/smartcontractkit/chainlink-ton/pkg/bindings/jetton/minter"
	jettonwallet "github.com/smartcontractkit/chainlink-ton/pkg/bindings/jetton/wallet"
	"github.com/smartcontractkit/chainlink-ton/pkg/ccip/bindings/deposit"
	"github.com/smartcontractkit/chainlink-ton/pkg/ccip/bindings/offramp"
	"github.com/smartcontractkit/chainlink-ton/pkg/ccip/bindings/router"
	tonlogpoller "github.com/smartcontractkit/chainlink-ton/pkg/logpoller"
	tonlpquery "github.com/smartcontractkit/chainlink-ton/pkg/logpoller/query"
	"github.com/smartcontractkit/chainlink-ton/pkg/ton/tracetracking"

	"github.com/smartcontractkit/chainlink-ton/staging-monitor/lib"
)

// TEP-64 default when the jetton metadata has no decimals attribute.
const defaultJettonDecimals uint8 = 9

// fundSenderAccount tops up the wallet's Router sender account for token to at least amount,
// deploying it first if needed. The Router withdraws CCIPSend token amounts from this account.
func (c *Client) fundSenderAccount(ctx context.Context, lggr logger.Logger, routerAddr, tokenAddr *address.Address, amount *big.Int) error {
	if c.wallet == nil {
		return errors.New("wallet not initialized")
	}
	walletAddr := c.wallet.WalletAddress()

	senderAccount, err := tvm.CallGetterLatest(ctx, c.client, routerAddr, router.GetSenderAccountAddress,
		router.AccountAddressArgs{User: walletAddr, Token: tokenAddr})
	if err != nil {
		return fmt.Errorf("failed to derive sender account address: %w", err)
	}

	active, err := c.isActive(ctx, senderAccount)
	if err != nil {
		return err
	}
	if !active {
		lggr.Infow("Deploying sender account", "account", senderAccount.String())
		if err = c.deploySenderAccount(ctx, routerAddr, tokenAddr, senderAccount); err != nil {
			return fmt.Errorf("failed to deploy sender account: %w", err)
		}
	}

	if err = c.sweepReceiverAccount(ctx, lggr, routerAddr, tokenAddr, senderAccount); err != nil {
		lggr.Warnw("Failed to sweep receiver account, funding from wallet", "error", err)
	}

	held, err := c.jettonBalance(ctx, tokenAddr, senderAccount)
	if err != nil {
		return err
	}
	if held.Cmp(amount) >= 0 {
		return nil
	}
	shortfall := new(big.Int).Sub(amount, held)

	walletBalance, err := c.jettonBalance(ctx, tokenAddr, walletAddr)
	if err != nil {
		return err
	}
	if walletBalance.Cmp(shortfall) < 0 {
		return fmt.Errorf("insufficient token balance: %s holds %s of %s, needs %s", walletAddr.String(), walletBalance, tokenAddr.String(), shortfall)
	}

	lggr.Infow("Depositing tokens into sender account", "account", senderAccount.String(), "amount", shortfall)
	ownedWallet, err := tvm.CallGetterLatest(ctx, c.client, tokenAddr, minter.GetWalletAddress, walletAddr)
	if err != nil {
		return fmt.Errorf("failed to derive owned jetton wallet address: %w", err)
	}
	queryID, err := tvm.RandomQueryID()
	if err != nil {
		return fmt.Errorf("failed to generate query id: %w", err)
	}
	body, err := tlb.ToCell(jettonwallet.AskToTransfer{
		QueryID:           queryID,
		JettonAmount:      tlb.MustFromNano(shortfall, 9),
		TransferRecipient: senderAccount,
		SendExcessesTo:    walletAddr,
		ForwardTonAmount:  tlb.ZeroCoins,
	})
	if err != nil {
		return fmt.Errorf("failed to build jetton transfer: %w", err)
	}
	if err = c.sendAndWaitForTrace(ctx, ownedWallet, tlb.MustFromTON("0.2"), body); err != nil {
		return fmt.Errorf("jetton transfer to sender account failed: %w", err)
	}

	held, err = c.jettonBalance(ctx, tokenAddr, senderAccount)
	if err != nil {
		return err
	}
	if held.Cmp(amount) < 0 {
		return fmt.Errorf("sender account holds %s after deposit, needs %s", held, amount)
	}
	return nil
}

// sweepReceiverAccount moves what CCIP delivered to the wallet's Router receiver account into its
// sender account, so tokens received from EVM fund the next send instead of accumulating. The
// receiver account only accepts the withdraw from its beneficiary, i.e. when this wallet is the
// configured TON token receiver.
func (c *Client) sweepReceiverAccount(ctx context.Context, lggr logger.Logger, routerAddr, tokenAddr, senderAccount *address.Address) error {
	walletAddr := c.wallet.WalletAddress()
	receiverAccount, err := c.receiverAccount(ctx, routerAddr, tokenAddr, walletAddr)
	if err != nil {
		return err
	}
	balance, err := c.jettonBalance(ctx, tokenAddr, receiverAccount)
	if err != nil {
		return err
	}
	if balance.Sign() == 0 {
		return nil
	}

	queryID, err := tvm.RandomQueryID()
	if err != nil {
		return fmt.Errorf("failed to generate query id: %w", err)
	}
	body, err := tlb.ToCell(deposit.Withdraw{
		QueryID: queryID,
		Ask: jettonwallet.AskToTransfer{
			QueryID:           queryID,
			JettonAmount:      tlb.MustFromNano(balance, 9),
			TransferRecipient: senderAccount,
			SendExcessesTo:    walletAddr,
			ForwardTonAmount:  tlb.ZeroCoins,
		},
	})
	if err != nil {
		return fmt.Errorf("failed to build withdraw: %w", err)
	}
	lggr.Infow("Sweeping receiver account into sender account", "from", receiverAccount.String(), "to", senderAccount.String(), "amount", balance)
	if err = c.sendAndWaitForTrace(ctx, receiverAccount, tlb.MustFromTON("0.1"), body); err != nil {
		return fmt.Errorf("withdraw from receiver account failed: %w", err)
	}
	return nil
}

func (c *Client) deploySenderAccount(ctx context.Context, routerAddr, tokenAddr, expected *address.Address) error {
	queryID, err := tvm.RandomQueryID()
	if err != nil {
		return fmt.Errorf("failed to generate query id: %w", err)
	}
	body, err := tlb.ToCell(router.GetSenderAccount{QueryID: queryID, Token: tokenAddr})
	if err != nil {
		return fmt.Errorf("failed to build GetSenderAccount message: %w", err)
	}
	ttConn := tracetracking.NewSignedAPIClient(c.client, *c.wallet)
	msg, err := ttConn.SendAndWaitForTrace(ctx, *routerAddr, c.internalMessage(routerAddr, tlb.MustFromTON("0.5"), body))
	if err != nil {
		return fmt.Errorf("failed to send GetSenderAccount: %w", err)
	}
	if !msg.TraceSucceeded() {
		return errors.New("GetSenderAccount trace failed")
	}

	reply := msg.FindMessageTo(c.wallet.WalletAddress())
	if reply == nil || reply.InternalMsg == nil {
		return errors.New("router did not reply to GetSenderAccount")
	}
	var use router.UseSenderAccount
	if err := tlb.LoadFromCell(&use, reply.InternalMsg.Body.MustBeginParse()); err != nil {
		var failed router.SenderAccountFailed
		if failErr := tlb.LoadFromCell(&failed, reply.InternalMsg.Body.MustBeginParse()); failErr == nil {
			return fmt.Errorf("router rejected GetSenderAccount with error %d", failed.Error)
		}
		return fmt.Errorf("failed to parse GetSenderAccount reply: %w", err)
	}
	if !use.Account.Equals(expected) {
		return fmt.Errorf("router returned sender account %s, expected %s", use.Account.String(), expected.String())
	}
	return nil
}

func (c *Client) sendAndWaitForTrace(ctx context.Context, dst *address.Address, amount tlb.Coins, body *cell.Cell) error {
	ttConn := tracetracking.NewSignedAPIClient(c.client, *c.wallet)
	msg, err := ttConn.SendAndWaitForTrace(ctx, *dst, c.internalMessage(dst, amount, body))
	if err != nil {
		return err
	}
	if !msg.TraceSucceeded() {
		return errors.New("trace failed")
	}
	return nil
}

func (c *Client) internalMessage(dst *address.Address, amount tlb.Coins, body *cell.Cell) *wallet.Message {
	return &wallet.Message{
		Mode: wallet.PayGasSeparately | wallet.IgnoreErrors,
		InternalMessage: &tlb.InternalMessage{
			IHRDisabled: true,
			Bounce:      true,
			DstAddr:     dst,
			Amount:      amount,
			Body:        body,
		},
	}
}

func (c *Client) isActive(ctx context.Context, addr *address.Address) (bool, error) {
	mc, err := c.client.CurrentMasterchainInfo(ctx)
	if err != nil {
		return false, fmt.Errorf("failed to get masterchain info: %w", err)
	}
	acc, err := c.client.WaitForBlock(mc.SeqNo).GetAccount(ctx, mc, addr)
	if err != nil {
		return false, fmt.Errorf("failed to get account %s: %w", addr.String(), err)
	}
	return acc.IsActive, nil
}

// jettonBalance returns owner's balance of the jetton minted by tokenAddr, zero if owner's jetton
// wallet is not deployed yet.
func (c *Client) jettonBalance(ctx context.Context, tokenAddr, owner *address.Address) (*big.Int, error) {
	walletAddr, err := tvm.CallGetterLatest(ctx, c.client, tokenAddr, minter.GetWalletAddress, owner)
	if err != nil {
		return nil, fmt.Errorf("failed to derive jetton wallet of %s: %w", owner.String(), err)
	}
	active, err := c.isActive(ctx, walletAddr)
	if err != nil {
		return nil, err
	}
	if !active {
		return big.NewInt(0), nil
	}
	balance, err := tvm.CallGetterLatest(ctx, c.client, walletAddr, jettonwallet.GetWalletData)
	if err != nil {
		return nil, fmt.Errorf("failed to read jetton wallet %s: %w", walletAddr.String(), err)
	}
	return balance, nil
}

func (c *Client) TokenDecimals(ctx context.Context, token string) (uint8, error) {
	tokenAddr, err := address.ParseAddr(token)
	if err != nil {
		return 0, fmt.Errorf("failed to parse token address: %w", err)
	}
	data, err := jetton.NewJettonMasterClient(c.client, tokenAddr).GetJettonData(ctx)
	if err != nil {
		return 0, fmt.Errorf("failed to get jetton data: %w", err)
	}
	onchain, ok := data.Content.(*nft.ContentOnchain)
	if !ok {
		return defaultJettonDecimals, nil
	}
	raw := onchain.GetAttribute("decimals")
	if raw == "" {
		return defaultJettonDecimals, nil
	}
	decimals, err := strconv.ParseUint(raw, 10, 8)
	if err != nil {
		return 0, fmt.Errorf("invalid jetton decimals %q: %w", raw, err)
	}
	return uint8(decimals), nil
}

func (c *Client) GetTokenBalance(ctx context.Context, token string, owner string) (*big.Int, error) {
	tokenAddr, err := address.ParseAddr(token)
	if err != nil {
		return nil, fmt.Errorf("failed to parse token address: %w", err)
	}
	ownerAddr, err := address.ParseAddr(owner)
	if err != nil {
		return nil, fmt.Errorf("failed to parse owner address: %w", err)
	}
	return c.jettonBalance(ctx, tokenAddr, ownerAddr)
}

func (c *Client) receiverAccount(ctx context.Context, routerAddr, tokenAddr, receiver *address.Address) (*address.Address, error) {
	account, err := tvm.CallGetterLatest(ctx, c.client, routerAddr, router.GetReceiverAccountAddress,
		router.AccountAddressArgs{User: receiver, Token: tokenAddr})
	if err != nil {
		return nil, fmt.Errorf("failed to derive receiver account: %w", err)
	}
	return account, nil
}

// WaitForTokenReceived waits for this message's ExecutionStateChanged on the OffRamp, then requires
// an incoming transfer of amount to the receiver account's jetton wallet since the send. Tokens land
// in the Router's receiver account for (receiver, token), not in the receiver's wallet. Incoming
// transfers are matched rather than the balance, because a concurrent ton2evm-token run may sweep
// the account.
func (c *Client) WaitForTokenReceived(ctx context.Context, lggr logger.Logger, r lib.TokenReceipt) error {
	if err := c.WaitForExecutionSuccess(ctx, lggr, r.Router, r.SourceChainSelector, r.MessageID, r.StartBlock); err != nil {
		return err
	}

	routerAddr, err := address.ParseAddr(r.Router)
	if err != nil {
		return fmt.Errorf("failed to parse router address: %w", err)
	}
	tokenAddr, err := address.ParseAddr(r.Token)
	if err != nil {
		return fmt.Errorf("failed to parse token address: %w", err)
	}
	receiverAddr, err := address.ParseAddr(r.Receiver)
	if err != nil {
		return fmt.Errorf("failed to parse receiver address: %w", err)
	}
	account, err := c.receiverAccount(ctx, routerAddr, tokenAddr, receiverAddr)
	if err != nil {
		return err
	}
	jettonWalletAddr, err := tvm.CallGetterLatest(ctx, c.client, tokenAddr, minter.GetWalletAddress, account)
	if err != nil {
		return fmt.Errorf("failed to derive receiver account jetton wallet: %w", err)
	}

	since := r.SentAt.Add(-lib.TONClockSkew)
	ticker := time.NewTicker(lib.PollInterval)
	defer ticker.Stop()
	for {
		found, err := c.findIncomingJettonTransfer(ctx, jettonWalletAddr, r.Amount, since)
		switch {
		case err != nil:
			lggr.Warnw("Failed to scan receiver account jetton wallet", "error", err)
		case found != nil:
			lggr.Infow("Tokens delivered to receiver account", "account", account.String(), "txHash", hex.EncodeToString(found.Hash), "lt", found.LT)
			return nil
		default:
			lggr.Infow("Message executed, waiting for incoming jetton transfer", "jettonWallet", jettonWalletAddr.String())
		}
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-ticker.C:
		}
	}
}

// findIncomingJettonTransfer returns the newest transaction of jettonWallet at or after since that
// received an internal_transfer of exactly amount, or nil if there is none.
func (c *Client) findIncomingJettonTransfer(ctx context.Context, jettonWallet *address.Address, amount *big.Int, since time.Time) (*tlb.Transaction, error) {
	mc, err := c.client.CurrentMasterchainInfo(ctx)
	if err != nil {
		return nil, fmt.Errorf("failed to get masterchain info: %w", err)
	}
	acc, err := c.client.WaitForBlock(mc.SeqNo).GetAccount(ctx, mc, jettonWallet)
	if err != nil {
		return nil, fmt.Errorf("failed to get account %s: %w", jettonWallet.String(), err)
	}
	if !acc.IsActive {
		return nil, nil
	}

	lt, hash := acc.LastTxLT, acc.LastTxHash
	for lt != 0 {
		txs, err := c.client.ListTransactions(ctx, jettonWallet, lib.TONTxBatchSize, lt, hash)
		if err != nil {
			return nil, fmt.Errorf("failed to list transactions: %w", err)
		}
		if len(txs) == 0 {
			return nil, nil
		}
		// ListTransactions returns oldest first.
		for i := len(txs) - 1; i >= 0; i-- {
			tx := txs[i]
			if int64(tx.Now) < since.Unix() {
				return nil, nil
			}
			in := tx.IO.In
			if in == nil || in.MsgType != tlb.MsgTypeInternal {
				continue
			}
			body := in.AsInternal().Body
			if body == nil {
				continue
			}
			slice, err := body.BeginParse()
			if err != nil {
				continue
			}
			var transfer jettonwallet.InternalTransferStep
			if err := tlb.LoadFromCell(&transfer, slice); err != nil {
				continue
			}
			if transfer.JettonAmount.Nano().Cmp(amount) == 0 {
				return tx, nil
			}
		}
		lt, hash = txs[0].PrevTxLT, txs[0].PrevTxHash
	}
	return nil, nil
}

func (c *Client) WaitForExecutionSuccess(ctx context.Context, lggr logger.Logger, routerStr string, sourceChainSel uint64, messageID string, _ uint64) error {
	routerAddr, err := address.ParseAddr(routerStr)
	if err != nil {
		return fmt.Errorf("failed to parse router address: %w", err)
	}
	offRampAddr, err := tvm.CallGetterLatest(ctx, c.client, routerAddr, router.GetOffRamp, sourceChainSel)
	if err != nil {
		return fmt.Errorf("failed to get offRamp for source %d: %w", sourceChainSel, err)
	}
	return c.waitForExecutionSuccess(ctx, lggr, offRampAddr, sourceChainSel, messageID)
}

// waitForExecutionSuccess returns once the OffRamp reports messageID executed, or errors on Failure.
func (c *Client) waitForExecutionSuccess(ctx context.Context, lggr logger.Logger, offRampAddr *address.Address, sourceChainSel uint64, messageID string) error {
	cfg := tonlogpoller.DefaultConfigSet
	cfg.LogPollerStartingLookback = commonconfig.MustNewDuration(lib.TONOffRampLookback)
	lp, err := c.startEventPoller(ctx, lggr, offRampAddr, consts.EventNameExecutionStateChanged, cfg)
	if err != nil {
		return err
	}
	defer lp.Close()

	lggr.Infow("Waiting for ExecutionStateChanged", "offRamp", offRampAddr.String(), "messageID", messageID)

	eventSig := tonhash.CRC32(consts.EventNameExecutionStateChanged)
	ticker := time.NewTicker(lib.TONPollInterval)
	defer ticker.Stop()
	progressTicker := time.NewTicker(lib.ProgressLogInterval)
	defer progressTicker.Stop()

	for {
		select {
		case <-ctx.Done():
			return ctx.Err()

		case <-progressTicker.C:
			lggr.Infow("Still waiting for ExecutionStateChanged", "messageID", messageID)

		case <-ticker.C:
			logs, _, _, err := lp.NewQuery().
				WithSource(offRampAddr).
				WithEventSig(eventSig).
				Execute(ctx)
			if err != nil {
				lggr.Warnw("Failed to query logs", "error", err)
				continue
			}
			events, err := tonlpquery.DecodedLogs[offramp.ExecutionStateChanged](logs)
			if err != nil {
				lggr.Warnw("Failed to decode logs", "error", err)
				continue
			}
			for _, ev := range events {
				if ev.TypedData.SourceChainSelector != sourceChainSel || hex.EncodeToString(ev.TypedData.MessageID) != messageID {
					continue
				}
				switch ev.TypedData.State {
				case lib.ExecutionStateSuccess:
					lggr.Infow("Message executed", "seqNum", ev.TypedData.SequenceNumber, "txLT", ev.TxLT, "block", ev.Block.SeqNo)
					return nil
				case lib.ExecutionStateFailure:
					return fmt.Errorf("message %s execution failed (seqNum %d, txLT %d)", messageID, ev.TypedData.SequenceNumber, ev.TxLT)
				}
			}
		}
	}
}
