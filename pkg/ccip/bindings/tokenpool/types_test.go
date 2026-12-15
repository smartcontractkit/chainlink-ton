package tokenpool

import (
	"bytes"
	"math/big"
	"reflect"
	"testing"

	"github.com/stretchr/testify/require"
	"github.com/xssnick/tonutils-go/address"
	"github.com/xssnick/tonutils-go/tlb"
	"github.com/xssnick/tonutils-go/tvm/cell"

	"github.com/smartcontractkit/chainlink-ton/cciplib/ccip/bindings/common"
	"github.com/smartcontractkit/chainlink-ton/cciplib/ccip/bindings/ownable2step"
	"github.com/smartcontractkit/chainlink-ton/cciplib/ton/tlbe"
	"github.com/smartcontractkit/chainlink-ton/pkg/ccip/bindings/tokenpool/lockbox"
)

func TestInsufficientMessageValueExitCode(t *testing.T) {
	decoded, err := ErrorInsufficientMessageValue.NewFrom(51725)
	require.NoError(t, err)
	require.Equal(t, ErrorInsufficientMessageValue, decoded)
	require.Equal(t, "ErrorInsufficientMessageValue", decoded.String())
}

func TestLockboxDepositFailed_WireFormat(t *testing.T) {
	token := address.NewAddress(0, 0, make([]byte, 32))
	payload := cell.BeginCell().MustStoreUInt(301, 64).EndCell()
	context := &lockbox.Deposit{
		QueryID: 301, Token: token, RemoteChainSelector: 123,
		Amount: tlb.MustFromTON("9"), Context: payload,
	}
	contextCell, err := tlb.ToCell(context)
	require.NoError(t, err)
	message := lockbox.DepositFailed{
		QueryID: 301, Token: token, Depositor: token, Amount: tlb.MustFromTON("9"),
		Context: context, ErrorCode: 47400,
	}
	encoded, err := tlb.ToCell(message)
	require.NoError(t, err)
	expected := cell.BeginCell().MustStoreUInt(0x5e28ebd8, 32).MustStoreUInt(301, 64).
		MustStoreAddr(token).MustStoreAddr(token).MustStoreCoins(9000000000).
		MustStoreMaybeRef(contextCell).MustStoreUInt(47400, 32).EndCell()
	require.Equal(t, expected.Hash(), encoded.Hash())
	var decoded lockbox.DepositFailed
	require.NoError(t, tlb.LoadFromCell(&decoded, encoded.MustBeginParse()))
	require.Equal(t, message.QueryID, decoded.QueryID)
	require.Equal(t, message.ErrorCode, decoded.ErrorCode)
	decodedContext, err := tlb.ToCell(decoded.Context)
	require.NoError(t, err)
	require.Equal(t, contextCell.Hash(), decodedContext.Hash())
	require.Equal(t, payload.Hash(), decoded.Context.Context.Hash())
}

func TestLockboxWithdrawFailed_WireFormat(test *testing.T) {
	token := address.NewAddress(0, 0, make([]byte, 32))
	payload := cell.BeginCell().MustStoreUInt(301, 64).EndCell()
	for _, withExtra := range []bool{false, true} {
		context := &lockbox.Withdraw{
			QueryID: 301, Token: token, RemoteChainSelector: 123,
			Amount: tlb.MustFromTON("9"), Recipient: token,
		}
		if withExtra {
			context.Extra = &lockbox.WithdrawExtra{SendExcessesTo: token, ForwardPayload: payload}
		}
		message := lockbox.WithdrawFailed{
			QueryID: 301, Token: token, Context: context,
		}
		contextCell, err := tlb.ToCell(context)
		require.NoError(test, err)
		encoded, err := tlb.ToCell(message)
		require.NoError(test, err)
		expected := cell.BeginCell().MustStoreUInt(0x60bae556, 32).MustStoreUInt(301, 64).
			MustStoreAddr(token).MustStoreMaybeRef(contextCell).EndCell()
		require.Equal(test, expected.Hash(), encoded.Hash())
		var decoded lockbox.WithdrawFailed
		require.NoError(test, tlb.LoadFromCell(&decoded, encoded.MustBeginParse()))
		decodedContext, err := tlb.ToCell(decoded.Context)
		require.NoError(test, err)
		require.Equal(test, contextCell.Hash(), decodedContext.Hash())
		if withExtra {
			require.Equal(test, payload.Hash(), decoded.Context.Extra.ForwardPayload.Hash())
		} else {
			require.Nil(test, decoded.Context.Extra)
		}
	}
}

