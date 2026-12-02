package sequences

import (
	"bytes"
	"context"
	"fmt"
	"time"

	"github.com/xssnick/tonutils-go/address"
	"github.com/xssnick/tonutils-go/tlb"
	"github.com/xssnick/tonutils-go/ton"
	"github.com/xssnick/tonutils-go/tvm/cell"

	opsmcms "github.com/smartcontractkit/chainlink-ton/deployment/pkg/ops/mcms"
	opston "github.com/smartcontractkit/chainlink-ton/deployment/pkg/ops/ton"
	"github.com/smartcontractkit/chainlink-ton/pkg/bindings"
	"github.com/smartcontractkit/chainlink-ton/pkg/ccip/bindings/ownable2step"
	"github.com/smartcontractkit/chainlink-ton/pkg/ccip/bindings/tokenadminregistry"
	"github.com/smartcontractkit/chainlink-ton/pkg/ccip/bindings/tokenadminregistryentry"
	"github.com/smartcontractkit/chainlink-ton/pkg/ton/codec"
	ton_tvm "github.com/smartcontractkit/chainlink-ton/pkg/ton/tvm"

	"github.com/smartcontractkit/chainlink-ton/deployment/utils"
)

const tokenAdminRegistryEntryTimeout = 60 * time.Second

var tarMetadata = opsmcms.OperationMetadata{
	ContractType:     bindings.ShortTokenAdminRegistry,
	ContractTypeFull: bindings.TypeTokenAdminRegistry,
	Tags:             []string{},
}

type tokenRegistration struct {
	registry      *address.Address
	token         *address.Address
	pool          *address.Address
	externalAdmin *address.Address
	// deployableCode is only used to derive the entry address. Its hash is pinned, so any contracts
	// package yields the same code.
	deployableCode *cell.Cell
}

// registerToken registers the token with the TokenAdminRegistry, or points an existing registration
// at the pool. Registration is owner-gated on the registry; the administrator defaults to the
// registry owner when that is the timelock, and to the deployer otherwise.
func registerToken(tx *tokenTx, in tokenRegistration) error {
	ctx := tx.b.GetContext()
	entryAddr := deriveTokenAdminRegistryEntryAddress(in.registry, in.token, in.deployableCode)

	entry, err := readTokenAdminRegistryEntry(ctx, tx.chain.Client, entryAddr)
	if err != nil {
		return fmt.Errorf("failed to read TokenAdminRegistry entry %s: %w", entryAddr, err)
	}
	if entry != nil {
		return updateRegistration(tx, in, entry)
	}

	owner, err := ton_tvm.CallGetterLatest(ctx, tx.chain.Client, in.registry, ownable2step.GetOwner)
	if err != nil {
		return fmt.Errorf("failed to read TokenAdminRegistry owner: %w", err)
	}
	administrator := tx.deployer()
	switch {
	case in.externalAdmin != nil:
		administrator = in.externalAdmin
	case tx.isTimelock(owner):
		administrator = owner
	}

	queryID, err := ton_tvm.RandomQueryID()
	if err != nil {
		return err
	}
	register := opston.InternalMessage[any]{
		Bounce:  true,
		DstAddr: in.registry,
		Amount:  tlb.MustFromTON("0.2"),
		Body: codec.MustWrapMessage[any](bindings.TypeTokenAdminRegistry, tokenadminregistry.RegisterToken{
			QueryID:      queryID,
			TokenAddress: in.token,
			TokenInfo: tokenadminregistryentry.TokenInfo{
				TokenPool: in.pool,
				Version:   1,
			},
			Administrator: administrator,
		}),
	}
	sent, err := tx.execute(owner, fmt.Sprintf("register token %s at TokenAdminRegistry %s", in.token, in.registry), tarMetadata, register)
	if err != nil {
		return err
	}
	if sent {
		if err = waitForTokenAdminRegistryEntry(ctx, tx.chain.Client, entryAddr); err != nil {
			return fmt.Errorf("TokenAdminRegistry entry %s: %w", entryAddr, err)
		}
	}

	switch {
	case !tx.canAct(administrator):
		tx.b.Logger.Infow("Proposed an external TokenAdminRegistry administrator; it must accept the role itself",
			"token", in.token.String(), "administrator", administrator.String())
		return nil
	case !sent && tx.isDeployer(administrator):
		tx.b.Logger.Warnw("The deployer must accept the TokenAdminRegistry administrator role after the registration proposal executes",
			"token", in.token.String())
		return nil
	}
	return acceptAdminRole(tx, in, administrator)
}

