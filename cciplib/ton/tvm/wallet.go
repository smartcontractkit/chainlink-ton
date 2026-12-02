package tvm

import (
	"context"
	"crypto/ed25519"
	"errors"
	"fmt"
	"math/big"
	"strings"
	"sync/atomic"
	"time"

	"github.com/xssnick/tonutils-go/address"
	"github.com/xssnick/tonutils-go/tlb"
	"github.com/xssnick/tonutils-go/ton"
	"github.com/xssnick/tonutils-go/ton/wallet"
)

// NOTE: Prefunded high-load wallet from MyLocalTon pre-funded wallet, that can send up to 254 messages per 1 external message
// https://docs.ton.org/v3/documentation/smart-contracts/contracts-specs/highload-wallet#highload-wallet-v2
const DefaultTonHlWalletAddress = "-1:5ee77ced0b7ae6ef88ab3f4350d8872c64667ffbe76073455215d3cdfab3294b"
const DefaultTonHlWalletMnemonic = "twenty unfair stay entry during please water april fabric morning length lumber style tomorrow melody similar forum width ride render void rather custom coin"

func NewRandomTestWallet(client ton.APIClientWrapped, version wallet.VersionConfig, option wallet.Option) (*wallet.Wallet, error) {
	seed := wallet.NewSeed()
	rw, err := wallet.FromSeedWithOptions(client, seed, version)
	if err != nil {
		return nil, fmt.Errorf("failed to generate random wallet: %w", err)
	}
	pw, perr := wallet.FromPrivateKeyWithOptions(rw.PrivateKey(), version, wallet.WithAPI(client), option)
	if perr != nil {
		return nil, fmt.Errorf("failed to generate random wallet: %w", perr)
	}
	return pw, nil
}

// NewRandomV5R1TestWallet creates a new random wallet for testing purposes.
func NewRandomV5R1TestWallet(api wallet.TonAPI, networkGlobalID int32) (*wallet.Wallet, error) {
	v5r1Config := wallet.ConfigV5R1Final{
		NetworkGlobalID: networkGlobalID,
		Workchain:       0,
	}

	return wallet.FromSeedWithOptions(api, wallet.NewSeed(), v5r1Config)
}

// NewV5R1Wallet creates a new V5R1 wallet by using the provided private key.
func NewV5R1Wallet(api wallet.TonAPI, networkGlobalID int32, privateKey ed25519.PrivateKey) (*wallet.Wallet, error) {
	v5r1Config := wallet.ConfigV5R1Final{
		NetworkGlobalID: networkGlobalID,
		Workchain:       0,
	}

	return wallet.FromPrivateKey(api, privateKey, v5r1Config)
}

// HighloadV3 queryId layout, see https://github.com/ton-blockchain/highload-wallet-contract-v3.
//
// A queryId is a 23-bit number made of two fields:
//
//	 22              10 9          0
//	┌──────────────────┬────────────┐
//	│ shift (13 bits)  │ bit number │
//	│                  │ (10 bits)  │
//	└──────────────────┴────────────┘
//	queryId = shift << 10 | bitNumber
//
// The wallet contract uses them for replay protection: shift is the key of a dictionary of
// recently processed queryIds, and each value is a 1023-bit cell (the most data bits a TON cell
// holds) with one flag per bit number; bit b set means queryId shift<<10|b was already executed.
//
// The 10-bit field can express bit numbers 0..1023, but the cell only has bits 0..1022, so bit
// number 1023 points one past its end. The contract then throws before accepting the message:
// exit code 9 (cell underflow) when the shift already has a cell, as it reads past its end, or
// exit code 8 (cell overflow) when it does not, as it builds a 1024-bit cell. The liteserver
// rejects such an external message with error -701. Only bit numbers 0..1022 are valid.
const (
	// highloadV3BitNumberSize is the width of the bit-number field, which is also how far shift
	// is shifted left in a queryId.
	highloadV3BitNumberSize = 10
	// highloadV3MaxBitNumber is the highest valid bit number: the last bit of a 1023-bit cell.
	highloadV3MaxBitNumber = 1022
	// highloadV3MaxShift is the highest value of the 13-bit shift field (8191).
	highloadV3MaxShift = 1<<(23-highloadV3BitNumberSize) - 1
	// HighloadV3QueryIDCount is the number of distinct valid HighloadV3 queryIds: 8192 shifts
	// with 1023 valid bit numbers each, 8,380,416 in total. That is 8192 fewer than 1<<23, one
	// out-of-range bit number per shift.
	HighloadV3QueryIDCount = (highloadV3MaxShift + 1) * (highloadV3MaxBitNumber + 1)
)

