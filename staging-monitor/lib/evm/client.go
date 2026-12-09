package evm

import (
	"context"
	"encoding/hex"
	"errors"
	"fmt"
	"math/big"
	"strings"
	"time"

	"github.com/ethereum/go-ethereum"
	"github.com/ethereum/go-ethereum/accounts/abi"
	"github.com/ethereum/go-ethereum/accounts/abi/bind"
	"github.com/ethereum/go-ethereum/common"
	"github.com/ethereum/go-ethereum/core/types"
	"github.com/ethereum/go-ethereum/crypto"
	"github.com/ethereum/go-ethereum/ethclient"
	chainsel "github.com/smartcontractkit/chain-selectors"

	"github.com/smartcontractkit/chainlink-ccip/chains/evm/gobindings/generated/v1_2_0/router"
	"github.com/smartcontractkit/chainlink-ccip/chains/evm/gobindings/generated/v1_6_0/message_hasher"
	"github.com/smartcontractkit/chainlink-ccip/chains/evm/gobindings/generated/v1_6_0/offramp"
	"github.com/smartcontractkit/chainlink-common/pkg/logger"

	"github.com/smartcontractkit/chainlink-ton/cciplib/ccip/codec"

	"github.com/smartcontractkit/chainlink-ton/staging-monitor/lib"
)

func init() {
	lib.RegisterClientFactory(chainsel.FamilyEVM, NewClient)
}

// Client implements lib.Client for EVM chains
type Client struct {
	chainSel uint64
	lggr     logger.Logger
	client   *ethclient.Client
	wallet   *bind.TransactOpts
}

// NewClient creates a new EVM client
func NewClient(ctx context.Context, lggr logger.Logger, chainSel uint64, endpoint string, walletKey string) (lib.Client, error) {
	client, err := ethclient.Dial(endpoint)
	if err != nil {
		return nil, fmt.Errorf("failed to dial EVM RPC: %w", err)
	}

	c := &Client{
		chainSel: chainSel,
		lggr:     lggr,
		client:   client,
	}

	if walletKey != "" {
		pk, err := crypto.HexToECDSA(strings.TrimPrefix(walletKey, "0x"))
		if err != nil {
			return nil, fmt.Errorf("failed to parse private key: %w", err)
		}

		chainID, err := client.ChainID(ctx)
		if err != nil {
			return nil, fmt.Errorf("failed to get chain ID: %w", err)
		}

		auth, err := bind.NewKeyedTransactorWithChainID(pk, chainID)
		if err != nil {
			return nil, fmt.Errorf("failed to create transactor: %w", err)
		}

		c.wallet = auth

		balance, _ := client.BalanceAt(ctx, auth.From, nil)
		lggr.Infow("EVM wallet initialized",
			"address", lib.RedactAddress(auth.From.Hex()),
			"balance", formatETH(balance))
	}

	return c, nil
}

func (c *Client) ChainSelector() uint64 {
	return c.chainSel
}

