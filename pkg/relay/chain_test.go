package relay

import (
	"crypto/ed25519"
	"fmt"
	"testing"

	"github.com/stretchr/testify/require"
	"github.com/xssnick/tonutils-go/ton/wallet"

	"github.com/smartcontractkit/chainlink-common/pkg/logger"

	"github.com/smartcontractkit/chainlink-ton/pkg/relay/testutils"
	tonconfig "github.com/smartcontractkit/chainlink-ton/pkg/ton/config"
)

func newTestKeystore(t *testing.T, keys int) *testutils.TestKeystore {
	ks := testutils.NewTestKeystore(t)
	for range keys {
		_, priv, err := ed25519.GenerateKey(nil)
		require.NoError(t, err)
		ks.AddKey(priv)
	}
	return ks
}

func TestChainStartRequiresExactlyOneKey(t *testing.T) {
	for _, keys := range []int{0, 2} {
		t.Run(fmt.Sprintf("%d keys", keys), func(t *testing.T) {
			c := &chain{id: "-239", lggr: logger.Test(t), ks: newTestKeystore(t, keys)}
			require.ErrorContains(t, c.Start(t.Context()), fmt.Sprintf("keystore must hold exactly one TON key, found %d", keys))
			require.Error(t, c.StateMachine.Ready())
		})
	}
}

func TestGetSignerWallet(t *testing.T) {
	c := &chain{}

	t.Run("one key", func(t *testing.T) {
		ks := newTestKeystore(t, 1)
		w, err := c.GetSignerWallet(t.Context(), nil, ks)
		require.NoError(t, err)

		for _, priv := range ks.Keys {
			want, err := wallet.FromPrivateKeyWithOptions(priv, tonconfig.WalletVersion)
			require.NoError(t, err)
			require.Equal(t, want.WalletAddress().String(), w.WalletAddress().String())
		}
	})

	t.Run("two keys", func(t *testing.T) {
		_, err := c.GetSignerWallet(t.Context(), nil, newTestKeystore(t, 2))
		require.ErrorContains(t, err, "keystore must hold exactly one TON key, found 2")
	})
}