// TestAdminConfig_AllowedDepositNamespaces_WireFormat verifies that modelling
// AllowedDepositNamespaces as *tlbe.Dict[uint32, struct{}] (tlb:".") produces
// exactly the same wire form as a raw *cell.Dictionary serialized through the
// "dict 32" tag: a map<uint32,()> whose unit values are 0-bit inline leaves.
func TestAdminConfig_AllowedDepositNamespaces_WireFormat(t *testing.T) {
	namespaces := tlbe.NewDict[uint32, struct{}](map[uint32]struct{}{
		1:  {},
		42: {},
	})

	router := address.NewAddress(0, 0, make([]byte, 32))
	tokenData := make([]byte, 32)
	tokenData[0] = 1
	token := address.NewAddress(0, 0, tokenData)

	cfg := AdminConfig{
		DynamicConfig:            DynamicConfig{Router: router},
		AllowedDepositNamespaces: namespaces,
		JettonClient:             JettonClient{MasterAddress: token, JettonWalletCode: cell.BeginCell().EndCell()},
	}

	cfgCell, err := tlb.ToCell(cfg)
	require.NoError(t, err)

	// Same layout, but the dict is a raw *cell.Dictionary through the "dict 32"
	// tag path (the encoding used before this change).
	rawDict := cell.NewDict(32)
	for k := range namespaces.AsMap() {
		keyCell := cell.BeginCell().MustStoreUInt(uint64(k), 32).EndCell()
		unitCell := cell.BeginCell().EndCell() // map<_,()> value: 0 bits, 0 refs
		require.NoError(t, rawDict.Set(keyCell, unitCell))
	}

	rawStruct := struct {
		Ownable       ownable2step.Storage `tlb:"^"`
		DynamicConfig struct {
			Router         *address.Address `tlb:"addr"`
			RateLimitAdmin *address.Address `tlb:"addr"`
			FeeAdmin       *address.Address `tlb:"addr"`
		} `tlb:"^"`
		AllowedDepositNamespaces *cell.Dictionary `tlb:"dict 32"`
		JettonClient             struct {
			MasterAddress    *address.Address `tlb:"addr required"`
			JettonWalletCode *cell.Cell       `tlb:"^"`
		} `tlb:"."`
		AllowedFinalityConfig     uint32           `tlb:"## 32"`
		AdvancedPoolHooks         *address.Address `tlb:"addr"`
		AdvancedPoolHooksPrevious *address.Address `tlb:"addr"`
	}{
		DynamicConfig: struct {
			Router         *address.Address `tlb:"addr"`
			RateLimitAdmin *address.Address `tlb:"addr"`
			FeeAdmin       *address.Address `tlb:"addr"`
		}{Router: router},
		AllowedDepositNamespaces: rawDict,
		JettonClient: struct {
			MasterAddress    *address.Address `tlb:"addr required"`
			JettonWalletCode *cell.Cell       `tlb:"^"`
		}{MasterAddress: token, JettonWalletCode: cell.BeginCell().EndCell()},
	}
	rawCell, err := tlb.ToCell(rawStruct)
	require.NoError(t, err)

	require.Equal(t, rawCell.Hash(), cfgCell.Hash(),
		"tlbe.Dict struct{} encoding must match the raw dict 32 wire form")
}

