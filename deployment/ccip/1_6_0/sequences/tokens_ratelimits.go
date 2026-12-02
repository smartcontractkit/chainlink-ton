package sequences

import (
	"bytes"
	"fmt"
	"math/big"
	"slices"

	"github.com/xssnick/tonutils-go/address"
	"github.com/xssnick/tonutils-go/tlb"

	chainsel "github.com/smartcontractkit/chain-selectors"

	tokensapi "github.com/smartcontractkit/chainlink-ccip/deployment/tokens"
	ccipdutils "github.com/smartcontractkit/chainlink-ccip/deployment/utils"

	"github.com/smartcontractkit/chainlink-ton/cciplib/ton/tlbe"
	opsmcms "github.com/smartcontractkit/chainlink-ton/deployment/pkg/ops/mcms"
	opston "github.com/smartcontractkit/chainlink-ton/deployment/pkg/ops/ton"
	"github.com/smartcontractkit/chainlink-ton/pkg/bindings"
	"github.com/smartcontractkit/chainlink-ton/pkg/ccip/bindings/common"
	"github.com/smartcontractkit/chainlink-ton/pkg/ccip/bindings/tokenpool"
	"github.com/smartcontractkit/chainlink-ton/pkg/ton/codec"
	ton_tvm "github.com/smartcontractkit/chainlink-ton/pkg/ton/tvm"
)

var poolMetadata = opsmcms.OperationMetadata{
	ContractType:     bindings.ShortLockReleaseLockboxTokenPool,
	ContractTypeFull: bindings.TypeLockReleaseLockboxTokenPool,
	Tags:             []string{},
}

var poolAdminMessageValue = tlb.MustFromTON("0.1")

