package txm

import (
	"context"
	"testing"
	"time"

	"github.com/stretchr/testify/require"
	"github.com/xssnick/tonutils-go/tlb"
	"github.com/xssnick/tonutils-go/tvm/cell"

	"github.com/smartcontractkit/chainlink-common/pkg/config"
	"github.com/smartcontractkit/chainlink-common/pkg/logger"

	"github.com/smartcontractkit/chainlink-ton/pkg/ton/tracetracking"
	"github.com/smartcontractkit/chainlink-ton/pkg/ton/tracetracking/tracetest"
)

func TestCheckUnconfirmed_FinalizesOnlyCompleteTraces(t *testing.T) {
	var (
		wallet   = tracetest.Addr(1)
		contract = tracetest.Addr(2)
		other    = tracetest.Addr(3)
	)

	// wallet -> contract -> other -> contract, with the last message not received yet.
	chain := tracetest.NewChain(t)
	in := chain.Send(wallet, contract, tracetest.Body(1))
	rootTx := chain.Receive(in, tracetest.Out{Dst: other, Body: tracetest.Body(2)})
	otherTx := chain.Receive(rootTx.Out[0], tracetest.Out{Dst: contract, Body: tracetest.Body(3)})
	root, err := tracetracking.MapToReceivedMessage(rootTx.Transaction)
	require.NoError(t, err)

	cfg := DefaultConfigSet
	cfg.TraceTimeout = config.MustNewDuration(200 * time.Millisecond)
	cfg.EnableTraceLogging = new(false)
	clientProvider := func(context.Context) (tracetracking.SignedAPIClient, error) {
		return tracetracking.SignedAPIClient{Client: chain}, nil
	}
	txm, err := New(logger.Test(t), "test", nil, clientProvider, cfg)
	require.NoError(t, err)

	store := txm.accountStore.GetTxStore(wallet.String())
	expiration := time.Now().Add(time.Hour)
	require.NoError(t, store.AddUnconfirmed(root.LamportTime, uint64(expiration.UnixMilli()), &Tx{
		Expiration:      expiration,
		ReceivedMessage: root,
	}))

	requireStatus := func(want tracetracking.MsgStatus) {
		t.Helper()
		status, _, _, _, found := store.GetTxState(root.LamportTime)
		require.True(t, found)
		require.Equal(t, want, status)
	}

	// The first pass times out waiting for the last message, and the next one finds the trace still
	// incomplete: the transaction stays unconfirmed through both.
	txm.checkUnconfirmed(t.Context())
	requireStatus(tracetracking.Cascading)
	txm.checkUnconfirmed(t.Context())
	requireStatus(tracetracking.Cascading)

	// Once the last message is received, the trace completes and the transaction is finalized.
	chain.Receive(otherTx.Out[0])
	txm.checkUnconfirmed(t.Context())
	requireStatus(tracetracking.Finalized)
	_, succeeded, _, _, _ := store.GetTxState(root.LamportTime)
	require.True(t, succeeded)

	// The finalization timestamp is recorded in Unix milliseconds: a zero or seconds-based value
	// would look far older than the retention, so this cleanup would drop the status right away.
	finalizedLTs, _ := txm.accountStore.CleanupAll(
		uint64(time.Now().UnixMilli()),
		durationToMillis(cfg.FinalizedTxRetention.Duration()),
	)
	require.Empty(t, finalizedLTs)
	requireStatus(tracetracking.Finalized)
}