// HighloadV3QueryID maps n onto a valid HighloadV3 queryId.
//
// n is first wrapped into [0, HighloadV3QueryIDCount). It is then divided by 1023, the number of
// valid bit numbers per shift, but packed with a shift of 10 bits (×1024): each shift gets only
// 1023 consecutive values of n, so bit number 1023 is never produced and the sequence skips it:
//
//	n          shift  bitNumber  queryId
//	0          0      0          0
//	1022       0      1022       1022
//	1023       1      0          1024 (1023 skipped)
//	2045       1      1022       2046
//	2046       2      0          2048 (2047 skipped)
//	8,380,415  8191   1022       8,388,606 (< 1<<23 = 8,388,608)
//	8,380,416  0      0          0 (wraps around)
//
// Consecutive values of n therefore map to distinct valid queryIds over a full cycle of
// HighloadV3QueryIDCount values. When a uint32 counter passed as n overflows, the sequence jumps
// to queryIds last used millions of messages earlier, far outside the few minutes the wallet
// remembers processed queryIds for.
func HighloadV3QueryID(n uint32) uint32 {
	n %= HighloadV3QueryIDCount
	shift := n / (highloadV3MaxBitNumber + 1)
	bitNumber := n % (highloadV3MaxBitNumber + 1)
	return shift<<highloadV3BitNumberSize | bitNumber
}

func NewRandomHighloadV3TestWallet(client ton.APIClientWrapped) (*wallet.Wallet, error) {
	seed := wallet.NewSeed()

	// Each wallet gets its own queryId sequence, so messages built within the same second get
	// distinct queryIds; the wallet rejects a queryId it has already processed.
	var seq atomic.Uint32

	w, err := wallet.FromSeedWithOptions(client, seed, wallet.ConfigHighloadV3{
		MessageTTL: 60 * 5,
		MessageBuilder: func(ctx context.Context, subWalletId uint32) (id uint32, createdAt int64, err error) {
			// Due to specific of externals emulation on liteserver,
			// we need to take something less than or equals to block time, as message creation time,
			// otherwise external message will be rejected, because time will be > than emulation time
			// hope it will be fixed in the next LS versions
			createdAt = time.Now().Unix() - 30

			// seq.Add(1) - 1 atomically reads and increments the counter, so the first message
			// of a fresh wallet uses n = 0.
			return HighloadV3QueryID(seq.Add(1) - 1), createdAt, nil
		},
	})
	if err != nil {
		return nil, fmt.Errorf("failed to generate random wallet: %w", err)
	}
	return w, nil
}

// NOTE: Prefunded high-load wallet from MyLocalTon pre-funded wallet, that can send up to 254 messages per 1 external message
// https://docs.ton.org/v3/documentation/smart-contracts/contracts-specs/highload-wallet#highload-wallet-v2
func MyLocalTONWalletDefault(client ton.APIClientWrapped) (*wallet.Wallet, error) {
	walletVersion := wallet.HighloadV2Verified //nolint:staticcheck // only option in mylocalton-docker
	rawHlWallet, err := wallet.FromSeedWithOptions(client, strings.Fields(DefaultTonHlWalletMnemonic), walletVersion)
	if err != nil {
		return nil, fmt.Errorf("failed to create highload wallet: %w", err)
	}
	mcFunderWallet, err := wallet.FromPrivateKeyWithOptions(rawHlWallet.PrivateKey(), walletVersion, wallet.WithAPI(client), wallet.WithWorkchain(int8(address.MasterchainID)))
	if err != nil {
		return nil, fmt.Errorf("failed to create highload wallet: %w", err)
	}
	subWalletID := uint32(42)
	funder, err := mcFunderWallet.GetSubwallet(subWalletID)
	if err != nil {
		return nil, fmt.Errorf("failed to get highload subwallet: %w", err)
	}
	// confirm the funder address
	if funder.Address().StringRaw() != DefaultTonHlWalletAddress {
		return nil, errors.New("funder address mismatch")
	}
	return funder, nil
}

// NewInitializedWallet creates and deploys a new wallet by first funding it from funder and then sending a self-transfer
// internal message with a non-zero amount to trigger the wallet's state initialization.
func NewInitializedWallet(ctx context.Context, funder *wallet.Wallet, w *wallet.Wallet, amount tlb.Coins) error {
	// Fund wallet
	_, _, err := funder.SendWaitTransaction(ctx,
		&wallet.Message{
			Mode: wallet.PayGasSeparately | wallet.IgnoreErrors,
			InternalMessage: &tlb.InternalMessage{
				IHRDisabled: true,
				Bounce:      false,
				DstAddr:     w.WalletAddress(),
				Amount:      amount,
				Body:        nil,
			},
		})
	if err != nil {
		return fmt.Errorf("failed to fund wallet: %w", err)
	}

	// Init wallet
	_, _, err = w.SendWaitTransaction(ctx,
		&wallet.Message{
			Mode: wallet.PayGasSeparately,
			InternalMessage: &tlb.InternalMessage{
				IHRDisabled: true,
				Bounce:      false,
				DstAddr:     w.WalletAddress(),
				Amount:      amount.MustDiv(big.NewInt(2)), // Send some non-zero amount to self to trigger wallet initialization
				Body:        nil,
			},
		})
	if err != nil {
		return fmt.Errorf("failed to initialize wallet: %w", err)
	}

	return nil
}
