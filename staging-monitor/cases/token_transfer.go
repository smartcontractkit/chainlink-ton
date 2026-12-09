package cases

import (
	"context"
	"fmt"
	"os"
	"strconv"
	"time"

	"github.com/smartcontractkit/chainlink-common/pkg/logger"

	"github.com/smartcontractkit/chainlink-ton/staging-monitor/lib"
)

// TON2EVMTokenTransfer executes the TON to EVM token transfer test case
func TON2EVMTokenTransfer(ctx context.Context, lggr logger.Logger) (*lib.TestResult, error) {
	return runTokenTransfer(ctx, lggr, "token-ton2evm", "TON_TESTNET_SELECTOR", "ETHEREUM_TESTNET_SEPOLIA_SELECTOR")
}

// EVM2TONTokenTransfer executes the EVM to TON token transfer test case
func EVM2TONTokenTransfer(ctx context.Context, lggr logger.Logger) (*lib.TestResult, error) {
	return runTokenTransfer(ctx, lggr, "token-evm2ton", "ETHEREUM_TESTNET_SEPOLIA_SELECTOR", "TON_TESTNET_SELECTOR")
}

// runTokenTransfer sends a token-only CCIP message and passes once the destination pool
// delivers the decimal-adjusted amount to the receiver.
func runTokenTransfer(ctx context.Context, lggr logger.Logger, caseName, srcSelectorEnv, destSelectorEnv string) (*lib.TestResult, error) {
	result := &lib.TestResult{
		Case:   caseName,
		Status: "failure", // default to failure, set to success on pass
	}

	lib.TryLoadEnvFile()

	srcChainSel, err := strconv.ParseUint(os.Getenv(srcSelectorEnv), 10, 64)
	if err != nil {
		result.Error = srcSelectorEnv + " not set or invalid"
		lggr.Errorw("Failed to parse source chain selector", "error", err)
		return result, err
	}
	destChainSel, err := strconv.ParseUint(os.Getenv(destSelectorEnv), 10, 64)
	if err != nil {
		result.Error = destSelectorEnv + " not set or invalid"
		lggr.Errorw("Failed to parse destination chain selector", "error", err)
		return result, err
	}

	args, err := lib.LoadTokenArgs(srcChainSel, destChainSel)
	if err != nil {
		result.Error = fmt.Sprintf("Failed to load args: %v", err)
		lggr.Errorw("Failed to load args", "error", err)
		return result, err
	}

	// Initialize test metadata (available even on failure for reporting)
	result.Router = args.SrcRouter
	result.Receiver = args.DestTokenReceiver
	result.Data = fmt.Sprintf("%s of token %s", args.TokenAmount, args.SrcToken)
	result.Token = args.SrcToken
	result.DestToken = args.DestToken
	result.TokenAmount = args.TokenAmount

	testCtx, err := lib.SetupContext(ctx, lggr, args)
	if err != nil {
		result.Error = fmt.Sprintf("Failed to setup context: %v", err)
		lggr.Errorw("Failed to setup context", "error", err)
		return result, err
	}

	srcDecimals, err := testCtx.Source.TokenDecimals(ctx, args.SrcToken)
	if err != nil {
		result.Error = fmt.Sprintf("Failed to get source token decimals: %v", err)
		lggr.Errorw("Failed to get source token decimals", "error", err)
		return result, err
	}
	destDecimals, err := testCtx.Dest.TokenDecimals(ctx, args.DestToken)
	if err != nil {
		result.Error = fmt.Sprintf("Failed to get destination token decimals: %v", err)
		lggr.Errorw("Failed to get destination token decimals", "error", err)
		return result, err
	}
	srcAmount, err := lib.ToBaseUnits(args.TokenAmount, srcDecimals)
	if err != nil {
		result.Error = err.Error()
		return result, err
	}
	destAmount, err := lib.ToBaseUnits(args.TokenAmount, destDecimals)
	if err != nil {
		result.Error = err.Error()
		return result, err
	}

	// Sender balances are optional, for reporting
	senderAddr, err := testCtx.Source.GetWalletAddress()
	if err != nil {
		lggr.Warnw("Failed to get sender address", "error", err)
	} else {
		if balance, balanceErr := testCtx.Source.GetBalance(ctx, senderAddr); balanceErr != nil {
			lggr.Warnw("Failed to get sender balance", "error", balanceErr)
		} else {
			result.SenderBalance = balance
		}
		if tokenBalance, balanceErr := testCtx.Source.GetTokenBalance(ctx, args.SrcToken, senderAddr); balanceErr != nil {
			lggr.Warnw("Failed to get sender token balance", "error", balanceErr)
		} else {
			result.SenderTokenBalance = lib.FormatUnits(tokenBalance, srcDecimals)
		}
	}
	result.SenderAddress = senderAddr

	startBlock, err := testCtx.Dest.GetCurrentBlock(ctx)
	if err != nil {
		result.Error = fmt.Sprintf("Failed to get current block: %v", err)
		lggr.Errorw("Failed to get current block", "error", err)
		return result, err
	}
	startBalance, err := testCtx.GetReceivedTokenBalance(ctx)
	if err != nil {
		result.Error = fmt.Sprintf("Failed to get receiver token balance: %v", err)
		lggr.Errorw("Failed to get receiver token balance", "error", err)
		return result, err
	}

	lggr.Infow("Sending CCIP token transfer", "case", caseName, "amount", srcAmount, "expectedDestAmount", destAmount)
	startTime := time.Now()

	sendResult, err := testCtx.SendTokens(ctx, lggr, srcAmount)
	if err != nil {
		result.Error = fmt.Sprintf("Failed to send message: %v", err)
		lggr.Errorw("Failed to send message", "error", err)
		return result, err
	}

	lggr.Infow("Message sent", "seqNum", sendResult.SeqNum, "messageID", sendResult.MessageID, "txHash", sendResult.TxHash)
	result.MessageID = sendResult.MessageID

	err = testCtx.WaitForTokenReceived(ctx, lggr, sendResult.MessageID, destAmount, startBlock, startBalance)
	if err != nil {
		result.Error = fmt.Sprintf("Failed waiting for tokens: %v", err)
		lggr.Errorw("Failed waiting for tokens", "error", err)
		return result, err
	}

	result.Status = "success"

	duration := time.Since(startTime)
	result.LatencySeconds = int64(duration.Seconds())
	result.LatencyFormatted = lib.FormatDuration(duration)

	lggr.Infow("Test passed", "latency", result.LatencyFormatted)
	return result, nil
}