// updateRegistration handles an already registered token: it accepts a pending administrator role
// we control and points the registration at the pool.
func updateRegistration(tx *tokenTx, in tokenRegistration, entry *tokenadminregistryentry.Storage) error {
	administrator := entry.AdminConfig.Administrator
	pending := entry.AdminConfig.PendingAdministrator
	if pending != nil && tx.canAct(pending) {
		if err := acceptAdminRole(tx, in, pending); err != nil {
			return err
		}
		administrator = pending
	}

	entryAddr := deriveTokenAdminRegistryEntryAddress(in.registry, in.token, in.deployableCode)
	if err := ensureTokenVerified(tx, in, entryAddr, entry); err != nil {
		return err
	}
	switch {
	case sameAddress(entry.TokenInfo.TokenPool, in.pool) && entry.PendingPool == nil:
		tx.b.Logger.Infow("Token already registered with this pool", "token", in.token.String(), "pool", in.pool.String())
		return nil
	case sameAddress(entry.PendingPool, in.pool):
		return waitForPoolSet(tx, entryAddr, in.pool)
	}
	if administrator == nil || !tx.canAct(administrator) {
		return fmt.Errorf("token %s is registered with pool %v and its administrator (%v, pending %v) is neither the deployer nor the timelock, so it cannot be pointed at pool %s",
			in.token, entry.TokenInfo.TokenPool, administrator, pending, in.pool)
	}

	queryID, err := ton_tvm.RandomQueryID()
	if err != nil {
		return err
	}
	sent, err := tx.execute(administrator, fmt.Sprintf("set pool %s for token %s", in.pool, in.token), tarMetadata, opston.InternalMessage[any]{
		Bounce:  true,
		DstAddr: in.registry,
		Amount:  tlb.MustFromTON("0.1"),
		Body: codec.MustWrapMessage[any](bindings.TypeTokenAdminRegistry, tokenadminregistry.SetPool{
			QueryID:      queryID,
			TokenAddress: in.token,
			TokenPool:    in.pool,
		}),
	})
	if err != nil || !sent {
		return err
	}
	return waitForPoolSet(tx, entryAddr, in.pool)
}

// ensureTokenVerified has the entry re-query an unverified token, e.g. one whose TEP-89 query
// bounced during registration. The token stays disabled until it answers.
func ensureTokenVerified(tx *tokenTx, in tokenRegistration, entryAddr *address.Address, entry *tokenadminregistryentry.Storage) error {
	if entry.TokenVerified {
		return nil
	}
	queryID, err := ton_tvm.RandomQueryID()
	if err != nil {
		return err
	}
	if err = tx.send(fmt.Sprintf("verify token %s at TokenAdminRegistry %s", in.token, in.registry), []opston.InternalMessage[any]{{
		Bounce:  true,
		DstAddr: in.registry,
		Amount:  tlb.MustFromTON("0.1"),
		Body: codec.MustWrapMessage[any](bindings.TypeTokenAdminRegistry, tokenadminregistry.VerifyToken{
			QueryID:      queryID,
			TokenAddress: in.token,
		}),
	}}); err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(tx.b.GetContext(), tokenAdminRegistryEntryTimeout)
	defer cancel()
	ticker := time.NewTicker(time.Second)
	defer ticker.Stop()
	for {
		if current, err := readTokenAdminRegistryEntry(ctx, tx.chain.Client, entryAddr); err == nil && current != nil && current.TokenVerified {
			return nil
		}
		select {
		case <-ctx.Done():
			return fmt.Errorf("token %s did not answer the TEP-89 wallet query of TokenAdminRegistry entry %s within %s, so it stays disabled: %w", in.token, entryAddr, tokenAdminRegistryEntryTimeout, ctx.Err())
		case <-ticker.C:
		}
	}
}

// waitForPoolSet waits for the entry to finish probing the pending pool. SetPool delists the token
// right away and a failed probe leaves it delisted, so the outcome has to be read back.
func waitForPoolSet(tx *tokenTx, entryAddr, pool *address.Address) error {
	ctx, cancel := context.WithTimeout(tx.b.GetContext(), tokenAdminRegistryEntryTimeout)
	defer cancel()
	ticker := time.NewTicker(time.Second)
	defer ticker.Stop()
	for {
		entry, err := readTokenAdminRegistryEntry(ctx, tx.chain.Client, entryAddr)
		if err == nil && entry != nil && entry.PendingPool == nil {
			if sameAddress(entry.TokenInfo.TokenPool, pool) {
				return nil
			}
			return fmt.Errorf("TokenAdminRegistry entry %s did not accept pool %s (current pool %v): the pool did not answer the config probe, so the token is delisted until a pool is set again",
				entryAddr, pool, entry.TokenInfo.TokenPool)
		}
		select {
		case <-ctx.Done():
			return fmt.Errorf("TokenAdminRegistry entry %s is still probing pool %s after %s: %w", entryAddr, pool, tokenAdminRegistryEntryTimeout, ctx.Err())
		case <-ticker.C:
		}
	}
}

