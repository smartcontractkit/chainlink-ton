package sequences

import (
	"context"
	"errors"
	"fmt"
	"math/big"

	"github.com/Masterminds/semver/v3"
	"github.com/xssnick/tonutils-go/address"
	"github.com/xssnick/tonutils-go/tlb"

	cldf_chain "github.com/smartcontractkit/chainlink-deployments-framework/chain"
	"github.com/smartcontractkit/chainlink-deployments-framework/datastore"
	cldf_ops "github.com/smartcontractkit/chainlink-deployments-framework/operations"

	"github.com/smartcontractkit/chainlink-ccip/deployment/utils/sequences"

	"github.com/smartcontractkit/chainlink-ton/cciplib/ton/tlbe"
	opston "github.com/smartcontractkit/chainlink-ton/deployment/pkg/ops/ton"
	"github.com/smartcontractkit/chainlink-ton/pkg/bindings"
	"github.com/smartcontractkit/chainlink-ton/pkg/bindings/jetton/minter"
	jettonwallet "github.com/smartcontractkit/chainlink-ton/pkg/bindings/jetton/wallet"
	"github.com/smartcontractkit/chainlink-ton/pkg/bindings/lib/access/rbac"
	"github.com/smartcontractkit/chainlink-ton/pkg/ccip/bindings/tokenpool"
	"github.com/smartcontractkit/chainlink-ton/pkg/ccip/bindings/tokenpool/lockbox"
	"github.com/smartcontractkit/chainlink-ton/pkg/ccip/bindings/tokenpool/lockreleaselockbox"
	"github.com/smartcontractkit/chainlink-ton/pkg/ton/codec"
	ton_tvm "github.com/smartcontractkit/chainlink-ton/pkg/ton/tvm"
)

type AddLockBoxLiquidityInput struct {
	ChainSelector     uint64
	TokenPoolAddress  string
	Amount            *big.Int // base units
	ExistingDataStore datastore.DataStore
}