func (c *Client) SendMessage(ctx context.Context, lggr logger.Logger, msg lib.MessageToSend) (*lib.SendResult, error) {
	routerAddr := common.HexToAddress(msg.Router)

	// Parse receiver address using TON address codec
	addrCodec := codec.NewAddressCodec()
	receiverBytes, err := addrCodec.AddressStringToBytes(msg.Receiver)
	if err != nil {
		return nil, fmt.Errorf("failed to parse receiver address: %w", err)
	}

	// Parse router ABI
	parsedABI, err := abi.JSON(strings.NewReader(RouterABI))
	if err != nil {
		return nil, fmt.Errorf("failed to parse router ABI: %w", err)
	}

	gasLimit := big.NewInt(lib.EVMDefaultGasLimit)
	if len(msg.Data) == 0 && len(msg.TokenAmounts) > 0 {
		gasLimit = big.NewInt(0)
	}
	extraArgsBytes, err := buildEVMExtraArgsV2(message_hasher.ClientGenericExtraArgsV2{
		GasLimit:                 gasLimit,
		AllowOutOfOrderExecution: true,
	})
	if err != nil {
		return nil, fmt.Errorf("failed to build extra args: %w", err)
	}

	tokenAmounts := make([]router.ClientEVMTokenAmount, 0, len(msg.TokenAmounts))
	for _, ta := range msg.TokenAmounts {
		token := common.HexToAddress(ta.Token)
		if err = c.ensureAllowance(ctx, lggr, token, routerAddr, ta.Amount); err != nil {
			return nil, err
		}
		tokenAmounts = append(tokenAmounts, router.ClientEVMTokenAmount{Token: token, Amount: ta.Amount})
	}

	// Construct EVM2AnyMessage
	message := router.ClientEVM2AnyMessage{
		Receiver:     receiverBytes,
		Data:         msg.Data,
		TokenAmounts: tokenAmounts,
		FeeToken:     common.Address{},
		ExtraArgs:    extraArgsBytes,
	}

	// Get fee
	fee, err := c.getFee(ctx, parsedABI, msg, message, routerAddr)
	if err != nil {
		return nil, err
	}
	lggr.Infow("CCIP message fee", "fee", formatETH(fee))

	// Create bound contract instance
	boundContract := bind.NewBoundContract(routerAddr, parsedABI, c.client, c.client, c.client)

	// Set transaction options
	c.wallet.Value = fee
	c.wallet.Context = ctx
	c.wallet.GasLimit = lib.EVMTransactionGasLimit

	// Call ccipSend
	tx, err := boundContract.Transact(c.wallet, "ccipSend", msg.DestChainSel, message)
	if err != nil {
		c.wallet.Value = nil
		return nil, fmt.Errorf("failed to send CCIP message: %w", err)
	}

	// Reset value to nil
	c.wallet.Value = nil

	lggr.Infow("Transaction sent", "txHash", tx.Hash().Hex())

	// Wait for receipt
	receipt, err := bind.WaitMined(ctx, c.client, tx)
	if err != nil {
		return nil, fmt.Errorf("failed to wait for transaction: %w", err)
	}

	if receipt.Status != types.ReceiptStatusSuccessful {
		return nil, fmt.Errorf("transaction failed with status %d", receipt.Status)
	}

	lggr.Infow("Transaction confirmed", "blockNumber", receipt.BlockNumber.Uint64())

	// Extract sequence number and messageID from CCIPMessageSent event
	seqNum, messageID, err := extractFromCCIPMessageSent(receipt)
	if err != nil {
		return nil, fmt.Errorf("failed to extract from CCIPMessageSent event: %w", err)
	}

	return &lib.SendResult{
		SeqNum:    seqNum,
		MessageID: messageID,
		TxHash:    tx.Hash().Hex()[2:], // Remove 0x prefix
		BlockNum:  receipt.BlockNumber.Uint64(),
	}, nil
}

func (c *Client) getFee(ctx context.Context, parsedABI abi.ABI, msg lib.MessageToSend, message router.ClientEVM2AnyMessage, routerAddr common.Address) (*big.Int, error) {
	callData, err := parsedABI.Pack("getFee", msg.DestChainSel, message)
	if err != nil {
		return nil, fmt.Errorf("failed to pack getFee call: %w", err)
	}

	result, err := c.client.CallContract(ctx, ethereum.CallMsg{
		To:   &routerAddr,
		Data: callData,
	}, nil)
	if err != nil {
		return nil, fmt.Errorf("failed to call getFee: %w", err)
	}

	fee := new(big.Int).SetBytes(result)
	return fee, nil
}

func (c *Client) GetCurrentBlock(ctx context.Context) (uint64, error) {
	return c.client.BlockNumber(ctx)
}

