# CCIP Staging Monitor

End-to-end validation for CCIP functionality between TON and EVM chains. Includes messaging, token transfer, gas limit tests, and more.

## Quick Start

```bash
# Copy environment template
cp env.example .env
# Edit .env with your values

# Run tests using unified runner
go run ./cmd/run-test -case ton2evm-messaging  # TON → EVM messaging test
go run ./cmd/run-test -case evm2ton-messaging  # EVM → TON messaging test
go run ./cmd/run-test -case ton2evm-token      # TON → EVM token transfer test
go run ./cmd/run-test -case evm2ton-token      # EVM → TON token transfer test
```

Every case first waits for the destination OffRamp's `ExecutionStateChanged` for the sent
message ID and fails immediately if it reports `Failure` (for example, a receiver that rejects
`CCIPReceive`). Messaging cases then wait for the receiver's message-received event with the
expected data.

### Token transfer cases

Each case sends `TOKEN_AMOUNT` whole tokens (default 1) in a token-only message (no data,
gas limit 0). A token-only message has no receiver call, so after `Success` the case checks the
decimal-adjusted amount arrived instead of waiting for a receiver event:

- `ton2evm-token`: the TON wallet moves whatever CCIP delivered to its Router receiver account
  into its Router sender account (`DepositAccount_Withdraw`), tops the sender account up from its
  own jetton wallet only if that is not enough (deploying the sender account on first use), then
  sends. On success, the execution tx must contain a `Transfer` of the expected amount to the EVM
  receiver.
- `evm2ton-token`: the EVM wallet approves the Router, then sends. On success, the Router's
  receiver account for (receiver, token) must have received an incoming jetton transfer of the
  expected amount since the send. Incoming transfers are matched instead of the balance because
  `ton2evm-token` may empty the account at the same time.

Set each chain's token receiver to that chain's sending wallet so tokens circulate instead of
draining: `ETHEREUM_TESTNET_SEPOLIA_TOKEN_RECEIVER` to the EVM wallet, and
`TON_TESTNET_TOKEN_RECEIVER` to the TON wallet, which is the only address that can withdraw from
its receiver account. Only gas (ETH, TON) is consumed.

## Structure

```
staging-monitor/
├── cases/                # Test case implementations
│   ├── ton2evm_messaging.go  # TON→EVM messaging test logic
│   ├── evm2ton_messaging.go  # EVM→TON messaging test logic
│   └── token_transfer.go     # TON↔EVM token transfer test logic
├── cmd/
│   ├── run-test/        # Unified test runner (use -case flag)
│   └── send-slack/      # Slack notification sender
└── lib/                 # Chain clients (evm/, ton/), shared types
```

## Environment Variables

Local `.env` file (see `env.example`):

```bash
# Chain selectors
TON_TESTNET_SELECTOR=1399300952838017768
ETHEREUM_TESTNET_SEPOLIA_SELECTOR=16015286601757825753

# TON configuration
TON_TESTNET_ROUTER=EQDtF...
TON_TESTNET_RECEIVER=EQDtF...
TON_TESTNET_FEE_QUOTER=EQAxX... # needed only for TON as source (EVM gets fee from Router)
TON_TESTNET_WALLET_KEY=word1 word2 ... word24
TON_TESTNET_ENDPOINT=https://ton.org/testnet-global.config.json

# EVM configuration
ETHEREUM_TESTNET_SEPOLIA_ROUTER=0xabc...
ETHEREUM_TESTNET_SEPOLIA_RECEIVER=0xdef...
ETHEREUM_TESTNET_SEPOLIA_WALLET_KEY=0123456789abcdef...
ETHEREUM_TESTNET_SEPOLIA_ENDPOINT=https://ethereum-sepolia-rpc.publicnode.com

# Token transfer cases
TON_TESTNET_TOKEN=EQ...
TON_TESTNET_TOKEN_RECEIVER=UQ...
ETHEREUM_TESTNET_SEPOLIA_TOKEN=0x...
ETHEREUM_TESTNET_SEPOLIA_TOKEN_RECEIVER=0x...
TOKEN_AMOUNT=1
```