// TestCursedSubjects_WireFormat verifies that modelling CursedSubjects.Data as
// *tlbe.Dict[tlbe.Uint128, struct{}] (tlb:".") produces the same wire form as a
// raw *cell.Dictionary serialized through the "dict 128" tag: a map<uint128,()>
// with 0-bit unit values, inlined into the enclosing cell.
func TestCursedSubjects_WireFormat(t *testing.T) {
	subjects := tlbe.NewDict(map[tlbe.Uint128]struct{}{
		*tlbe.NewUint128(big.NewInt(1)):  {},
		*tlbe.NewUint128(big.NewInt(42)): {},
	})

	got, err := tlb.ToCell(CursedSubjects{Data: subjects})
	require.NoError(t, err)

	rawDict := cell.NewDict(128)
	for k := range subjects.AsMap() {
		keyCell := cell.BeginCell().MustStoreBigInt(k.ToBigInt(), 128).EndCell()
		unitCell := cell.BeginCell().EndCell() // map<_,()> value: 0 bits, 0 refs
		require.NoError(t, rawDict.Set(keyCell, unitCell))
	}

	want, err := tlb.ToCell(struct {
		Data *cell.Dictionary `tlb:"dict 128"`
	}{Data: rawDict})
	require.NoError(t, err)

	require.Equal(t, want.Hash(), got.Hash(),
		"tlbe.Dict[Uint128, struct{}] encoding must match the raw dict 128 wire form")
}

// TestCursedSubjects_RoundTrip verifies encode/decode via the tlb:"." marshaller.
func TestCursedSubjects_RoundTrip(t *testing.T) {
	subjects := tlbe.NewDict(map[tlbe.Uint128]struct{}{
		*tlbe.NewUint128(big.NewInt(7)): {},
	})

	c, err := tlb.ToCell(CursedSubjects{Data: subjects})
	require.NoError(t, err)

	var decoded CursedSubjects
	require.NoError(t, tlb.LoadFromCell(&decoded, c.MustBeginParse()))

	_, ok := decoded.Data.Get(*tlbe.NewUint128(big.NewInt(7)))
	require.True(t, ok)
	require.Equal(t, 1, decoded.Data.Len())
}

// TestRemoteChainConfig_RemotePools_Decode is a regression test: RemotePools keys
// used to be *tlbe.Uint256, which panics on decode (pointer keys are not
// tlb.Unmarshaler). Value-typed Uint256 keys must decode, mirroring the
// RemotePools field shape with a plain payload to isolate key behaviour.
func TestRemoteChainConfig_RemotePools_Decode(t *testing.T) {
	type remotePoolsHolder struct {
		RemotePools *tlbe.Dict[tlbe.Uint256, uint64] `tlb:"."`
	}

	cfg := remotePoolsHolder{
		RemotePools: tlbe.NewDict(map[tlbe.Uint256]uint64{
			*tlbe.NewUint256(big.NewInt(5)): 123,
		}),
	}

	c, err := tlb.ToCell(cfg)
	require.NoError(t, err)

	var decoded remotePoolsHolder
	require.NoError(t, tlb.LoadFromCell(&decoded, c.MustBeginParse()))
	require.Len(t, decoded.RemotePools.AsMap(), 1)

	got, ok := decoded.RemotePools.Get(*tlbe.NewUint256(big.NewInt(5)))
	require.True(t, ok)
	require.Equal(t, uint64(123), got)
}

// TestAdminConfig_AllowedDepositNamespaces_RoundTrip verifies encode/decode
// through tonutils-go's tlb loader (using the tlb:"." marshaller path).
func TestAdminConfig_AllowedDepositNamespaces_RoundTrip(t *testing.T) {
	namespaces := tlbe.NewDict(map[uint32]struct{}{
		7:  {},
		13: {},
	})

	tokenData := make([]byte, 32)
	tokenData[0] = 1
	token := address.NewAddress(0, 0, tokenData)
	cfg := AdminConfig{
		DynamicConfig:            DynamicConfig{Router: address.NewAddress(0, 0, make([]byte, 32))},
		AllowedDepositNamespaces: namespaces,
		JettonClient:             JettonClient{MasterAddress: token, JettonWalletCode: cell.BeginCell().EndCell()},
	}

	c, err := tlb.ToCell(cfg)
	require.NoError(t, err)

	var decoded AdminConfig
	require.NoError(t, tlb.LoadFromCell(&decoded, c.MustBeginParse()))
	require.Len(t, decoded.AllowedDepositNamespaces.AsMap(), 2)
	_, ok := decoded.AllowedDepositNamespaces.Get(7)
	require.True(t, ok)
	_, ok = decoded.AllowedDepositNamespaces.Get(13)
	require.True(t, ok)

	// Empty set round-trips as an empty map.
	empty := AdminConfig{
		DynamicConfig:            DynamicConfig{Router: address.NewAddress(0, 0, make([]byte, 32))},
		AllowedDepositNamespaces: tlbe.NewEmptyDict[uint32, struct{}](),
		JettonClient:             JettonClient{MasterAddress: token, JettonWalletCode: cell.BeginCell().EndCell()},
	}
	emptyCell, err := tlb.ToCell(empty)
	require.NoError(t, err)

	var decodedEmpty AdminConfig
	require.NoError(t, tlb.LoadFromCell(&decodedEmpty, emptyCell.MustBeginParse()))
	require.Empty(t, decodedEmpty.AllowedDepositNamespaces.AsMap())
}