func (c *Client) WaitForMessageReceived(ctx context.Context, lggr logger.Logger, receiver string, messageID string, expectedData string, startBlock uint64) error {
	receiverAddr := common.HexToAddress(receiver)

	lggr.Infow("Waiting for MessageReceived event",
		"receiver", lib.RedactAddress(receiverAddr.Hex()),
		"messageID", messageID)

	parsedABI, err := abi.JSON(strings.NewReader(MessageReceivedEventABI))
	if err != nil {
		return fmt.Errorf("failed to parse MessageReceived ABI: %w", err)
	}

	ev, ok := parsedABI.Events["MessageReceived"]
	if !ok {
		return errors.New("MessageReceived event not in ABI")
	}
	topic := ev.ID

	ticker := time.NewTicker(lib.PollInterval)
	defer ticker.Stop()

	lastProgressLog := time.Now()

	for {
		select {
		case <-ctx.Done():
			return ctx.Err()

		case <-ticker.C:
			head, err := c.client.BlockNumber(ctx)
			if err != nil {
				lggr.Warnw("BlockNumber error", "error", err)
				continue
			}

			if startBlock > head {
				continue
			}

			toBlock := min(startBlock+lib.EVMLogQuerySpan-1, head)

			q := ethereum.FilterQuery{
				FromBlock: new(big.Int).SetUint64(startBlock),
				ToBlock:   new(big.Int).SetUint64(toBlock),
				Addresses: []common.Address{receiverAddr},
				Topics:    [][]common.Hash{{topic}},
			}

			logs, err := c.client.FilterLogs(ctx, q)
			if err != nil {
				lggr.Warnw("FilterLogs error", "error", err)
				continue
			}

			// Progress log every 15 seconds
			if time.Since(lastProgressLog) > lib.ProgressLogInterval {
				lggr.Infow("Still waiting for MessageReceived", "currentBlock", head, "searchingFrom", startBlock)
				lastProgressLog = time.Now()
			}

			nextStart := toBlock + 1

			for _, lg := range logs {
				if lg.BlockNumber+1 > nextStart {
					nextStart = lg.BlockNumber + 1
				}

				var decoded MessageReceivedEvent
				if err := parsedABI.UnpackIntoInterface(&decoded, "MessageReceived", lg.Data); err != nil {
					lggr.Warnw("failed to decode MessageReceived event", "error", err, "txHash", lg.TxHash.Hex(), "blockNumber", lg.BlockNumber)
					continue
				}

				gotData := string(decoded.Data)
				gotMessageID := hex.EncodeToString(decoded.MessageID[:])

				// Match on messageID if provided, otherwise match on data
				if messageID != "" && gotMessageID != messageID {
					continue
				}

				if gotData != expectedData {
					continue
				}

				lggr.Infow("MessageReceived event found", "messageID", gotMessageID, "block", lg.BlockNumber)
				return nil
			}

			startBlock = nextStart
		}
	}
}

func (c *Client) GetBalance(ctx context.Context, address string) (string, error) {
	addr := common.HexToAddress(address)
	balance, err := c.client.BalanceAt(ctx, addr, nil)
	if err != nil {
		return "", fmt.Errorf("failed to get balance: %w", err)
	}
	return formatETH(balance), nil
}

func (c *Client) ensureAllowance(ctx context.Context, lggr logger.Logger, token, spender common.Address, amount *big.Int) error {
	erc20, _, err := c.erc20(token.Hex())
	if err != nil {
		return err
	}

	balance, err := c.callUint(ctx, erc20, "balanceOf", c.wallet.From)
	if err != nil {
		return err
	}
	if balance.Cmp(amount) < 0 {
		return fmt.Errorf("insufficient token balance: %s holds %s of %s, needs %s", c.wallet.From.Hex(), balance, token.Hex(), amount)
	}

	allowance, err := c.callUint(ctx, erc20, "allowance", c.wallet.From, spender)
	if err != nil {
		return err
	}
	if allowance.Cmp(amount) >= 0 {
		return nil
	}

	c.wallet.Context = ctx
	c.wallet.GasLimit = 0
	tx, err := erc20.Transact(c.wallet, "approve", spender, amount)
	if err != nil {
		return fmt.Errorf("failed to approve router: %w", err)
	}
	lggr.Infow("Approve sent", "token", token.Hex(), "amount", amount, "txHash", tx.Hash().Hex())
	receipt, err := bind.WaitMined(ctx, c.client, tx)
	if err != nil {
		return fmt.Errorf("failed to wait for approve: %w", err)
	}
	if receipt.Status != types.ReceiptStatusSuccessful {
		return fmt.Errorf("approve failed with status %d", receipt.Status)
	}
	return nil
}