## GitHub Actions

Runs one matrix job per direction (`ton2evm`, `evm2ton`). Cases in a direction share a sending wallet, so they run sequentially inside their job; the two directions run in parallel. Each case sends its own Slack notification. Repository settings:

**Variables:**

- `TON_TESTNET_SELECTOR`
- `ETHEREUM_TESTNET_SEPOLIA_SELECTOR`

**Secrets:**

- `STAGING_TON_TESTNET_ROUTER`
- `STAGING_TON_TESTNET_FEE_QUOTER`
- `STAGING_TON_TESTNET_RECEIVER`
- `STAGING_TON_TESTNET_WALLET_KEY`
- `STAGING_TON_TESTNET_ENDPOINT`
- `STAGING_ETHEREUM_TESTNET_SEPOLIA_ROUTER`
- `STAGING_ETHEREUM_TESTNET_SEPOLIA_RECEIVER`
- `STAGING_ETHEREUM_TESTNET_SEPOLIA_WALLET_KEY`
- `STAGING_ETHEREUM_TESTNET_SEPOLIA_ENDPOINT`
- `STAGING_TON_TESTNET_TOKEN`
- `STAGING_TON_TESTNET_TOKEN_RECEIVER`
- `STAGING_ETHEREUM_TESTNET_SEPOLIA_TOKEN`
- `STAGING_ETHEREUM_TESTNET_SEPOLIA_TOKEN_RECEIVER`
- `STAGING_TEST_SLACK_WEBHOOK`

The Slack webhook is a Workflow Builder webhook trigger. Its variables must match the keys
`cmd/send-slack` sends; every key is always sent, with `N/A` when it does not apply:
`status`, `test_case`, `environment`, `trigger`, `when`, `run_url`, `src_router`,
`dest_receiver`, `data`, `message_id`, `sender_address`, `sender_balance` (native gas token),
`latency`, `error`, and for token cases `token`, `dest_token`, `token_amount`,
`sender_token_balance`.

## Architecture

### Client Interface

All chain clients implement:

```go
type Client interface {
    ChainSelector() uint64
    SendMessage(ctx, lggr, msg) (*SendResult, error)
    WaitForMessageReceived(ctx, lggr, receiver, messageID, data, startBlock) error
    WaitForExecutionSuccess(ctx, lggr, router, sourceChainSel, messageID, startBlock) error
    GetCurrentBlock(ctx) (uint64, error)
    GetBalance(ctx, address) (string, error)
    GetWalletAddress() (string, error)
    TokenDecimals(ctx, token) (uint8, error)
    GetTokenBalance(ctx, token, owner) (*big.Int, error)
    WaitForTokenReceived(ctx, lggr, receipt TokenReceipt) error
}
```

Register new chains:

```go
lib.RegisterClientFactory(chainsel.FamilyXYZ, NewXYZClient)
```

### Adding a Test Case

1. Create test case in `cases/xyz2abc_messaging.go`:

   ```go
   func XYZ2ABCMessaging(ctx context.Context, lggr logger.Logger) (*lib.TestResult, error) {
       result := &lib.TestResult{Case: "messaging-xyz2abc", Status: "failure"}
       // ... test logic ...
       result.Status = "success"
       return result, nil
   }
   ```

2. Add case to `cmd/run-test/main.go` switch statement:

   ```go
   case "xyz2abc":
       result, err = cases.XYZ2ABC(ctx, lggr)
   ```

3. Add the case to the `cases` list of its direction in the workflow matrix (or add a new direction entry):

   ```yaml
   matrix:
     include:
       - direction: xyz2abc
         cases: xyz2abc-messaging
   ```

4. Ensure required environment variables are set

### JSON Output

Each test outputs JSON with metrics:

```json
{
  "case": "messaging-ton2evm",
  "status": "success",
  "sender_address": "EQDtF...",
  "sender_balance": "10.5",
  "message_id": "abc123...",
  "latency_seconds": 45,
  "latency_formatted": "00:45",
  "router": "0x...",
  "receiver": "0x...",
  "data": "test-message"
}
```