func TestCheckUnconfirmed_WalletSkippedSendFails(t *testing.T) {
	wallet, contract := tracetest.Addr(1), tracetest.Addr(2)
	skipAction := func(tx tracetest.Tx) {
		d := tx.Description.(tlb.TransactionDescriptionOrdinary)
		d.ActionPhase = &tlb.ActionPhase{Success: true, SkippedActions: 1}
		tx.Description = d
	}

	for _, tc := range []struct {
		name string
		// trace records the wallet transaction processing the broadcast and returns it
		trace func(chain *tracetest.Chain) tracetest.Tx
		// edit is applied to the wallet transaction once mapped
		edit      func(m *tracetracking.ReceivedMessage)
		stateInit bool
		succeeded bool
	}{
		{
			name: "send succeeded",
			trace: func(chain *tracetest.Chain) tracetest.Tx {
				root := chain.Receive(chain.Send(contract, wallet, tracetest.Body(1)), tracetest.Out{Dst: contract, Body: tracetest.Body(2)})
				chain.Receive(root.Out[0])
				return root
			},
			succeeded: true,
		},
		{
			name: "skipped action",
			trace: func(chain *tracetest.Chain) tracetest.Tx {
				root := chain.Receive(chain.Send(contract, wallet, tracetest.Body(1)))
				skipAction(root)
				return root
			},
		},
		{
			name: "no message sent",
			trace: func(chain *tracetest.Chain) tracetest.Tx {
				root := chain.Receive(chain.Send(contract, wallet, tracetest.Body(1)), tracetest.Out{Dst: contract, Body: tracetest.Body(2)})
				chain.Receive(root.Out[0])
				return root
			},
			edit: func(m *tracetracking.ReceivedMessage) { m.OutgoingInternalSentMessages = nil },
		},
		{
			name: "dispatch skipped action",
			trace: func(chain *tracetest.Chain) tracetest.Tx {
				root := chain.Receive(chain.Send(contract, wallet, tracetest.Body(1)), tracetest.Out{Dst: wallet, Body: tracetest.Body(2)})
				skipAction(chain.Receive(root.Out[0]))
				return root
			},
			edit:      func(m *tracetracking.ReceivedMessage) { m.ExternalMsg = &tlb.ExternalMessageIn{DstAddr: wallet} },
			stateInit: true,
		},
		{
			name: "transfer to the wallet itself",
			trace: func(chain *tracetest.Chain) tracetest.Tx {
				root := chain.Receive(chain.Send(contract, wallet, tracetest.Body(1)), tracetest.Out{Dst: wallet, Body: tracetest.Body(2)})
				chain.Receive(root.Out[0])
				return root
			},
			edit:      func(m *tracetracking.ReceivedMessage) { m.ExternalMsg = &tlb.ExternalMessageIn{DstAddr: wallet} },
			succeeded: true,
		},
	} {
		t.Run(tc.name, func(t *testing.T) {
			chain := tracetest.NewChain(t)
			rootTx := tc.trace(chain)
			root, err := tracetracking.MapToReceivedMessage(rootTx.Transaction)
			require.NoError(t, err)
			if tc.edit != nil {
				tc.edit(&root)
			}

			cfg := DefaultConfigSet
			cfg.EnableTraceLogging = new(false)
			txm, err := New(logger.Test(t), "test", nil, func(context.Context) (tracetracking.SignedAPIClient, error) {
				return tracetracking.SignedAPIClient{Client: chain}, nil
			}, cfg)
			require.NoError(t, err)

			store := txm.accountStore.GetTxStore(wallet.String())
			expiration := time.Now().Add(time.Hour)
			tx := &Tx{Expiration: expiration, ReceivedMessage: root}
			if tc.stateInit {
				tx.StateInit = cell.BeginCell().EndCell()
			}
			require.NoError(t, store.AddUnconfirmed(root.LamportTime, uint64(expiration.UnixMilli()), tx))

			txm.checkUnconfirmed(t.Context())

			status, succeeded, exitCode, _, found := store.GetTxState(root.LamportTime)
			require.True(t, found)
			require.Equal(t, tracetracking.Finalized, status)
			require.Equal(t, tc.succeeded, succeeded)
			if !tc.succeeded {
				require.Equal(t, exitCodeActionSkipped, exitCode)
			}
		})
	}
}
