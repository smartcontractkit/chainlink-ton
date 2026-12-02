package minter

import (
	"fmt"
	"math/big"

	"github.com/xssnick/tonutils-go/address"
	"github.com/xssnick/tonutils-go/ton"
	"github.com/xssnick/tonutils-go/tvm/cell"

	"github.com/smartcontractkit/chainlink-ton/cciplib/ton/tvm"
)

// GetWalletAddress computes the jetton wallet address for a given owner.
//
// On-chain: get fun get_wallet_address(ownerAddress: address): address
var GetWalletAddress = tvm.Getter[*address.Address, *address.Address]{
	Name: "get_wallet_address",
	Encoder: tvm.NewArgsEncoder(func(addr *address.Address) ([]any, error) {
		// Encode address as a cell slice (as expected by the contract)
		addrSlice := cell.BeginCell().MustStoreAddr(addr).ToSlice()
		return []any{addrSlice}, nil
	}),
	Decoder: tvm.NewResultDecoder(func(r *ton.ExecutionResult) (*address.Address, error) {
		addrSlice, err := r.Slice(0)
		if err != nil {
			return nil, fmt.Errorf("error getting Slice(0) - get_wallet_address: %w", err)
		}
		return addrSlice.LoadAddr()
	}),
}

// JettonData is the TEP-74 get_jetton_data result.
type JettonData struct {
	TotalSupply *big.Int
	Mintable    bool
	// Admin is the none address when the jetton has no admin.
	Admin      *address.Address
	Content    *cell.Cell
	WalletCode *cell.Cell
}

// GetJettonData reads the jetton's TEP-74 data.
//
// On-chain: get fun get_jetton_data(): (int, bool, address, cell, cell)
var GetJettonData = tvm.NewNoArgsGetter(tvm.NoArgsOpts[JettonData]{
	Name: "get_jetton_data",
	Decoder: tvm.NewResultDecoder(func(r *ton.ExecutionResult) (JettonData, error) {
		totalSupply, err := r.Int(0)
		if err != nil {
			return JettonData{}, fmt.Errorf("error getting Int(0) - get_jetton_data: %w", err)
		}
		mintable, err := r.Int(1)
		if err != nil {
			return JettonData{}, fmt.Errorf("error getting Int(1) - get_jetton_data: %w", err)
		}
		adminSlice, err := r.Slice(2)
		if err != nil {
			return JettonData{}, fmt.Errorf("error getting Slice(2) - get_jetton_data: %w", err)
		}
		admin, err := adminSlice.LoadAddr()
		if err != nil {
			return JettonData{}, fmt.Errorf("error decoding admin - get_jetton_data: %w", err)
		}
		content, err := r.Cell(3)
		if err != nil {
			return JettonData{}, fmt.Errorf("error getting Cell(3) - get_jetton_data: %w", err)
		}
		walletCode, err := r.Cell(4)
		if err != nil {
			return JettonData{}, fmt.Errorf("error getting Cell(4) - get_jetton_data: %w", err)
		}
		return JettonData{
			TotalSupply: totalSupply,
			Mintable:    mintable.Sign() != 0,
			Admin:       admin,
			Content:     content,
			WalletCode:  walletCode,
		}, nil
	}),
})