// configureRemoteChains reconciles the pool with the requested remote chains. Missing chains are
// added with their rate limits; configured chains get missing remote pools and the requested rate
// limits. A configured chain whose remote token differs is an error: the pool cannot retarget it.
func configureRemoteChains(
	tx *tokenTx,
	poolAddr *address.Address,
	remoteChains map[uint64]tokensapi.RemoteChainConfig[[]byte, string],
) error {
	if len(remoteChains) == 0 {
		return nil
	}
	ctx := tx.b.GetContext()
	client := tx.chain.Client

	localDecimals, err := ton_tvm.CallGetterLatest(ctx, client, poolAddr, tokenpool.GetTokenDecimals)
	if err != nil {
		return fmt.Errorf("failed to read pool token decimals: %w", err)
	}

	chainsToAdd := common.SnakedCell[tokenpool.ChainUpdate]{}
	rateLimitUpdates := common.SnakedCell[tokenpool.RateLimitConfigArgs]{}
	var addPools []opston.InternalMessage[any]

	selectors := make([]uint64, 0, len(remoteChains))
	for sel := range remoteChains {
		selectors = append(selectors, sel)
	}
	slices.Sort(selectors)

	for _, remoteSelector := range selectors {
		rc := remoteChains[remoteSelector]
		if len(rc.RemoteToken) == 0 {
			return fmt.Errorf("remote token address is empty for remote chain %d", remoteSelector)
		}
		var existing tokenpool.GetRemoteChainConfigResult
		if existing, err = ton_tvm.CallGetterLatest(ctx, client, poolAddr, tokenpool.GetRemoteChainConfig, remoteSelector); err != nil {
			return fmt.Errorf("failed to read remote chain config for %d: %w", remoteSelector, err)
		}
		var current *tokenpool.RemoteChainConfig
		if existing.IsFound {
			current = &existing.Config
		}
		buckets := remoteChainRateLimits(remoteSelector, rc, localDecimals, current)

		if !existing.IsFound {
			var remoteTokenCell *tlbe.Cell[common.CrossChainAddress]
			if remoteTokenCell, err = tlbe.NewCellFrom(common.CrossChainAddress(rc.RemoteToken)); err != nil {
				return fmt.Errorf("failed to build remote token address cell for chain %d: %w", remoteSelector, err)
			}
			remotePools := common.SnakedCell[common.CrossChainAddress]{}
			if len(rc.RemotePool) > 0 {
				remotePools = append(remotePools, common.CrossChainAddress(rc.RemotePool))
			}
			update := tokenpool.ChainUpdate{
				RemoteChainSelector: remoteSelector,
				RemotePoolAddresses: remotePools,
				RemoteTokenAddress:  remoteTokenCell,
				RateLimitConfigs:    disabledRateLimitConfigPair(),
			}
			for _, bucket := range buckets {
				if bucket.FastFinality {
					rateLimitUpdates = append(rateLimitUpdates, bucket)
				} else {
					update.RateLimitConfigs = tokenpool.RateLimitConfigPair{
						Outbound: bucket.OutboundRateLimiterConfig,
						Inbound:  bucket.InboundRateLimiterConfig,
					}
				}
			}
			chainsToAdd = append(chainsToAdd, update)
			continue
		}

		var onchainToken common.CrossChainAddress
		if onchainToken, err = existing.Config.RemoteTokenAddress.ToValue(); err != nil {
			return fmt.Errorf("failed to decode remote token for chain %d: %w", remoteSelector, err)
		}
		if !bytes.Equal(onchainToken, rc.RemoteToken) {
			return fmt.Errorf("remote chain %d is configured with remote token %x, not %x; remove the chain from the pool before retargeting it",
				remoteSelector, []byte(onchainToken), rc.RemoteToken)
		}
		if len(rc.RemotePool) > 0 {
			var pools []common.CrossChainAddress
			if pools, err = ton_tvm.CallGetterLatest(ctx, client, poolAddr, tokenpool.GetRemotePools, remoteSelector); err != nil {
				return fmt.Errorf("failed to read remote pools for chain %d: %w", remoteSelector, err)
			}
			if !slices.ContainsFunc(pools, func(p common.CrossChainAddress) bool { return bytes.Equal(p, rc.RemotePool) }) {
				var queryID uint64
				if queryID, err = ton_tvm.RandomQueryID(); err != nil {
					return err
				}
				addPools = append(addPools, poolMessage(poolAddr, tokenpool.AddRemotePool{
					QueryID:             queryID,
					RemoteChainSelector: remoteSelector,
					RemotePoolAddress:   common.CrossChainAddress(rc.RemotePool),
				}))
			}
		}
		for _, bucket := range buckets {
			current := existing.Config.RateLimiters
			if bucket.FastFinality {
				current = existing.Config.FastFinalityRateLimiters
			}
			if !rateLimitsMatch(current, bucket) {
				rateLimitUpdates = append(rateLimitUpdates, bucket)
			}
		}
	}

	var msgs []opston.InternalMessage[any]
	if len(chainsToAdd) > 0 {
		var queryID uint64
		if queryID, err = ton_tvm.RandomQueryID(); err != nil {
			return err
		}
		msgs = append(msgs, poolMessage(poolAddr, tokenpool.ApplyChainUpdates{
			QueryID:                      queryID,
			RemoteChainSelectorsToRemove: common.SnakedCell[tokenpool.ChainSelector]{},
			ChainsToAdd:                  chainsToAdd,
		}))
	}
	msgs = append(msgs, addPools...)
	if len(rateLimitUpdates) > 0 {
		var queryID uint64
		if queryID, err = ton_tvm.RandomQueryID(); err != nil {
			return err
		}
		msgs = append(msgs, poolMessage(poolAddr, tokenpool.SetRateLimitConfig{QueryID: queryID, Updates: rateLimitUpdates}))
	}
	if len(msgs) == 0 {
		tx.b.Logger.Infow("Pool remote chains already configured", "pool", poolAddr.String())
		return nil
	}

	owner, err := ton_tvm.CallGetterLatest(ctx, client, poolAddr, tokenpool.GetOwner)
	if err != nil {
		return fmt.Errorf("failed to read pool owner: %w", err)
	}
	authority := owner
	if len(chainsToAdd) == 0 && len(addPools) == 0 {
		if authority, err = rateLimitAuthority(tx, poolAddr); err != nil {
			return err
		}
	}
	_, err = tx.execute(authority, fmt.Sprintf("configure remote chains on pool %s", poolAddr), poolMetadata, msgs...)
	return err
}

func setRateLimits(tx *tokenTx, poolAddr *address.Address, buckets []tokenpool.RateLimitConfigArgs, skipIfMissingPermissions bool) error {
	if len(buckets) == 0 {
		return nil
	}
	authority, err := rateLimitAuthority(tx, poolAddr)
	if err != nil {
		return err
	}
	if !tx.canAct(authority) && skipIfMissingPermissions {
		tx.b.Logger.Warnw("Neither the deployer nor the timelock may set rate limits on the pool, skipping", "pool", poolAddr.String())
		return nil
	}
	queryID, err := ton_tvm.RandomQueryID()
	if err != nil {
		return err
	}
	_, err = tx.execute(authority, fmt.Sprintf("set rate limits on pool %s", poolAddr), poolMetadata,
		poolMessage(poolAddr, tokenpool.SetRateLimitConfig{QueryID: queryID, Updates: buckets}))
	return err
}

