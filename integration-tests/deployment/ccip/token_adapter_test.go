package ccip

import (
	"bytes"
	"math/big"
	"testing"

	"github.com/Masterminds/semver/v3"
	chainselectors "github.com/smartcontractkit/chain-selectors"
	"github.com/stretchr/testify/require"
	"github.com/xssnick/tonutils-go/address"

	tokensapi "github.com/smartcontractkit/chainlink-ccip/deployment/tokens"

	"github.com/smartcontractkit/chainlink-common/pkg/logger"
	"github.com/smartcontractkit/chainlink-deployments-framework/chain"
	"github.com/smartcontractkit/chainlink-deployments-framework/datastore"
	"github.com/smartcontractkit/chainlink-deployments-framework/operations"
	commonchangeset "github.com/smartcontractkit/chainlink/deployment/common/changeset"

	tonops "github.com/smartcontractkit/chainlink-ton/deployment/ccip"
	tonsequences "github.com/smartcontractkit/chainlink-ton/deployment/ccip/1_6_0/sequences"
	deployutils "github.com/smartcontractkit/chainlink-ton/deployment/utils"
	devenv "github.com/smartcontractkit/chainlink-ton/integration-tests/env"
	"github.com/smartcontractkit/chainlink-ton/pkg/bindings"
	"github.com/smartcontractkit/chainlink-ton/pkg/bindings/jetton/minter"
	jettonwallet "github.com/smartcontractkit/chainlink-ton/pkg/bindings/jetton/wallet"
	"github.com/smartcontractkit/chainlink-ton/pkg/ccip/bindings/tokenpool/lockbox"
	tontvm "github.com/smartcontractkit/chainlink-ton/pkg/ton/tvm"
)

func TestTonTokenAdapterRegistered(t *testing.T) {
	t.Parallel()

	adapter, ok := tokensapi.GetTokenAdapterRegistry().GetTokenAdapter(chainselectors.FamilyTon, semver.MustParse("1.6.0"))
	require.True(t, ok, "expected TON token adapter to be registered")
	require.NotNil(t, adapter.DeployToken())
	require.NotNil(t, adapter.DeployTokenPoolForToken())
	require.NotNil(t, adapter.ConfigureTokenForTransfersSequence())
}

