package sequences

import (
	"context"
	"crypto/ed25519"
	"testing"

	"github.com/stretchr/testify/require"
	"github.com/xssnick/tonutils-go/address"
	"github.com/xssnick/tonutils-go/ton/wallet"

	"github.com/smartcontractkit/chainlink-common/pkg/logger"

	cldf_ton "github.com/smartcontractkit/chainlink-deployments-framework/chain/ton"
	"github.com/smartcontractkit/chainlink-deployments-framework/operations"

	"github.com/smartcontractkit/chainlink-ton/deployment/pkg/dep"
	"github.com/smartcontractkit/chainlink-ton/pkg/ccip/bindings/tokenpool"
)

func newTestTokenTx(t *testing.T) *tokenTx {
	t.Helper()
	lggr, err := logger.New()
	require.NoError(t, err)
	b := operations.NewBundle(func() context.Context { return t.Context() }, lggr, operations.NewMemoryReporter())

	_, key, err := ed25519.GenerateKey(nil)
	require.NoError(t, err)
	w, err := wallet.FromPrivateKey(nil, key, wallet.V4R2)
	require.NoError(t, err)

	chain := cldf_ton.Chain{Wallet: w, WalletAddress: w.WalletAddress()}
	chain.Selector = 13879075125137744094
	dp, err := dep.NewDependencyProvider(dep.Provide(chain))
	require.NoError(t, err)

	return &tokenTx{
		b:        b,
		chain:    chain,
		dp:       dp,
		timelock: address.MustParseAddr("EQAvDfWFG0oYX19jwNDNBBL1rKNT9XfaGP9HyTb5nb2Eml6y"),
	}
}

func TestTokenTxExecute(t *testing.T) {
	pool := address.MustParseAddr("EQCD39VS5jcptHL8vMjEXrzGaRcCVYto7HUn4bpAOg8xqB2N")
	msg := poolMessage(pool, tokenpool.SetRateLimitConfig{})

	t.Run("timelock authority is planned", func(t *testing.T) {
		tx := newTestTokenTx(t)
		sent, err := tx.execute(tx.timelock, "test", poolMetadata, msg, msg)
		require.NoError(t, err)
		require.False(t, sent)
		require.Len(t, tx.batchOps, 1)
		require.Len(t, tx.batchOps[0].Transactions, 2)
		require.Equal(t, pool.String(), tx.batchOps[0].Transactions[0].To)
	})

	t.Run("unknown authority is rejected", func(t *testing.T) {
		tx := newTestTokenTx(t)
		_, err := tx.execute(pool, "test", poolMetadata, msg)
		require.ErrorContains(t, err, "neither the deployer")
		require.Empty(t, tx.batchOps)
	})

	t.Run("no timelock means nothing can be planned", func(t *testing.T) {
		tx := newTestTokenTx(t)
		timelock := tx.timelock
		tx.timelock = nil
		_, err := tx.execute(timelock, "test", poolMetadata, msg)
		require.Error(t, err)
		require.False(t, tx.canAct(timelock))
		require.True(t, tx.canAct(tx.deployer()))
	})
}
