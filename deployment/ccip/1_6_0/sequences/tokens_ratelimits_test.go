package sequences

import (
	"math/big"
	"testing"

	"github.com/stretchr/testify/require"

	tokensapi "github.com/smartcontractkit/chainlink-ccip/deployment/tokens"

	"github.com/smartcontractkit/chainlink-ton/cciplib/ton/tlbe"
	"github.com/smartcontractkit/chainlink-ton/pkg/ccip/bindings/tokenpool"
)

func TestRemoteChainRateLimits(t *testing.T) {
	const remote = uint64(42)

	t.Run("no buckets", func(t *testing.T) {
		require.Empty(t, remoteChainRateLimits(remote, tokensapi.RemoteChainConfig[[]byte, string]{}, 9, nil))
	})

	t.Run("default and fast finality buckets", func(t *testing.T) {
		rc := tokensapi.RemoteChainConfig[[]byte, string]{
			OutboundRateLimiterConfig: &tokensapi.RateLimiterConfigFloatInput{IsEnabled: true, Capacity: 100, Rate: 10},
			InboundRateLimits: []tokensapi.RateLimitConfig{
				{RateLimit: tokensapi.RateLimiterConfigFloatInput{IsEnabled: true, Capacity: 100, Rate: 10}},
			},
			OutboundRateLimits: []tokensapi.RateLimitConfig{
				{FastFinality: true, RateLimit: tokensapi.RateLimiterConfigFloatInput{IsEnabled: true, Capacity: 5, Rate: 1}},
			},
			RemoteDecimals: 18,
		}
		got := remoteChainRateLimits(remote, rc, 9, nil)
		require.Len(t, got, 2)

		def := got[0]
		require.False(t, def.FastFinality)
		require.Equal(t, remote, def.RemoteChainSelector)
		require.True(t, def.OutboundRateLimiterConfig.IsEnabled)
		require.Equal(t, "100000000000", def.OutboundRateLimiterConfig.Capacity.String())
		require.Equal(t, "10000000000", def.OutboundRateLimiterConfig.Rate.String())
		// Inbound is scaled by local decimals with the 10% headroom.
		require.Equal(t, "110000000000", def.InboundRateLimiterConfig.Capacity.String())

		fast := got[1]
		require.True(t, fast.FastFinality)
		require.Equal(t, "5000000000", fast.OutboundRateLimiterConfig.Capacity.String())
		require.False(t, fast.InboundRateLimiterConfig.IsEnabled)
	})

	t.Run("unspecified direction keeps the on-chain value", func(t *testing.T) {
		enabledInbound := tokenpool.RateLimiterTokenBucket{
			Tokens:    tlbe.BigUint128{Int: big.NewInt(0)},
			IsEnabled: true,
			Capacity:  tlbe.BigUint128{Int: big.NewInt(7)},
			Rate:      tlbe.BigUint128{Int: big.NewInt(1)},
		}
		disabled := tokenpool.RateLimiterTokenBucket{
			Tokens:   tlbe.BigUint128{Int: big.NewInt(0)},
			Capacity: tlbe.BigUint128{Int: big.NewInt(0)},
			Rate:     tlbe.BigUint128{Int: big.NewInt(0)},
		}
		current := &tokenpool.RemoteChainConfig{
			RateLimiters:             tokenpool.RateLimiterPair{Outbound: disabled, Inbound: enabledInbound},
			FastFinalityRateLimiters: tokenpool.RateLimiterPair{Outbound: disabled, Inbound: disabled},
		}
		rc := tokensapi.RemoteChainConfig[[]byte, string]{
			OutboundRateLimiterConfig: &tokensapi.RateLimiterConfigFloatInput{IsEnabled: true, Capacity: 100, Rate: 10},
		}
		got := remoteChainRateLimits(remote, rc, 9, current)
		require.Len(t, got, 1)
		require.True(t, got[0].OutboundRateLimiterConfig.IsEnabled)
		require.True(t, got[0].InboundRateLimiterConfig.IsEnabled)
		require.Equal(t, "7", got[0].InboundRateLimiterConfig.Capacity.String())
	})
}

func TestRateLimitsMatch(t *testing.T) {
	want := rateLimitConfigArgs(1, false,
		tokensapi.RateLimiterConfig{IsEnabled: true, Capacity: big.NewInt(10), Rate: big.NewInt(1)},
		tokensapi.RateLimiterConfig{},
	)
	bucket := func(enabled bool, capacity, rate int64) tokenpool.RateLimiterTokenBucket {
		return tokenpool.RateLimiterTokenBucket{
			Tokens:    tlbe.BigUint128{Int: big.NewInt(3)},
			IsEnabled: enabled,
			Capacity:  tlbe.BigUint128{Int: big.NewInt(capacity)},
			Rate:      tlbe.BigUint128{Int: big.NewInt(rate)},
		}
	}

	require.True(t, rateLimitsMatch(tokenpool.RateLimiterPair{Outbound: bucket(true, 10, 1), Inbound: bucket(false, 0, 0)}, want))
	require.False(t, rateLimitsMatch(tokenpool.RateLimiterPair{Outbound: bucket(true, 10, 2), Inbound: bucket(false, 0, 0)}, want))
	require.False(t, rateLimitsMatch(tokenpool.RateLimiterPair{Outbound: bucket(true, 10, 1), Inbound: bucket(true, 0, 0)}, want))
}