// AddLockBoxLiquidity deposits jettons from the deployer into a LockReleaseLockboxTokenPool's
// lockbox. Deposits are OPERATOR_ROLE-gated; when the deployer lacks the role but administers the
// lockbox, it is granted for the deposit and revoked afterwards, since operators can also withdraw.
// After UpdateAuthorities the deployer is no longer the lockbox admin, so the timelock must grant
// it OPERATOR_ROLE first (and revoke it afterwards).
var AddLockBoxLiquidity = cldf_ops.NewSequence(
	"ton/sequences/ccip/token-pool/add-lockbox-liquidity",
	semver.MustParse("1.6.0"),
	"Deposits jettons from the deployer into a token pool's lockbox",
	func(b cldf_ops.Bundle, chains cldf_chain.BlockChains, input AddLockBoxLiquidityInput) (sequences.OnChainOutput, error) {
		chain, ok := chains.TonChains()[input.ChainSelector]
		if !ok {
			return sequences.OnChainOutput{}, fmt.Errorf("chain %d not found or not a TON chain", input.ChainSelector)
		}
		if input.Amount == nil || input.Amount.Sign() <= 0 {
			return sequences.OnChainOutput{}, errors.New("amount must be positive")
		}
		poolAddr, err := address.ParseAddr(input.TokenPoolAddress)
		if err != nil {
			return sequences.OnChainOutput{}, fmt.Errorf("failed to parse token pool address %q: %w", input.TokenPoolAddress, err)
		}
		ctx := b.GetContext()
		client := chain.Client

		lockBoxAddr, err := ton_tvm.CallGetterLatest(ctx, client, poolAddr, lockreleaselockbox.GetLockbox)
		if err != nil {
			return sequences.OnChainOutput{}, fmt.Errorf("failed to read lockbox of pool %s: %w", poolAddr, err)
		}
		tokenAddr, err := ton_tvm.CallGetterLatest(ctx, client, poolAddr, tokenpool.GetToken)
		if err != nil {
			return sequences.OnChainOutput{}, fmt.Errorf("failed to read token of pool %s: %w", poolAddr, err)
		}

		tx, err := newTokenTx(b, chain, input.ExistingDataStore)
		if err != nil {
			return sequences.OnChainOutput{}, err
		}
		deployer := tx.deployer()

		balance, err := jettonBalance(ctx, client, tokenAddr, deployer)
		if err != nil {
			return sequences.OnChainOutput{}, err
		}
		if balance.Cmp(input.Amount) < 0 {
			return sequences.OnChainOutput{}, fmt.Errorf("deployer holds %s base units of %s, less than %s", balance, tokenAddr, input.Amount)
		}

		operatorRole := new(big.Int).SetUint64(lockbox.OperatorRole)
		isOperator, err := ton_tvm.CallGetterLatest(ctx, client, lockBoxAddr, lockbox.GetHasRole, lockbox.HasRoleArgs{Role: operatorRole, Account: deployer})
		if err != nil {
			return sequences.OnChainOutput{}, fmt.Errorf("failed to read lockbox role: %w", err)
		}
		if !isOperator {
			var isAdmin bool
			if isAdmin, err = ton_tvm.CallGetterLatest(ctx, client, lockBoxAddr, lockbox.GetHasRole, lockbox.HasRoleArgs{Role: big.NewInt(rbac.DefaultAdminRole), Account: deployer}); err != nil {
				return sequences.OnChainOutput{}, fmt.Errorf("failed to read lockbox role: %w", err)
			}
			if !isAdmin {
				return sequences.OnChainOutput{}, fmt.Errorf("the deployer is neither an operator nor the admin of lockbox %s, e.g. because UpdateAuthorities handed the lockbox to the timelock; have the lockbox admin grant the deployer OPERATOR_ROLE (%d) and run this again, or add liquidity before UpdateAuthorities", lockBoxAddr, lockbox.OperatorRole)
			}
			if err = grantLockBoxRole(tx, lockBoxAddr, lockbox.OperatorRole, deployer); err != nil {
				return sequences.OnChainOutput{}, err
			}
			defer func() {
				// Runs on a fresh context so the role is revoked even if the deposit was canceled.
				cleanupCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), opston.DefaultWaitDuration.Duration())
				defer cancel()
				cleanup := *tx
				cleanup.b.GetContext = func() context.Context { return cleanupCtx }
				if revokeErr := revokeLockBoxRole(&cleanup, lockBoxAddr, operatorRole, deployer); revokeErr != nil {
					err = errors.Join(err, fmt.Errorf("failed to revoke the deployer's temporary OPERATOR_ROLE on lockbox %s, revoke it manually: %w", lockBoxAddr, revokeErr))
				}
			}()
		}

		amount := tlb.FromNanoTON(input.Amount)
		queryID, err := ton_tvm.RandomQueryID()
		if err != nil {
			return sequences.OnChainOutput{}, err
		}
		deposit, err := tlb.ToCell(lockbox.Deposit{QueryID: queryID, Token: tokenAddr, Amount: amount})
		if err != nil {
			return sequences.OnChainOutput{}, fmt.Errorf("failed to pack deposit: %w", err)
		}
		deployerWallet, err := ton_tvm.CallGetterLatest(ctx, client, tokenAddr, minter.GetWalletAddress, deployer)
		if err != nil {
			return sequences.OnChainOutput{}, fmt.Errorf("failed to derive deployer jetton wallet: %w", err)
		}
		err = tx.send(fmt.Sprintf("deposit %s base units into lockbox %s", input.Amount, lockBoxAddr), []opston.InternalMessage[any]{{
			Bounce:  true,
			DstAddr: deployerWallet,
			Amount:  tlb.MustFromTON("0.15"),
			Body: codec.MustWrapMessage[any](bindings.TypeJettonWallet, jettonwallet.AskToTransfer{
				QueryID:           queryID,
				JettonAmount:      amount,
				TransferRecipient: lockBoxAddr,
				SendExcessesTo:    deployer,
				ForwardTonAmount:  tlb.MustFromTON("0.05"),
				ForwardPayload:    deposit,
			}),
		}})
		if err != nil {
			return sequences.OnChainOutput{}, err
		}

		// A rejected deposit is caught by the lockbox and returned within the same trace, so the
		// deployer's balance tells whether it landed. The lockbox balance moves with live traffic.
		balanceAfter, err := jettonBalance(ctx, client, tokenAddr, deployer)
		if err != nil {
			return sequences.OnChainOutput{}, err
		}
		if spent := new(big.Int).Sub(balance, balanceAfter); spent.Cmp(input.Amount) != 0 {
			return sequences.OnChainOutput{}, fmt.Errorf("deployer balance changed by %s base units, expected -%s; the lockbox rejected the deposit and returned it", spent, input.Amount)
		}
		return sequences.OnChainOutput{}, nil
	},
)

func revokeLockBoxRole(tx *tokenTx, lockBoxAddr *address.Address, role *big.Int, account *address.Address) error {
	queryID, err := ton_tvm.RandomQueryID()
	if err != nil {
		return err
	}
	return tx.send(fmt.Sprintf("revoke lockbox %s role %s from %s", lockBoxAddr, role, account), []opston.InternalMessage[any]{{
		Bounce:  true,
		DstAddr: lockBoxAddr,
		Amount:  tlb.MustFromTON("0.1"),
		Body: codec.MustWrapMessage[any](bindings.TypeRBAC, rbac.RevokeRole{
			QueryID: queryID,
			Role:    tlbe.NewUint256(role),
			Account: account,
		}),
	}})
}
