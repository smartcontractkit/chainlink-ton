package txm

import (
	"context"
	"sync/atomic"
	"testing"
	"time"

	"github.com/prometheus/client_golang/prometheus"
	"github.com/stretchr/testify/require"
	"go.uber.org/zap/zapcore"

	"github.com/smartcontractkit/chainlink-common/pkg/config"
	"github.com/smartcontractkit/chainlink-common/pkg/logger"

	"github.com/smartcontractkit/chainlink-ton/pkg/ton/tracetracking"
	"github.com/smartcontractkit/chainlink-ton/pkg/ton/tracetracking/tracetest"
)

func TestConfirmLoopRecoversFromPanic(t *testing.T) {
	wallet, contract := tracetest.Addr(1), tracetest.Addr(2)
	chain := tracetest.NewChain(t)
	rootTx := chain.Receive(chain.Send(wallet, contract, tracetest.Body(1)))
	root, err := tracetracking.MapToReceivedMessage(rootTx.Transaction)
	require.NoError(t, err)

	var calls atomic.Int32
	clientProvider := func(context.Context) (tracetracking.SignedAPIClient, error) {
		if calls.Add(1) == 1 {
			panic("injected panic")
		}
		return tracetracking.SignedAPIClient{Client: chain}, nil
	}

	cfg := DefaultConfigSet
	cfg.ConfirmPollInterval = config.MustNewDuration(10 * time.Millisecond)
	chainID := t.Name()
	lggr, logs := logger.TestObserved(t, zapcore.ErrorLevel)
	tm, err := New(lggr, chainID, nil, clientProvider, cfg)
	require.NoError(t, err)

	store := tm.accountStore.GetTxStore(wallet.String())
	expiration := time.Now().Add(time.Hour)
	require.NoError(t, store.AddUnconfirmed(root.LamportTime, uint64(expiration.UnixMilli()), &Tx{
		Expiration:      expiration,
		ReceivedMessage: root,
	}))

	panicsBefore := loopPanicCount(t, chainID, "confirm")
	require.NoError(t, tm.Start(t.Context()))
	t.Cleanup(func() { require.NoError(t, tm.Close()) })

	require.Eventually(t, func() bool {
		status, _, _, _, found := store.GetTxState(root.LamportTime)
		return found && status == tracetracking.Finalized
	}, 5*time.Second, 10*time.Millisecond, "confirm loop must keep running after a panic")

	panicLogs := logs.FilterMessage("recovered from panic in TXM loop iteration").All()
	require.Len(t, panicLogs, 1)
	fields := panicLogs[0].ContextMap()
	require.Equal(t, "confirm", fields["loop"])
	require.Equal(t, "injected panic", fields["panic"])
	require.Contains(t, fields["stack"], "runIteration")
	require.InDelta(t, panicsBefore+1, loopPanicCount(t, chainID, "confirm"), 0)
}

func TestRunIterationRecoversFromPanic(t *testing.T) {
	lggr, logs := logger.TestObserved(t, zapcore.ErrorLevel)
	chainID := t.Name()
	tm, err := New(lggr, chainID, nil, nil, DefaultConfigSet)
	require.NoError(t, err)

	for _, loop := range []string{"broadcast", "cleanup"} {
		before := loopPanicCount(t, chainID, loop)
		require.NotPanics(t, func() {
			tm.runIteration(t.Context(), loop, func() { panic(loop) })
		})
		require.InDelta(t, before+1, loopPanicCount(t, chainID, loop), 0)
	}
	require.Equal(t, 2, logs.FilterMessage("recovered from panic in TXM loop iteration").Len())

	ran := false
	tm.runIteration(t.Context(), "cleanup", func() { ran = true })
	require.True(t, ran)
	require.Equal(t, 2, logs.FilterMessage("recovered from panic in TXM loop iteration").Len())
}

func loopPanicCount(t *testing.T, chainID, loop string) float64 {
	t.Helper()
	families, err := prometheus.DefaultGatherer.Gather()
	require.NoError(t, err)
	for _, family := range families {
		if family.GetName() != "ton_txm_loop_panic" {
			continue
		}
		for _, m := range family.GetMetric() {
			labels := map[string]string{}
			for _, l := range m.GetLabel() {
				labels[l.GetName()] = l.GetValue()
			}
			if labels["chainID"] == chainID && labels["loop"] == loop {
				return m.GetCounter().GetValue()
			}
		}
	}
	return 0
}
