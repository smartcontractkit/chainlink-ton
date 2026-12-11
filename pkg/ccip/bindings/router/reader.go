package router

import (
	"fmt"
	"math/big"

	"github.com/samber/lo"
	"github.com/xssnick/tonutils-go/address"
	"github.com/xssnick/tonutils-go/ton"
	"github.com/xssnick/tonutils-go/tvm/cell"

	"github.com/smartcontractkit/chainlink-ton/cciplib/ccip/bindings/ownable2step"
	"github.com/smartcontractkit/chainlink-ton/cciplib/ton/parser"
	"github.com/smartcontractkit/chainlink-ton/cciplib/ton/tvm"
	"github.com/smartcontractkit/chainlink-ton/pkg/bindings/lib/access/rbac"
)

var GetRMNOwner = ownable2step.MakeGetOwner("rmn")
var GetRMNPendingOwner = ownable2step.MakeGetPendingOwner("rmn")

// Raw AccessControl view of the RMN curse policy. Note that these under-report
// authority: the RMN owner is an implicit bearer of every curse role without
// holding an explicit role entry. Use GetRMNCanCurse / GetRMNCanUncurse to
// answer "may this account curse?".
var (
	GetRMNHasRole    = rbac.MakeGetHasRole("rmn")
	GetRMNRoleAdmin  = rbac.MakeGetRoleAdmin("rmn")
	GetRMNCanCurse   = makeCanGetter("rmn_canCurse")
	GetRMNCanUncurse = makeCanGetter("rmn_canUncurse")
)

func makeCanGetter(name string) tvm.Getter[*address.Address, bool] {
	return tvm.Getter[*address.Address, bool]{
		Name: name,
		Decoder: tvm.NewResultDecoder(func(r *ton.ExecutionResult) (bool, error) {
			v, err := r.Int(0)
			if err != nil {
				return false, fmt.Errorf("failed to parse %s result: %w", name, err)
			}
			return v.Cmp(big.NewInt(0)) != 0, nil
		}),
	}
}

// GetOwner gets the owner of the Router contract
var GetOwner = ownable2step.GetOwner

// GetPendingOwner gets the pending owner of the Router contract
var GetPendingOwner = ownable2step.GetPendingOwner

// GetOnRamp gets the onRamp address for a given destination chain selector
var GetOnRamp = tvm.Getter[uint64, *address.Address]{
	Name: "onRamp",
	Decoder: tvm.NewResultDecoder(func(r *ton.ExecutionResult) (*address.Address, error) {
		onRampSlice, err := r.Slice(0)
		if err != nil {
			return nil, err
		}
		return onRampSlice.LoadAddr()
	}),
}

// GetOffRamp gets the offRamp address for a given source chain selector
var GetOffRamp = tvm.Getter[uint64, *address.Address]{
	Name: "offRamp",
	Decoder: tvm.NewResultDecoder(func(r *ton.ExecutionResult) (*address.Address, error) {
		offRampSlice, err := r.Slice(0)
		if err != nil {
			return nil, err
		}
		return offRampSlice.LoadAddr()
	}),
}

// GetDestChainSelectors gets all destination chain selectors
var GetDestChainSelectors = tvm.NewNoArgsGetter(tvm.NoArgsOpts[[]uint64]{
	Name: "destChainSelectors",
	Decoder: tvm.NewResultDecoder(func(r *ton.ExecutionResult) ([]uint64, error) {
		selectors, err := parser.ParseLispTuple[*big.Int](r.AsTuple())
		if err != nil {
			return nil, err
		}
		return lo.Map(selectors, func(x *big.Int, _ int) uint64 { return x.Uint64() }), nil
	}),
})

// GetVerifyNotCursed checks if the input subject is not cursed.
var GetVerifyNotCursed = tvm.Getter[*big.Int, bool]{
	Name: "verifyNotCursed",
	Decoder: tvm.NewResultDecoder(func(r *ton.ExecutionResult) (bool, error) {
		// Parse result as bool
		notCursed, err := r.Int(0)
		if err != nil {
			return false, fmt.Errorf("failed to parse verifyNotCursed result: %w", err)
		}

		return notCursed.Cmp(big.NewInt(0)) != 0, nil
	}),
}

// GetRMNUpdateCursedSubjectsFee gets the minimum value (nanoGRAM) that curse,
// uncurse and sync messages must carry to propagate to every OffRamp.
var GetRMNUpdateCursedSubjectsFee = tvm.NewNoArgsGetter(tvm.NoArgsOpts[*big.Int]{
	Name: "rmn_updateCursedSubjectsFee",
	Decoder: tvm.NewResultDecoder(func(r *ton.ExecutionResult) (*big.Int, error) {
		v, err := r.Int(0)
		if err != nil {
			return nil, fmt.Errorf("failed to parse rmn_updateCursedSubjectsFee result: %w", err)
		}
		return v, nil
	}),
})

type AccountAddressArgs struct {
	User  *address.Address
	Token *address.Address
}

func makeAccountAddressGetter(name string) tvm.Getter[AccountAddressArgs, *address.Address] {
	return tvm.Getter[AccountAddressArgs, *address.Address]{
		Name: name,
		Encoder: tvm.NewArgsEncoder(func(args AccountAddressArgs) ([]any, error) {
			return []any{
				cell.BeginCell().MustStoreAddr(args.User).EndCell().MustBeginParse(),
				cell.BeginCell().MustStoreAddr(args.Token).EndCell().MustBeginParse(),
			}, nil
		}),
		Decoder: tvm.NewResultDecoder(func(r *ton.ExecutionResult) (*address.Address, error) {
			s, err := r.Slice(0)
			if err != nil {
				return nil, fmt.Errorf("failed to parse %s result: %w", name, err)
			}
			return s.LoadAddr()
		}),
	}
}

// GetSenderAccountAddress returns the deposit account escrowing Token sent by User for on-ramp transfers.
var GetSenderAccountAddress = makeAccountAddressGetter("senderAccountAddress")

// GetReceiverAccountAddress returns the deposit account where off-ramped Token for User (the receiver) is delivered.
var GetReceiverAccountAddress = makeAccountAddressGetter("receiverAccountAddress")
