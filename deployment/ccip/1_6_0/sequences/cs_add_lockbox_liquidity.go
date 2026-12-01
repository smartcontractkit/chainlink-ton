package sequences

import (
	"errors"
	"fmt"
	"math/big"

	chain_selectors "github.com/smartcontractkit/chain-selectors"

	"github.com/smartcontractkit/chainlink-deployments-framework/datastore"
	cldf "github.com/smartcontractkit/chainlink-deployments-framework/deployment"
	"github.com/smartcontractkit/chainlink-deployments-framework/operations"
)

var _ cldf.ChangeSetV2[AddLockBoxLiquidityConfig] = AddLockBoxLiquidityChangeset{}

type AddLockBoxLiquidityConfig struct {
	ChainSelector uint64 `json:"chainSelector" yaml:"chainSelector"`
	// TokenPoolRef selects a LockReleaseLockboxTokenPool from the datastore, or gives its Address directly.
	TokenPoolRef datastore.AddressRef `json:"tokenPoolRef" yaml:"tokenPoolRef"`
	// Amount in token base units, as a decimal string.
	Amount string `json:"amount" yaml:"amount"`
}

// AddLockBoxLiquidityChangeset needs the deployer to be a lockbox operator or admin: run it before
// UpdateAuthorities, or have the timelock grant the deployer OPERATOR_ROLE first.
type AddLockBoxLiquidityChangeset struct{}

func (cs AddLockBoxLiquidityChangeset) VerifyPreconditions(env cldf.Environment, cfg AddLockBoxLiquidityConfig) error {
	if family, err := chain_selectors.GetSelectorFamily(cfg.ChainSelector); err != nil || family != chain_selectors.FamilyTon {
		return fmt.Errorf("chain %d is not a TON chain", cfg.ChainSelector)
	}
	if _, ok := env.BlockChains.TonChains()[cfg.ChainSelector]; !ok {
		return fmt.Errorf("chain %d is not in the environment", cfg.ChainSelector)
	}
	if _, err := parseLiquidityAmount(cfg.Amount); err != nil {
		return err
	}
	_, err := resolveLiquidityPool(env, cfg)
	return err
}

func (cs AddLockBoxLiquidityChangeset) Apply(env cldf.Environment, cfg AddLockBoxLiquidityConfig) (cldf.ChangesetOutput, error) {
	amount, err := parseLiquidityAmount(cfg.Amount)
	if err != nil {
		return cldf.ChangesetOutput{}, err
	}
	pool, err := resolveLiquidityPool(env, cfg)
	if err != nil {
		return cldf.ChangesetOutput{}, err
	}
	report, err := operations.ExecuteSequence(env.OperationsBundle, AddLockBoxLiquidity, env.BlockChains, AddLockBoxLiquidityInput{
		ChainSelector:     cfg.ChainSelector,
		TokenPoolAddress:  pool,
		Amount:            amount,
		ExistingDataStore: env.DataStore,
	})
	if err != nil {
		return cldf.ChangesetOutput{}, err
	}
	return cldf.ChangesetOutput{Reports: report.ExecutionReports}, nil
}

func parseLiquidityAmount(s string) (*big.Int, error) {
	amount, ok := new(big.Int).SetString(s, 10)
	if !ok || amount.Sign() <= 0 {
		return nil, fmt.Errorf("amount %q must be a positive integer in base units", s)
	}
	return amount, nil
}

func resolveLiquidityPool(env cldf.Environment, cfg AddLockBoxLiquidityConfig) (string, error) {
	if cfg.TokenPoolRef.Address != "" {
		return cfg.TokenPoolRef.Address, nil
	}
	filters := []datastore.FilterFunc[datastore.AddressRefKey, datastore.AddressRef]{
		datastore.AddressRefByChainSelector(cfg.ChainSelector),
	}
	if cfg.TokenPoolRef.Type != "" {
		filters = append(filters, datastore.AddressRefByType(cfg.TokenPoolRef.Type))
	}
	if cfg.TokenPoolRef.Qualifier != "" {
		filters = append(filters, datastore.AddressRefByQualifier(cfg.TokenPoolRef.Qualifier))
	}
	if cfg.TokenPoolRef.Version != nil {
		filters = append(filters, datastore.AddressRefByVersion(cfg.TokenPoolRef.Version))
	}
	if len(filters) == 1 {
		return "", errors.New("tokenPoolRef must give an address, type, qualifier or version")
	}
	refs := env.DataStore.Addresses().Filter(filters...)
	if len(refs) != 1 {
		return "", fmt.Errorf("expected one token pool matching %+v, found %d", cfg.TokenPoolRef, len(refs))
	}
	return refs[0].Address, nil
}