// TestTonTokenAdapterDeployTokenAndPool deploys a jetton and its pool, then configures a remote
// chain with rate limits and funds the lockbox, without the TokenAdminRegistry.
func TestTonTokenAdapterDeployTokenAndPool(t *testing.T) {
	t.Parallel()

	lggr := logger.Test(t)
	env, err := devenv.NewTestEnvironmentBuilder(lggr).WithTON().Build(t)
	require.NoError(t, err)

	tonSelector := env.BlockChains.ListChainSelectors(chain.WithFamily(chainselectors.FamilyTon))[0]
	tonChain := env.BlockChains.TonChains()[tonSelector]
	adapter, ok := tokensapi.GetTokenAdapterRegistry().GetTokenAdapter(chainselectors.FamilyTon, semver.MustParse("1.6.0"))
	require.True(t, ok, "expected TON token adapter to be registered")

	tokenStore := datastore.NewMemoryDataStore()
	b := env.OperationsBundle
	preMint := uint64(1000)

	tokenOut, err := operations.ExecuteSequence(b, adapter.DeployToken(), env.BlockChains, tokensapi.DeployTokenInput{
		Name:              "Test Token",
		Symbol:            "TST",
		Decimals:          9,
		PreMint:           &preMint,
		ExternalAdmin:     tonChain.WalletAddress.String(),
		CCIPAdmin:         tonChain.WalletAddress.String(),
		Type:              bindings.ShortJettonMinter,
		ChainSelector:     tonSelector,
		ExistingDataStore: tokenStore.Seal(),
	})
	require.NoError(t, err)
	require.Len(t, tokenOut.Output.Addresses, 1)

	tokenRef := tokenOut.Output.Addresses[0]
	tokenRef.Qualifier = "test-token"
	require.Equal(t, datastore.ContractType(bindings.ShortJettonMinter), tokenRef.Type)
	require.NoError(t, tokenStore.Addresses().Add(tokenRef))
	env.DataStore = tokenStore.Seal()

	block, err := tonChain.Client.CurrentMasterchainInfo(t.Context())
	require.NoError(t, err)
	tokenAddr, err := tonChain.Client.WaitForBlock(block.SeqNo).GetAccount(t.Context(), block, mustParseTONAddr(t, tokenRef.Address))
	require.NoError(t, err)
	require.True(t, tokenAddr.IsActive, "deployed jetton should be active")

	tokenBytes, err := adapter.AddressRefToBytes(tokenRef)
	require.NoError(t, err)
	derivedTokenAddress, err := adapter.DeriveTokenAddress(env, tonSelector, datastore.AddressRef{
		ChainSelector: tonSelector,
		Qualifier:     tokenRef.Qualifier,
	})
	require.NoError(t, err)
	require.Equal(t, tokenRef.Address, derivedTokenAddress)

	decimals, err := adapter.DeriveTokenDecimals(env, tonSelector, tokenRef, tokenBytes)
	require.NoError(t, err)
	require.Equal(t, uint8(9), decimals)

	poolInput := tokensapi.DeployTokenPoolInput{
		TokenRef: &datastore.AddressRef{
			Address:       tokenRef.Address,
			ChainSelector: tokenRef.ChainSelector,
			Type:          tokenRef.Type,
			Version:       tokenRef.Version,
			Qualifier:     tokenRef.Qualifier,
		},
		TokenPoolQualifier: "test-pool",
		PoolType:           bindings.ShortLockReleaseLockboxTokenPool,
		TokenPoolVersion:   semver.MustParse("1.6.0"),
		ChainSelector:      tonSelector,
		RouterRef: &datastore.AddressRef{
			Address:       tonChain.WalletAddress.String(),
			ChainSelector: tonSelector,
		},
		ExistingDataStore: env.DataStore,
	}
	poolOut, err := operations.ExecuteSequence(b, adapter.DeployTokenPoolForToken(), env.BlockChains, poolInput)
	require.NoError(t, err)
	require.Len(t, poolOut.Output.Addresses, 2)

	poolRef := poolOut.Output.Addresses[0]
	require.Equal(t, datastore.ContractType(bindings.ShortLockReleaseLockboxTokenPool), poolRef.Type)
	require.Equal(t, "test-pool", poolRef.Qualifier)
	lockBoxRef := poolOut.Output.Addresses[1]
	require.Equal(t, datastore.ContractType(bindings.ShortJettonLockBox), lockBoxRef.Type)
	require.Equal(t, "test-pool", lockBoxRef.Qualifier)

	block, err = tonChain.Client.CurrentMasterchainInfo(t.Context())
	require.NoError(t, err)
	poolAddr, err := tonChain.Client.WaitForBlock(block.SeqNo).GetAccount(t.Context(), block, mustParseTONAddr(t, poolRef.Address))
	require.NoError(t, err)
	require.True(t, poolAddr.IsActive, "deployed token pool should be active")

	counterpart, err := adapter.DeriveTokenPoolCounterpart(env, tonSelector, tokenBytes, tokenBytes)
	require.NoError(t, err)
	require.True(t, bytes.Equal(tokenBytes, counterpart))

	rerunOut, err := operations.ExecuteSequence(b, adapter.DeployTokenPoolForToken(), env.BlockChains, poolInput)
	require.NoError(t, err, "re-running the pool deployment should reuse the deployed pool")
	require.Equal(t, poolOut.Output.Addresses, rerunOut.Output.Addresses)

	// MyLocalTon fees are too high for the TokenAdminRegistry, so only the pool is configured.
	remoteSelector := chainselectors.ETHEREUM_TESTNET_SEPOLIA.Selector
	_, err = operations.ExecuteSequence(b, adapter.ConfigureTokenForTransfersSequence(), env.BlockChains, tokensapi.ConfigureTokenForTransfersInput{
		ChainSelector:    tonSelector,
		TokenPoolAddress: poolRef.Address,
		TokenRef:         tokenRef,
		RemoteChains: map[uint64]tokensapi.RemoteChainConfig[[]byte, string]{
			remoteSelector: {
				RemoteToken:    bytes.Repeat([]byte{0x11}, 20),
				RemotePool:     bytes.Repeat([]byte{0x22}, 20),
				RemoteDecimals: 18,
				OutboundRateLimits: []tokensapi.RateLimitConfig{
					{RateLimit: tokensapi.RateLimiterConfigFloatInput{IsEnabled: true, Capacity: 100, Rate: 10}},
					{FastFinality: true, RateLimit: tokensapi.RateLimiterConfigFloatInput{IsEnabled: true, Capacity: 5, Rate: 1}},
				},
				InboundRateLimits: []tokensapi.RateLimitConfig{
					{RateLimit: tokensapi.RateLimiterConfigFloatInput{IsEnabled: true, Capacity: 100, Rate: 10}},
				},
			},
		},
		SkipTokenAdminRegistrySetup: true,
		ExistingDataStore:           env.DataStore,
	})
	require.NoError(t, err)

	reader, ok := adapter.(tokensapi.RateLimitReaderAdapter)
	require.True(t, ok, "expected the TON token adapter to read on-chain rate limits")
	limits, err := reader.GetOnchainRateLimits(b, env.BlockChains, env.DataStore, tonSelector, poolRef, tokenRef, remoteSelector, false)
	require.NoError(t, err)
	require.True(t, limits.Outbound.IsEnabled)
	require.Equal(t, "100000000000", limits.Outbound.Capacity.String())
	require.Equal(t, "10000000000", limits.Outbound.Rate.String())
	require.True(t, limits.Inbound.IsEnabled)
	require.Equal(t, "110000000000", limits.Inbound.Capacity.String(), "inbound gets 10% headroom")
	fastLimits, err := reader.GetOnchainRateLimits(b, env.BlockChains, env.DataStore, tonSelector, poolRef, tokenRef, remoteSelector, true)
	require.NoError(t, err)
	require.True(t, fastLimits.Outbound.IsEnabled)
	require.Equal(t, "5000000000", fastLimits.Outbound.Capacity.String())
	require.False(t, fastLimits.Inbound.IsEnabled)

	// The deployer administers the lockbox, so the deposit grants it OPERATOR_ROLE temporarily.
	deposit := big.NewInt(100_000_000_000)
	_, err = operations.ExecuteSequence(b, tonsequences.AddLockBoxLiquidity, env.BlockChains, tonsequences.AddLockBoxLiquidityInput{
		ChainSelector:     tonSelector,
		TokenPoolAddress:  poolRef.Address,
		Amount:            deposit,
		ExistingDataStore: env.DataStore,
	})
	require.NoError(t, err)

	ctx := t.Context()
	lockBoxAddr := mustParseTONAddr(t, lockBoxRef.Address)
	lockBoxWallet, err := tontvm.CallGetterLatest(ctx, tonChain.Client, mustParseTONAddr(t, tokenRef.Address), minter.GetWalletAddress, lockBoxAddr)
	require.NoError(t, err)
	lockBoxBalance, err := tontvm.CallGetterLatest(ctx, tonChain.Client, lockBoxWallet, jettonwallet.GetWalletData)
	require.NoError(t, err)
	require.Equal(t, deposit.String(), lockBoxBalance.String())
	isOperator, err := tontvm.CallGetterLatest(ctx, tonChain.Client, lockBoxAddr, lockbox.GetHasRole,
		lockbox.HasRoleArgs{Role: new(big.Int).SetUint64(lockbox.OperatorRole), Account: tonChain.WalletAddress})
	require.NoError(t, err)
	require.False(t, isOperator, "the temporary OPERATOR_ROLE should be revoked after the deposit")
}