// TestSetAdvancedPoolHooks_WireFormat pins the clearPrevious bit added to the setter.
func TestSetAdvancedPoolHooks_WireFormat(t *testing.T) {
	hooks := address.NewAddress(0, 0, bytes.Repeat([]byte{2}, 32))
	msg := SetAdvancedPoolHooks{
		QueryID:           9,
		AdvancedPoolHooks: hooks,
		ClearPrevious:     true,
	}
	c, err := tlb.ToCell(msg)
	require.NoError(t, err)

	var decoded SetAdvancedPoolHooks
	require.NoError(t, tlb.LoadFromCell(&decoded, c.MustBeginParse()))
	require.Equal(t, uint64(9), decoded.QueryID)
	require.Equal(t, hooks.String(), decoded.AdvancedPoolHooks.String())
	require.True(t, decoded.ClearPrevious)
}

// TestConfig_WireFormat pins TokenPool_Config: opcode, query id, token, transfer initiator, then
// the admission budget inline (lockOrBurn, releaseOrMint).
func TestConfig_WireFormat(t *testing.T) {
	msg := Config{
		QueryID:           7,
		Token:             address.NewAddress(0, 0, bytes.Repeat([]byte{1}, 32)),
		TransferInitiator: address.MustParseAddr("EQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAM9c"),
		Admission: AdmissionBudget{
			LockOrBurn:    tlb.MustFromTON("0.1"),
			ReleaseOrMint: tlb.MustFromTON("0.2"),
		},
	}
	c, err := tlb.ToCell(msg)
	require.NoError(t, err)

	s := c.MustBeginParse()
	require.Equal(t, uint64(0x1c8a40b8), s.MustLoadUInt(32))
	require.Equal(t, uint64(7), s.MustLoadUInt(64))
	require.Equal(t, msg.Token.String(), s.MustLoadAddr().String())
	require.Equal(t, msg.TransferInitiator.String(), s.MustLoadAddr().String())
	require.Equal(t, tlb.MustFromTON("0.1").Nano(), s.MustLoadBigCoins())
	require.Equal(t, tlb.MustFromTON("0.2").Nano(), s.MustLoadBigCoins())
	require.Zero(t, s.BitsLeft())

	var decoded Config
	require.NoError(t, tlb.LoadFromCell(&decoded, c.MustBeginParse()))
	require.Equal(t, msg.Admission, decoded.Admission)
}

