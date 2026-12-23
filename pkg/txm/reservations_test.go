package txm

import (
	"math/big"
	"testing"
	"time"

	"github.com/stretchr/testify/require"
)

func TestBalanceReservations(t *testing.T) {
	now := time.Now()
	retention := 5 * time.Minute
	balance := big.NewInt(100)
	amount := big.NewInt(60)

	t.Run("processed transaction counts against snapshots that don't reflect it", func(t *testing.T) {
		r := newBalanceReservations(retention)
		tx := &Tx{}
		require.NoError(t, r.reserve(tx, balance, 10, amount, false, now))
		r.processed(tx, 11)
		r.broadcastEnded(tx, false, now)

		require.ErrorContains(t, r.reserve(&Tx{}, balance, 10, amount, false, now), "insufficient balance")
		require.NoError(t, r.reserve(&Tx{}, big.NewInt(100-60), 11, big.NewInt(40), false, now))
		// a lagging node's snapshot, read after an up-to-date one, still doesn't reflect it
		require.ErrorContains(t, r.reserve(&Tx{}, balance, 10, amount, false, now), "insufficient balance")
	})

	t.Run("retention ends after the broadcast", func(t *testing.T) {
		r := newBalanceReservations(retention)
		tx := &Tx{}
		require.NoError(t, r.reserve(tx, balance, 10, amount, false, now))
		r.processed(tx, 11)
		r.broadcastEnded(tx, false, now)

		require.NoError(t, r.reserve(&Tx{}, balance, 11, amount, false, now.Add(retention+time.Second)))
		require.Len(t, r.byTx, 1)
	})

	t.Run("unknown outcome is counted until retention ends", func(t *testing.T) {
		r := newBalanceReservations(retention)
		tx := &Tx{}
		require.NoError(t, r.reserve(tx, balance, 10, amount, false, now))
		r.broadcastEnded(tx, true, now)

		require.ErrorContains(t, r.reserve(&Tx{}, balance, 20, amount, false, now.Add(retention)), "insufficient balance")
		require.NoError(t, r.reserve(&Tx{}, balance, 20, amount, false, now.Add(retention+time.Second)))
	})

	t.Run("failed broadcast releases its reservation", func(t *testing.T) {
		r := newBalanceReservations(retention)
		tx := &Tx{}
		require.NoError(t, r.reserve(tx, balance, 10, amount, false, now))
		r.broadcastEnded(tx, false, now)
		require.Empty(t, r.byTx)
	})

	t.Run("carry all is admitted alone", func(t *testing.T) {
		r := newBalanceReservations(retention)
		carryAll := &Tx{}
		require.NoError(t, r.reserve(carryAll, balance, 10, big.NewInt(1), true, now))
		require.ErrorContains(t, r.reserve(&Tx{}, balance, 10, big.NewInt(1), false, now), "carries the whole remaining balance")

		// a balance topped up while it is queued is still drained by it
		require.ErrorContains(t, r.reserve(&Tx{}, big.NewInt(1000), 10, big.NewInt(1), false, now), "carries the whole remaining balance")

		// it stays a barrier while its outcome is unknown
		r.broadcastEnded(carryAll, true, now)
		require.ErrorContains(t, r.reserve(&Tx{}, balance, 10, big.NewInt(1), false, now), "carries the whole remaining balance")

		r.release(carryAll)
		queued := &Tx{}
		require.NoError(t, r.reserve(queued, balance, 10, big.NewInt(1), false, now))
		require.ErrorContains(t, r.reserve(&Tx{}, balance, 10, big.NewInt(1), true, now), "while 1 queued transactions")
	})

	t.Run("snapshot older than an evicted reservation is rejected", func(t *testing.T) {
		r := newBalanceReservations(retention)
		tx := &Tx{}
		require.NoError(t, r.reserve(tx, balance, 10, amount, false, now))
		r.processed(tx, 11)
		r.broadcastEnded(tx, false, now)

		later := now.Add(retention + time.Second)
		require.ErrorContains(t, r.reserve(&Tx{}, balance, 10, amount, false, later), "stale account snapshot")
		require.NoError(t, r.reserve(&Tx{}, big.NewInt(100-60), 11, big.NewInt(40), false, later))
	})
}