// TestTonTokenAdapterConfigureTokenForTransfers exercises the full
// deploy-jetton → deploy-pool → register-with-TokenAdminRegistry flow. It requires
// the standalone TokenAdminRegistry, so CCIP contracts are deployed first.
func TestTonTokenAdapterConfigureTokenForTransfers(t *testing.T) {
	// MyLocalTon's genesis gas and forward prices are ~15x mainnet, so the
	// TokenAdminRegistry's mainnet-sized fixed message values run out of gas.
	t.Skip("TODO: re-enable once the local network uses mainnet-like fees")
	t.Parallel()

	lggr := logger.Test(t)
	env, err := devenv.NewTestEnvironmentBuilder(lggr).WithTON().Build(t)
	require.NoError(t, err)

	tonSelector := env.BlockChains.ListChainSelectors(chain.WithFamily(chainselectors.FamilyTon))[0]
	tonChain := env.BlockChains.TonChains()[tonSelector]

	contractID, err := tonops.RandomUint32()
	require.NoError(t, err)
	cs := commonchangeset.Configure(
		tonops.DeployCCIPContracts{},
		tonops.DeployChainContractsConfig(t, env, tonSelector, deployutils.ContractsVersionLocal, contractID),
	)
	env, _, err = commonchangeset.ApplyChangesets(t, env, []commonchangeset.ConfiguredChangeSet{cs})
	require.NoError(t, err, "failed to deploy ccip")

	adapter, ok := tokensapi.GetTokenAdapterRegistry().GetTokenAdapter(chainselectors.FamilyTon, semver.MustParse("1.6.0"))
	require.True(t, ok, "expected TON token adapter to be registered")

	b := env.OperationsBundle

	tokenOut, err := operations.ExecuteSequence(b, adapter.DeployToken(), env.BlockChains, tokensapi.DeployTokenInput{
		Name:              "Test Token",
		Symbol:            "TST",
		Decimals:          9,
		ExternalAdmin:     tonChain.WalletAddress.String(),
		CCIPAdmin:         tonChain.WalletAddress.String(),
		Type:              bindings.ShortJettonMinter,
		ChainSelector:     tonSelector,
		ExistingDataStore: env.DataStore,
	})
	require.NoError(t, err)
	require.Len(t, tokenOut.Output.Addresses, 1)

	tokenRef := tokenOut.Output.Addresses[0]
	tokenRef.Qualifier = "test-token"

	poolOut, err := operations.ExecuteSequence(b, adapter.DeployTokenPoolForToken(), env.BlockChains, tokensapi.DeployTokenPoolInput{
		TokenRef: &datastore.AddressRef{
			Address:       tokenRef.Address,
			ChainSelector: tokenRef.ChainSelector,
			Type:          tokenRef.Type,
			Version:       tokenRef.Version,
			Qualifier:     tokenRef.Qualifier,
		},
		TokenPoolQualifier: "test-pool",
		PoolType:           bindings.ShortLockReleaseLockboxTokenPool,
		TokenPoolVersion:   semver.MustParse("1.6.0"),
		ChainSelector:      tonSelector,
		ExistingDataStore:  env.DataStore,
	})
	require.NoError(t, err)
	require.Len(t, poolOut.Output.Addresses, 2)
	poolRef := poolOut.Output.Addresses[0]

	_, err = operations.ExecuteSequence(b, adapter.ConfigureTokenForTransfersSequence(), env.BlockChains, tokensapi.ConfigureTokenForTransfersInput{
		ChainSelector:     tonSelector,
		TokenPoolAddress:  poolRef.Address,
		TokenRef:          tokenRef,
		ExistingDataStore: env.DataStore,
	})
	require.NoError(t, err, "expected ConfigureTokenForTransfersSequence to succeed against on-chain TokenAdminRegistry")
}

func mustParseTONAddr(t *testing.T, raw string) *address.Address {
	t.Helper()

	addr, err := address.ParseAddr(raw)
	require.NoError(t, err)
	return addr
}