// rateLimitAuthority prefers an account we control among the pool owner and its rate limit admin.
func rateLimitAuthority(tx *tokenTx, poolAddr *address.Address) (*address.Address, error) {
	ctx := tx.b.GetContext()
	owner, err := ton_tvm.CallGetterLatest(ctx, tx.chain.Client, poolAddr, tokenpool.GetOwner)
	if err != nil {
		return nil, fmt.Errorf("failed to read pool owner: %w", err)
	}
	dynamicConfig, err := ton_tvm.CallGetterLatest(ctx, tx.chain.Client, poolAddr, tokenpool.GetDynamicConfig)
	if err != nil {
		return nil, fmt.Errorf("failed to read pool dynamic config: %w", err)
	}
	admin := dynamicConfig.RateLimitAdmin
	switch {
	case tx.isDeployer(owner) || tx.isDeployer(admin):
		return tx.deployer(), nil
	case tx.isTimelock(owner) || tx.isTimelock(admin):
		return tx.timelock, nil
	default:
		return owner, nil
	}
}

// remoteChainRateLimits converts the requested default and fast-finality buckets to the pool's
// representation. Inbound limits are scaled by local decimals: TON pools account in local units.
// A direction left unspecified keeps its value from current, or is disabled when current is nil.
func remoteChainRateLimits(remoteSelector uint64, rc tokensapi.RemoteChainConfig[[]byte, string], localDecimals uint8, current *tokenpool.RemoteChainConfig) []tokenpool.RateLimitConfigArgs {
	outbounds := rc.GetOutboundRateLimitBuckets()
	inbounds := rc.GetInboundRateLimitBuckets()
	var out []tokenpool.RateLimitConfigArgs
	for _, fastFinality := range []bool{false, true} {
		outbound, okOut := outbounds.BucketForFinality(fastFinality)
		inbound, okIn := inbounds.BucketForFinality(fastFinality)
		if !okOut && !okIn {
			continue
		}
		ob, ib := tokensapi.GenerateTPRLConfigs(outbound.RateLimit, inbound.RateLimit, localDecimals, rc.RemoteDecimals,
			chainsel.FamilyTon, ccipdutils.Version_1_6_0, bindings.ShortLockReleaseLockboxTokenPool)
		if current != nil {
			pair := current.RateLimiters
			if fastFinality {
				pair = current.FastFinalityRateLimiters
			}
			if !okOut {
				ob = fromPoolTokenBucket(pair.Outbound)
			}
			if !okIn {
				ib = fromPoolTokenBucket(pair.Inbound)
			}
		}
		out = append(out, rateLimitConfigArgs(remoteSelector, fastFinality, ob, ib))
	}
	return out
}

func rateLimitConfigArgs(remoteSelector uint64, fastFinality bool, outbound, inbound tokensapi.RateLimiterConfig) tokenpool.RateLimitConfigArgs {
	return tokenpool.RateLimitConfigArgs{
		RemoteChainSelector:       remoteSelector,
		FastFinality:              fastFinality,
		OutboundRateLimiterConfig: toPoolRateLimitConfig(outbound),
		InboundRateLimiterConfig:  toPoolRateLimitConfig(inbound),
	}
}

func toPoolRateLimitConfig(c tokensapi.RateLimiterConfig) tokenpool.RateLimitConfig {
	return tokenpool.RateLimitConfig{
		IsEnabled: c.IsEnabled,
		Capacity:  tlbe.BigUint128{Int: bigOrZero(c.Capacity)},
		Rate:      tlbe.BigUint128{Int: bigOrZero(c.Rate)},
	}
}

func fromPoolTokenBucket(b tokenpool.RateLimiterTokenBucket) tokensapi.RateLimiterConfig {
	return tokensapi.RateLimiterConfig{
		IsEnabled: b.IsEnabled,
		Capacity:  bigOrZero(b.Capacity.Int),
		Rate:      bigOrZero(b.Rate.Int),
	}
}

func rateLimitsMatch(current tokenpool.RateLimiterPair, want tokenpool.RateLimitConfigArgs) bool {
	match := func(b tokenpool.RateLimiterTokenBucket, c tokenpool.RateLimitConfig) bool {
		return b.IsEnabled == c.IsEnabled &&
			bigOrZero(b.Capacity.Int).Cmp(bigOrZero(c.Capacity.Int)) == 0 &&
			bigOrZero(b.Rate.Int).Cmp(bigOrZero(c.Rate.Int)) == 0
	}
	return match(current.Outbound, want.OutboundRateLimiterConfig) && match(current.Inbound, want.InboundRateLimiterConfig)
}

func disabledRateLimitConfigPair() tokenpool.RateLimitConfigPair {
	disabled := toPoolRateLimitConfig(tokensapi.RateLimiterConfig{})
	return tokenpool.RateLimitConfigPair{Outbound: disabled, Inbound: disabled}
}

func poolMessage(poolAddr *address.Address, body any) opston.InternalMessage[any] {
	return opston.InternalMessage[any]{
		Bounce:  true,
		DstAddr: poolAddr,
		Amount:  poolAdminMessageValue,
		Body:    codec.MustWrapMessage[any](bindings.TypeLockReleaseLockboxTokenPool, body),
	}
}

func bigOrZero(v *big.Int) *big.Int {
	if v == nil {
		return big.NewInt(0)
	}
	return v
}
