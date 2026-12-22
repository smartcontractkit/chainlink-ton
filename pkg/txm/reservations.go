package txm

import (
	"errors"
	"fmt"
	"math/big"
	"sync"
	"time"

	"github.com/xssnick/tonutils-go/tlb"
)

// balanceReservations tracks the wallet balance committed to transactions that an account
// snapshot may not reflect yet, so that Enqueue checks each request against what is left.
//
// A processed transaction's reservation is not counted against a snapshot that reflects the wallet
// transaction that processed it (its LT is at most the snapshot's last transaction LT). Snapshots
// come from different nodes, and a lagging one may not reflect it, so the reservation is kept for
// retention after the broadcast ends. A reservation whose broadcast outcome is unknown is counted
// for retention too. A failed broadcast drops its reservation.
//
// A carry-all transaction drains whatever balance the wallet has when it executes, so it is only
// admitted alone: no other reservation can be counted alongside it.
type balanceReservations struct {
	mu        sync.Mutex
	byTx      map[*Tx]*reservation
	retention time.Duration
	// evictedLT is the highest processedLT of the reservations dropped after retention. A snapshot
	// older than it may not reflect them, so it is rejected.
	evictedLT uint64
}

type reservation struct {
	amount   *big.Int // nanotons
	carryAll bool
	// processedLT is the LT of the wallet transaction that processed the tx, 0 until known.
	processedLT uint64
	// endedAt is when the broadcast ended with the tx processed or with an unknown outcome.
	endedAt time.Time
}

func newBalanceReservations(retention time.Duration) *balanceReservations {
	return &balanceReservations{byTx: map[*Tx]*reservation{}, retention: retention}
}

// reserve reserves amount for tx if the balance of the account snapshot, less the reservations
// it doesn't reflect, covers it. With carryAll, the wallet sends its whole remaining balance, so
// everything left is reserved.
func (r *balanceReservations) reserve(tx *Tx, balance *big.Int, lastTxLT uint64, amount *big.Int, carryAll bool, now time.Time) error {
	r.mu.Lock()
	defer r.mu.Unlock()

	reserved := new(big.Int)
	counted, carryAllQueued := 0, false
	for k, res := range r.byTx {
		switch {
		case !res.endedAt.IsZero() && now.Sub(res.endedAt) > r.retention:
			r.evictedLT = max(r.evictedLT, res.processedLT)
			delete(r.byTx, k)
		case res.processedLT != 0 && res.processedLT <= lastTxLT:
			// the snapshot reflects it
		default:
			reserved.Add(reserved, res.amount)
			counted++
			carryAllQueued = carryAllQueued || res.carryAll
		}
	}

	if lastTxLT < r.evictedLT {
		return fmt.Errorf("stale account snapshot: last transaction LT %d, transactions up to LT %d were already sent", lastTxLT, r.evictedLT)
	}
	if carryAllQueued {
		return errors.New("a queued transaction carries the whole remaining balance")
	}
	if carryAll && counted > 0 {
		return fmt.Errorf("cannot carry the whole remaining balance while %d queued transactions reserve part of it", counted)
	}

	available := new(big.Int).Sub(balance, reserved)
	if available.Cmp(amount) < 0 {
		return fmt.Errorf("insufficient balance for transmission: have %s, of which %s reserved by queued transactions, need %s",
			tlb.FromNanoTON(balance), tlb.FromNanoTON(reserved), tlb.FromNanoTON(amount))
	}
	if carryAll {
		amount = available
	}
	r.byTx[tx] = &reservation{amount: new(big.Int).Set(amount), carryAll: carryAll}
	return nil
}

// processed records the LT of the wallet transaction that processed tx.
func (r *balanceReservations) processed(tx *Tx, lt uint64) {
	r.mu.Lock()
	defer r.mu.Unlock()
	if res, ok := r.byTx[tx]; ok {
		res.processedLT = lt
	}
}

// broadcastEnded drops tx's reservation if the broadcast failed, and otherwise starts its
// retention.
func (r *balanceReservations) broadcastEnded(tx *Tx, outcomeUnknown bool, now time.Time) {
	r.mu.Lock()
	defer r.mu.Unlock()
	res, ok := r.byTx[tx]
	switch {
	case !ok:
	case res.processedLT != 0 || outcomeUnknown:
		res.endedAt = now
	default:
		delete(r.byTx, tx)
	}
}

func (r *balanceReservations) release(tx *Tx) {
	r.mu.Lock()
	defer r.mu.Unlock()
	delete(r.byTx, tx)
}
