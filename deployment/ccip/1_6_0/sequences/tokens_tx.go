package sequences

import (
	"context"
	"fmt"

	"github.com/xssnick/tonutils-go/address"

	mcmstypes "github.com/smartcontractkit/mcms/types"

	cldf_ton "github.com/smartcontractkit/chainlink-deployments-framework/chain/ton"
	"github.com/smartcontractkit/chainlink-deployments-framework/datastore"
	cldf "github.com/smartcontractkit/chainlink-deployments-framework/deployment"
	cldf_ops "github.com/smartcontractkit/chainlink-deployments-framework/operations"

	ccipdmcms "github.com/smartcontractkit/chainlink-ccip/deployment/utils/mcms"

	"github.com/smartcontractkit/chainlink-ton/deployment/pkg/dep"
	"github.com/smartcontractkit/chainlink-ton/pkg/bindings"
	opsmcms "github.com/smartcontractkit/chainlink-ton/deployment/pkg/ops/mcms"
	opston "github.com/smartcontractkit/chainlink-ton/deployment/pkg/ops/ton"
	"github.com/smartcontractkit/chainlink-ton/pkg/ton/tracetracking"
)

// tokenTx sends token-adapter messages from the deployer wallet, failing on any failed transaction
// in the resulting trace, or plans them as MCMS batch operations when the timelock holds the
// permission they need.
type tokenTx struct {
	b        cldf_ops.Bundle
	chain    cldf_ton.Chain
	dp       *dep.DependencyProvider
	timelock *address.Address
	batchOps []mcmstypes.BatchOperation
}

func newTokenTx(b cldf_ops.Bundle, chain cldf_ton.Chain, ds datastore.DataStore) (*tokenTx, error) {
	dp, err := dep.NewDependencyProvider(dep.Provide(chain))
	if err != nil {
		return nil, fmt.Errorf("failed to create dependency provider: %w", err)
	}
	return &tokenTx{
		b:        b,
		chain:    chain,
		dp:       dp,
		timelock: lookupTimelock(ds, chain.Selector),
	}, nil
}

// lookupTimelock returns the CLL timelock for the chain, or nil when the datastore has none.
func lookupTimelock(ds datastore.DataStore, selector uint64) *address.Address {
	if ds == nil {
		return nil
	}
	ref, err := (&MCMSReaderAdapter{}).GetTimelockRef(cldf.Environment{DataStore: ds}, selector, ccipdmcms.Input{})
	if err != nil {
		return nil
	}
	addr, err := address.ParseAddr(ref.Address)
	if err != nil {
		return nil
	}
	return addr
}

func (t *tokenTx) deployer() *address.Address {
	return t.chain.Wallet.WalletAddress()
}

func (t *tokenTx) isDeployer(a *address.Address) bool {
	return a != nil && a.Equals(t.deployer())
}

func (t *tokenTx) isTimelock(a *address.Address) bool {
	return a != nil && t.timelock != nil && a.Equals(t.timelock)
}

func (t *tokenTx) canAct(a *address.Address) bool {
	return t.isDeployer(a) || t.isTimelock(a)
}

// execute sends msgs from the deployer when authority is the deployer, or plans them as one batch
// operation for the timelock when authority is the timelock. It returns true when the messages were
// sent (and their trace succeeded).
func (t *tokenTx) execute(authority *address.Address, what string, meta opsmcms.OperationMetadata, msgs ...opston.InternalMessage[any]) (bool, error) {
	switch {
	case t.isDeployer(authority):
		return true, t.send(what, msgs)
	case t.isTimelock(authority):
		return false, t.plan(what, meta, msgs)
	default:
		return false, fmt.Errorf("%s must be sent by %s, which is neither the deployer (%s) nor the timelock (%v)",
			what, authority, t.deployer(), t.timelock)
	}
}

func (t *tokenTx) send(what string, msgs []opston.InternalMessage[any]) error {
	r, err := cldf_ops.ExecuteOperation(t.b, opston.SendMessages, t.dp, opston.SendMessagesInput{Messages: msgs})
	if err != nil {
		return fmt.Errorf("%s: %w", what, err)
	}
	if r.Output.Transaction == nil {
		return fmt.Errorf("%s: no transaction was sent", what)
	}
	tx, err := r.Output.Transaction.ToValue()
	if err != nil {
		return fmt.Errorf("%s: failed to decode transaction: %w", what, err)
	}
	received, err := tracetracking.MapToReceivedMessage(&tx)
	if err != nil {
		return fmt.Errorf("%s: failed to map transaction: %w", what, err)
	}
	ctx, cancel := context.WithTimeout(t.b.GetContext(), opston.DefaultWaitDuration.Duration())
	defer cancel()
	if err = received.WaitForTrace(ctx, t.chain.Client); err != nil {
		return fmt.Errorf("%s: failed to wait for trace: %w", what, err)
	}
	// The boundary skips expected failures such as role notifications to undeployed accounts.
	result, exitCode, err := received.TraceResultWith(bindings.DefaultTraceStopCondition)
	if err != nil {
		return fmt.Errorf("%s: failed to read trace result: %w", what, err)
	}
	if result != tracetracking.ResultSuccess {
		return fmt.Errorf("%s failed: %s, exit code %d (%s)", what, result, exitCode, exitCode.Describe())
	}
	return nil
}

func (t *tokenTx) plan(what string, meta opsmcms.OperationMetadata, msgs []opston.InternalMessage[any]) error {
	r, err := cldf_ops.ExecuteOperation(t.b, opston.SendMessages, t.dp, opston.SendMessagesInput{Messages: msgs, Plan: true})
	if err != nil {
		return fmt.Errorf("%s: failed to plan: %w", what, err)
	}
	metas := make([]opsmcms.OperationMetadata, len(r.Output.Plans))
	for i := range metas {
		metas[i] = meta
	}
	batch, err := opsmcms.RawPlansToBatch(mcmstypes.ChainSelector(t.chain.Selector), r.Output.Plans, metas)
	if err != nil {
		return fmt.Errorf("%s: failed to build batch operation: %w", what, err)
	}
	t.b.Logger.Infow("Planned timelock operation", "what", what, "timelock", t.timelock.String(), "messages", len(msgs))
	t.batchOps = append(t.batchOps, batch)
	return nil
}