func acceptAdminRole(tx *tokenTx, in tokenRegistration, administrator *address.Address) error {
	queryID, err := ton_tvm.RandomQueryID()
	if err != nil {
		return err
	}
	_, err = tx.execute(administrator, fmt.Sprintf("accept TokenAdminRegistry administrator role for token %s", in.token), tarMetadata, opston.InternalMessage[any]{
		Bounce:  true,
		DstAddr: in.registry,
		Amount:  tlb.MustFromTON("0.05"),
		Body: codec.MustWrapMessage[any](bindings.TypeTokenAdminRegistry, tokenadminregistry.AcceptAdminRole{
			QueryID:      queryID,
			TokenAddress: in.token,
		}),
	})
	return err
}

// deriveTokenAdminRegistryEntryAddress mirrors TokenAdminRegistryEntry.deriveAddress
// in contracts/contracts/ccip/token_admin_registry_entry/types.tolk. The entry is a
// Deployable whose data is (root, TokenRegistry namespace, token address).
func deriveTokenAdminRegistryEntryAddress(registryAddr, tokenAddr *address.Address, deployableCode *cell.Cell) *address.Address {
	data := cell.BeginCell().MustStoreAddr(registryAddr).MustStoreUInt(3, 32).MustStoreAddr(tokenAddr).EndCell()
	return tlb.StateInit{Code: deployableCode, Data: data}.CalcAddress(0)
}

// readTokenAdminRegistryEntry returns nil when the entry does not run its own code yet.
func readTokenAdminRegistryEntry(ctx context.Context, client ton.APIClientWrapped, entryAddr *address.Address) (*tokenadminregistryentry.Storage, error) {
	block, err := client.CurrentMasterchainInfo(ctx)
	if err != nil {
		return nil, err
	}
	account, err := client.WaitForBlock(block.SeqNo).GetAccount(ctx, block, entryAddr)
	if err != nil {
		return nil, err
	}
	if !account.IsActive || account.Code == nil || account.Data == nil || isDeployableCode(account.Code) {
		return nil, nil
	}
	var st tokenadminregistryentry.Storage
	if err = tlb.LoadFromCell(&st, account.Data.MustBeginParse()); err != nil {
		return nil, fmt.Errorf("failed to decode entry storage: %w", err)
	}
	return &st, nil
}

func isDeployableCode(code *cell.Cell) bool {
	return bytes.Equal(code.Hash(), utils.DeployableCodeHash)
}

// waitForTokenAdminRegistryEntry waits until the entry runs its own code and is enabled.
// RegisterToken deploys the entry asynchronously through the registry root, so accepting
// administration before this transition would be rejected with Deployable_Error.NotOwner (9200).
// The entry is enabled once the token answers its TEP-89 wallet query with a wallet and the pool
// answers its config probe.
func waitForTokenAdminRegistryEntry(ctx context.Context, client ton.APIClientWrapped, entryAddr *address.Address) error {
	ctx, cancel := context.WithTimeout(ctx, tokenAdminRegistryEntryTimeout)
	defer cancel()
	ticker := time.NewTicker(time.Second)
	defer ticker.Stop()

	deployed := false
	for {
		if entry, err := readTokenAdminRegistryEntry(ctx, client, entryAddr); err == nil && entry != nil {
			deployed = true
			if enabled, err := entryEnabled(ctx, client, entryAddr); err == nil && enabled {
				return nil
			}
		}

		select {
		case <-ctx.Done():
			if deployed {
				return fmt.Errorf("entry is disabled: the token did not answer its TEP-89 wallet query with a wallet, or the pool did not answer its config probe, within %s (retry with TokenAdminRegistry_VerifyToken / TokenAdminRegistry_RefreshPoolConfig): %w", tokenAdminRegistryEntryTimeout, ctx.Err())
			}
			return fmt.Errorf("entry was not deployed within %s: %w", tokenAdminRegistryEntryTimeout, ctx.Err())
		case <-ticker.C:
		}
	}
}

func entryEnabled(ctx context.Context, client ton.APIClientWrapped, entryAddr *address.Address) (bool, error) {
	block, err := client.CurrentMasterchainInfo(ctx)
	if err != nil {
		return false, err
	}
	result, err := client.WaitForBlock(block.SeqNo).RunGetMethod(ctx, block, entryAddr, "enabled")
	if err != nil {
		return false, err
	}
	enabled, err := result.Int(0)
	if err != nil {
		return false, err
	}
	return enabled.Sign() != 0, nil
}

func sameAddress(a, b *address.Address) bool {
	return a != nil && b != nil && a.Equals(b)
}