func (c *Client) callUint(ctx context.Context, contract *bind.BoundContract, method string, args ...any) (*big.Int, error) {
	var out []any
	if err := contract.Call(&bind.CallOpts{Context: ctx}, &out, method, args...); err != nil {
		return nil, fmt.Errorf("failed to call %s: %w", method, err)
	}
	return abi.ConvertType(out[0], new(big.Int)).(*big.Int), nil
}

func (c *Client) erc20(token string) (*bind.BoundContract, abi.ABI, error) {
	parsedABI, err := abi.JSON(strings.NewReader(ERC20ABI))
	if err != nil {
		return nil, abi.ABI{}, fmt.Errorf("failed to parse ERC20 ABI: %w", err)
	}
	addr := common.HexToAddress(token)
	return bind.NewBoundContract(addr, parsedABI, c.client, c.client, c.client), parsedABI, nil
}

func (c *Client) TokenDecimals(ctx context.Context, token string) (uint8, error) {
	erc20, _, err := c.erc20(token)
	if err != nil {
		return 0, err
	}
	var out []any
	if err := erc20.Call(&bind.CallOpts{Context: ctx}, &out, "decimals"); err != nil {
		return 0, fmt.Errorf("failed to call decimals: %w", err)
	}
	return *abi.ConvertType(out[0], new(uint8)).(*uint8), nil
}

func (c *Client) GetTokenBalance(ctx context.Context, token string, owner string) (*big.Int, error) {
	erc20, _, err := c.erc20(token)
	if err != nil {
		return nil, err
	}
	return c.callUint(ctx, erc20, "balanceOf", common.HexToAddress(owner))
}

func (c *Client) GetReceivedTokenBalance(ctx context.Context, _ string, token string, receiver string) (*big.Int, error) {
	return c.GetTokenBalance(ctx, token, receiver)
}

// WaitForTokenReceived waits for this message's ExecutionStateChanged on the OffRamp, then requires
// the execution tx to transfer exactly amount of token to the receiver.
func (c *Client) WaitForTokenReceived(ctx context.Context, lggr logger.Logger, r lib.TokenReceipt) error {
	offRampAddr, err := c.offRampFor(ctx, common.HexToAddress(r.Router), r.SourceChainSelector)
	if err != nil {
		return err
	}
	execTx, err := c.waitForExecutionSuccess(ctx, lggr, offRampAddr, r.SourceChainSelector, r.MessageID, r.StartBlock)
	if err != nil {
		return err
	}

	receipt, err := c.client.TransactionReceipt(ctx, execTx)
	if err != nil {
		return fmt.Errorf("failed to get execution receipt: %w", err)
	}
	_, parsedABI, err := c.erc20(r.Token)
	if err != nil {
		return err
	}
	tokenAddr := common.HexToAddress(r.Token)
	receiverTopic := common.BytesToHash(common.HexToAddress(r.Receiver).Bytes())
	transferTopic := parsedABI.Events["Transfer"].ID
	for _, lg := range receipt.Logs {
		if lg.Address != tokenAddr || len(lg.Topics) != 3 || lg.Topics[0] != transferTopic || lg.Topics[2] != receiverTopic {
			continue
		}
		if new(big.Int).SetBytes(lg.Data).Cmp(r.Amount) == 0 {
			lggr.Infow("Token Transfer found in execution tx", "txHash", execTx.Hex())
			return nil
		}
	}
	return fmt.Errorf("execution tx %s has no Transfer of %s %s to %s", execTx.Hex(), r.Amount, tokenAddr.Hex(), r.Receiver)
}