func TestPreparedFastFinalityConsumed_WireFormat(t *testing.T) {
	payload := cell.BeginCell().MustStoreUInt(0xab, 8).EndCell()

	for _, consumed := range []bool{false, true} {
		lockOrBurn := LockOrBurnPrepared{
			FeeAmount:       tlb.MustFromTON("0.25"),
			DestTokenAmount: tlb.MustFromTON("1.5"),
			Out: LockOrBurnOutV1{
				DestTokenAddress: common.CrossChainAddress{0x01, 0x02, 0x03},
				DestPoolData:     payload,
			},
			FastFinalityConsumed: consumed,
		}
		encoded, err := tlb.ToCell(lockOrBurn)
		require.NoError(t, err)

		var decoded LockOrBurnPrepared
		require.NoError(t, tlb.LoadFromCell(&decoded, encoded.MustBeginParse()))
		require.Equal(t, consumed, decoded.FastFinalityConsumed)

		// Pin the appended bit against the pre-flag layout.
		var v0 struct {
			FeeAmount       tlb.Coins       `tlb:"."`
			DestTokenAmount tlb.Coins       `tlb:"."`
			Out             LockOrBurnOutV1 `tlb:"."`
		}
		slice := encoded.MustBeginParse()
		require.NoError(t, tlb.LoadFromCell(&v0, slice))
		bit, err := slice.LoadBoolBit()
		require.NoError(t, err)
		require.Equal(t, consumed, bit)
		require.Zero(t, slice.BitsLeft())
		require.Zero(t, slice.RefsNum())

		releaseOrMint := ReleaseOrMintPrepared{
			RequestedFinalityConfig: 7,
			LocalAmount:             tlb.MustFromTON("2"),
			Out: ReleaseOrMintOutV1{
				DestinationAmount: tlb.MustFromTON("2"),
			},
			FastFinalityConsumed: consumed,
		}
		encoded, err = tlb.ToCell(releaseOrMint)
		require.NoError(t, err)

		var decodedRelease ReleaseOrMintPrepared
		require.NoError(t, tlb.LoadFromCell(&decodedRelease, encoded.MustBeginParse()))
		require.Equal(t, consumed, decodedRelease.FastFinalityConsumed)

		var releaseV0 struct {
			RequestedFinalityConfig uint32             `tlb:"## 32"`
			LocalAmount             tlb.Coins          `tlb:"."`
			Out                     ReleaseOrMintOutV1 `tlb:"."`
		}
		slice = encoded.MustBeginParse()
		require.NoError(t, tlb.LoadFromCell(&releaseV0, slice))
		bit, err = slice.LoadBoolBit()
		require.NoError(t, err)
		require.Equal(t, consumed, bit)
		require.Zero(t, slice.BitsLeft())
		require.Zero(t, slice.RefsNum())
	}
}

// Round-trip tests pass with either "maybe ^" or "^" because encode and decode
// use the same layout. Pin the on-chain layout explicitly: Tolk's
// TokenPool_ReleaseOrMint stores delivery as Cell<...> with no presence bit.
func TestReleaseOrMintDeliveryIsRequiredRef(t *testing.T) {
	field, ok := reflect.TypeOf(ReleaseOrMint{}).FieldByName("Delivery")
	require.True(t, ok)
	require.Equal(t, "^", field.Tag.Get("tlb"),
		"the on-chain ReleaseOrMint carries delivery as a required ref, with no presence bit")
}

func TestReleaseOrMintRoundTripWithDelivery(t *testing.T) {
	addr := address.MustParseAddr("EQDtFpEwcFAEcRe5mLVh2N6C0x-_hJEM7W61_JLnSF74p4q2")

	msg := ReleaseOrMint{
		QueryID: 7,
		Request: ReleaseOrMintInV1{
			Transfer: ReleaseOrMintTransfer{
				Details: &ReleaseOrMintTransferDetails{
					Receiver:            addr,
					RemoteChainSelector: 1,
					OriginalSender:      cell.BeginCell().EndCell(),
					Amount:              tlbe.BigUint256{Int: big.NewInt(1_000)},
					LocalToken:          addr,
				},
			},
			SourcePoolAddress: common.CrossChainAddress("pool"),
		},
		RequestedFinalityConfig: 1,
		ReplyTo:                 addr,
		Delivery: &ReleaseOrMintDelivery{
			Recipient:        addr,
			ForwardTonAmount: tlb.MustFromTON("0.1"),
		},
		SendExcessesTo: addr,
	}

	c, err := tlb.ToCell(msg)
	require.NoError(t, err)

	var decoded ReleaseOrMint
	require.NoError(t, tlb.Parse(&decoded, c))
	require.NotNil(t, decoded.Delivery)
	require.Equal(t, addr, decoded.Delivery.Recipient)
}