func (c *Client) WaitForExecutionSuccess(ctx context.Context, lggr logger.Logger, routerAddr string, sourceChainSel uint64, messageID string, startBlock uint64) error {
	offRampAddr, err := c.offRampFor(ctx, common.HexToAddress(routerAddr), sourceChainSel)
	if err != nil {
		return err
	}
	_, err = c.waitForExecutionSuccess(ctx, lggr, offRampAddr, sourceChainSel, messageID, startBlock)
	return err
}

func (c *Client) offRampFor(ctx context.Context, routerAddr common.Address, sourceChainSel uint64) (common.Address, error) {
	r, err := router.NewRouterCaller(routerAddr, c.client)
	if err != nil {
		return common.Address{}, fmt.Errorf("failed to bind router: %w", err)
	}
	offRamps, err := r.GetOffRamps(&bind.CallOpts{Context: ctx})
	if err != nil {
		return common.Address{}, fmt.Errorf("failed to get offRamps: %w", err)
	}
	for _, o := range offRamps {
		if o.SourceChainSelector == sourceChainSel {
			return o.OffRamp, nil
		}
	}
	return common.Address{}, fmt.Errorf("router %s has no offRamp for source %d", routerAddr.Hex(), sourceChainSel)
}

// waitForExecutionSuccess returns the tx that executed messageID, or an error once it reaches Failure.
func (c *Client) waitForExecutionSuccess(ctx context.Context, lggr logger.Logger, offRampAddr common.Address, sourceChainSel uint64, messageID string, startBlock uint64) (common.Hash, error) {
	id, err := hex.DecodeString(messageID)
	if err != nil || len(id) != 32 {
		return common.Hash{}, fmt.Errorf("invalid message ID %q", messageID)
	}
	filterer, err := offramp.NewOffRampFilterer(offRampAddr, c.client)
	if err != nil {
		return common.Hash{}, fmt.Errorf("failed to bind offRamp: %w", err)
	}

	lggr.Infow("Waiting for ExecutionStateChanged", "offRamp", offRampAddr.Hex(), "messageID", messageID, "startBlock", startBlock)

	ticker := time.NewTicker(lib.PollInterval)
	defer ticker.Stop()
	lastProgressLog := time.Now()

	for {
		select {
		case <-ctx.Done():
			return common.Hash{}, ctx.Err()

		case <-ticker.C:
			head, err := c.client.BlockNumber(ctx)
			if err != nil {
				lggr.Warnw("BlockNumber error", "error", err)
				continue
			}
			if startBlock > head {
				continue
			}
			toBlock := min(startBlock+lib.EVMLogQuerySpan-1, head)

			it, err := filterer.FilterExecutionStateChanged(
				&bind.FilterOpts{Start: startBlock, End: &toBlock, Context: ctx},
				[]uint64{sourceChainSel}, nil, [][32]byte{[32]byte(id)})
			if err != nil {
				lggr.Warnw("FilterLogs error", "error", err)
				continue
			}
			for it.Next() {
				ev := it.Event
				switch ev.State {
				case lib.ExecutionStateSuccess:
					lggr.Infow("Message executed", "seqNum", ev.SequenceNumber, "txHash", ev.Raw.TxHash.Hex(), "block", ev.Raw.BlockNumber)
					_ = it.Close()
					return ev.Raw.TxHash, nil
				case lib.ExecutionStateFailure:
					_ = it.Close()
					return common.Hash{}, fmt.Errorf("message %s execution failed in tx %s: returnData 0x%x", messageID, ev.Raw.TxHash.Hex(), ev.ReturnData)
				}
			}
			if err := it.Error(); err != nil {
				lggr.Warnw("ExecutionStateChanged iterator error", "error", err)
			}
			_ = it.Close()

			if time.Since(lastProgressLog) > lib.ProgressLogInterval {
				lggr.Infow("Still waiting for ExecutionStateChanged", "currentBlock", head, "searchingFrom", startBlock)
				lastProgressLog = time.Now()
			}
			startBlock = toBlock + 1
		}
	}
}

func (c *Client) GetWalletAddress() (string, error) {
	if c.wallet == nil {
		return "", errors.New("wallet not initialized")
	}
	return c.wallet.From.Hex(), nil
}
