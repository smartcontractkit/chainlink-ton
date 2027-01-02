package chainaccessor

import (
	"bytes"
	"context"
	"encoding/hex"
	"errors"
	"math/big"
	"testing"
	"time"

	"github.com/stretchr/testify/require"
	"github.com/xssnick/tonutils-go/address"
	"github.com/xssnick/tonutils-go/tlb"
	"github.com/xssnick/tonutils-go/ton"
	"github.com/xssnick/tonutils-go/tvm/cell"
	"go.uber.org/zap/zapcore"

	"github.com/smartcontractkit/chainlink-common/pkg/logger"
	"github.com/smartcontractkit/chainlink-common/pkg/types/ccip/consts"
	"github.com/smartcontractkit/chainlink-common/pkg/types/ccipocr3"
	"github.com/smartcontractkit/chainlink-common/pkg/types/query/primitives"

	"github.com/smartcontractkit/chainlink-ton/cciplib/ccip/bindings/feequoter"
	"github.com/smartcontractkit/chainlink-ton/cciplib/ccip/bindings/ocr"
	"github.com/smartcontractkit/chainlink-ton/cciplib/ccip/codec"
	"github.com/smartcontractkit/chainlink-ton/cciplib/ton/hash"
	"github.com/smartcontractkit/chainlink-ton/cciplib/ton/tlbe"
	"github.com/smartcontractkit/chainlink-ton/cciplib/ton/tvm"
	"github.com/smartcontractkit/chainlink-ton/pkg/ccip/bindings/offramp"
	"github.com/smartcontractkit/chainlink-ton/pkg/logpoller"
	"github.com/smartcontractkit/chainlink-ton/pkg/logpoller/models"
	"github.com/smartcontractkit/chainlink-ton/pkg/logpoller/query"
	inmemory "github.com/smartcontractkit/chainlink-ton/pkg/logpoller/store/memory"
)

type queryOnlyLogPoller struct {
	logpoller.Service
	store logpoller.LogStore
}

func (p queryOnlyLogPoller) NewQuery() query.Builder {
	return query.NewQueryBuilder(p.store)
}

func TestProcessCommitReports_KeepsMerkleRootWhenPricesFail(t *testing.T) {
	a := &TONAccessor{lggr: logger.Test(t)}
	root := &ocr.MerkleRoot{
		SourceChainSelector: 1,
		OnRampAddress:       []byte{0x01},
		MinSeqNr:            1,
		MaxSeqNr:            2,
		MerkleRoot:          make([]byte, 32),
	}
	ts := time.Unix(1_700_000_000, 0)
	logs := []models.TypedLog[offramp.CommitReportAccepted]{{
		Log: models.Log{TxTimestamp: ts, MCBlockSeqno: 10},
		TypedData: offramp.CommitReportAccepted{
			MerkleRoot: root,
			PriceUpdates: &ocr.PriceUpdates{
				// A nil execution gas price passes validation but can't be packed.
				GasPriceUpdates: []ocr.GasPriceUpdate{{
					DestChainSelector:        2,
					DataAvailabilityGasPrice: tlbe.BigUint112{Int: big.NewInt(1)},
				}},
			},
		},
	}}

	reports := a.processCommitReports(context.Background(), logs, ts)
	require.Len(t, reports, 1)
	require.Equal(t, []ccipocr3.MerkleRootChain{a.processMerkleRoot(root)}, reports[0].Report.UnblessedMerkleRoots)
	require.Empty(t, reports[0].Report.PriceUpdates.GasPriceUpdates)
	require.Empty(t, reports[0].Report.PriceUpdates.TokenPriceUpdates)
}

func TestCommitReportsGTETimestamp_SkipsUndecodableLog(t *testing.T) {
	const chainID = "test-chain"
	offRampAddr := address.NewAddress(0, 0, make([]byte, 32))
	ts := time.Unix(1_700_000_000, 0)

	reportCell := func(seqNr uint64) *cell.Cell {
		c, err := tlb.ToCell(offramp.CommitReportAccepted{MerkleRoot: &ocr.MerkleRoot{
			SourceChainSelector: 1,
			OnRampAddress:       []byte{0x01},
			MinSeqNr:            seqNr,
			MaxSeqNr:            seqNr,
			MerkleRoot:          make([]byte, 32),
		}})
		require.NoError(t, err)
		return c
	}
	// Has the merkle root presence bit, so it passes the query filter, but no merkle root.
	undecodable := cell.BeginCell().MustStoreBoolBit(true).EndCell()

	logs := make([]models.Log, 0, 3)
	for i, data := range []*cell.Cell{reportCell(1), undecodable, reportCell(2)} {
		n := uint32(i + 1) //nolint:gosec // small test index
		logs = append(logs, models.Log{
			ChainID:      chainID,
			Address:      offRampAddr,
			EventSig:     hash.CRC32(consts.EventNameCommitReportAccepted),
			Data:         data,
			TxHash:       models.TxHash{byte(n)},
			TxLT:         uint64(n),
			TxTimestamp:  ts.Add(time.Duration(n) * time.Second),
			Block:        &ton.BlockIDExt{SeqNo: 100 + n},
			MCBlockSeqno: 200 + n,
		})
	}

	lggr, observed := logger.TestObserved(t, zapcore.ErrorLevel)
	store := inmemory.NewLogStore(chainID, lggr)
	_, err := store.SaveLogs(t.Context(), logs, logpoller.DefaultConfigSet.BatchInsertSize, logpoller.DefaultConfigSet.MinBatchSize)
	require.NoError(t, err)

	a := &TONAccessor{
		lggr:      lggr,
		logPoller: queryOnlyLogPoller{store: store},
		bindings:  map[string]*address.Address{consts.ContractNameOffRamp: offRampAddr},
	}

	reports, err := a.CommitReportsGTETimestamp(t.Context(), ts, primitives.Finalized, 10)
	require.NoError(t, err)
	require.Len(t, reports, 2)
	require.Equal(t, ccipocr3.SeqNum(1), reports[0].Report.UnblessedMerkleRoots[0].SeqNumsRange.Start())
	require.Equal(t, ccipocr3.SeqNum(2), reports[1].Report.UnblessedMerkleRoots[0].SeqNumsRange.Start())

	skipped := observed.FilterMessage("skipping undecodable CommitReportAccepted log").All()
	require.Len(t, skipped, 1)
	fields := skipped[0].ContextMap()
	require.Equal(t, hex.EncodeToString(logs[1].TxHash[:]), fields["txHash"])
	require.EqualValues(t, logs[1].MCBlockSeqno, fields["mcBlockSeqno"])
}

// tokenPriceResult is what the fake FeeQuoter answers for a single tokenPrice getter call.
// A missing entry means the token was never priced, i.e. the getter exits with ErrorTokenNotSupported.
type tokenPriceResult struct {
	price     *big.Int
	timestamp uint32
}

// fakeFeeQuoterClient replies to tokenPrice getter calls from a script keyed by the token's 32 byte address data.
// It embeds the interface so every method CallGetter doesn't reach stays unimplemented.
type fakeFeeQuoterClient struct {
	ton.APIClientWrapped
	results map[string]tokenPriceResult
	called  []string
}

func (c *fakeFeeQuoterClient) CurrentMasterchainInfo(context.Context) (*ton.BlockIDExt, error) {
	return &ton.BlockIDExt{Workchain: address.MasterchainID, Shard: 1, SeqNo: 42}, nil
}

func (c *fakeFeeQuoterClient) WaitForBlock(uint32) ton.APIClientWrapped { return c }

func (c *fakeFeeQuoterClient) RunGetMethod(
	_ context.Context, _ *ton.BlockIDExt, _ *address.Address, method string, params ...any,
) (*ton.ExecutionResult, error) {
	if method != feequoter.GetTokenPrice.Name {
		return nil, errors.New("unexpected getter called: " + method)
	}
	if len(params) != 1 {
		return nil, ton.ContractExecError{Code: int32(feequoter.ErrorTokenNotSupported)}
	}
	addrSlice, ok := params[0].(*cell.Slice)
	if !ok {
		return nil, ton.ContractExecError{Code: int32(feequoter.ErrorTokenNotSupported)}
	}

	key := string(addrSlice.MustLoadAddr().Data())
	c.called = append(c.called, key)

	res, ok := c.results[key]
	if !ok {
		return nil, ton.ContractExecError{Code: int32(feequoter.ErrorTokenNotSupported)}
	}
	return ton.NewExecutionResult([]any{res.price, new(big.Int).SetUint64(uint64(res.timestamp))}), nil
}

// tonToken builds a raw TON address (4 byte workchain + 32 byte data) whose data is 32 copies of b.
func tonToken(b byte) ccipocr3.UnknownAddress {
	token := make([]byte, tvm.AddressLength) // workchain 0, since the first 4 bytes stay zero
	copy(token[4:], bytes.Repeat([]byte{b}, tvm.AddressDataLength))
	return token
}

func tokenKey(b byte) string { return string(bytes.Repeat([]byte{b}, 32)) }

func TestGetFeeQuoterTokenUpdates_SkipsUnpricedAndEmptyPrices(t *testing.T) {
	const (
		pricedToken  = 0x11
		unpriced     = 0x22 // getter throws ErrorTokenNotSupported
		zeroValue    = 0x33
		zeroTime     = 0x44
		expectedTime = uint32(1_700_000_000)
		expectedVal  = 5_000_000
	)

	client := &fakeFeeQuoterClient{results: map[string]tokenPriceResult{
		tokenKey(pricedToken): {price: big.NewInt(expectedVal), timestamp: expectedTime},
		tokenKey(zeroValue):   {price: big.NewInt(0), timestamp: expectedTime},
		tokenKey(zeroTime):    {price: big.NewInt(1), timestamp: 0},
	}}

	a := &TONAccessor{
		lggr:           logger.Test(t),
		clientProvider: func(context.Context) (ton.APIClientWrapped, error) { return client, nil },
		bindings: map[string]*address.Address{
			consts.ContractNameFeeQuoter: address.MustParseAddr("EQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAM9c"),
		},
		addrCodec: codec.NewAddressCodec(),
	}

	prices, err := a.GetFeeQuoterTokenUpdates(context.Background(), []ccipocr3.UnknownAddress{
		tonToken(pricedToken),
		tonToken(unpriced),
		tonToken(zeroValue),
		tonToken(zeroTime),
	})
	require.NoError(t, err)

	// The unpriced token, the zero price and the zero timestamp update are all left out,
	// matching DefaultAccessor.GetFeeQuoterTokenUpdates on EVM.
	require.Len(t, prices, 1)

	encodedPriced, err := a.addrCodec.AddressBytesToString(tonToken(pricedToken))
	require.NoError(t, err)
	price, ok := prices[ccipocr3.UnknownEncodedAddress(encodedPriced)]
	require.True(t, ok, "priced token must be present, got %v", prices)
	require.Equal(t, expectedTime, price.Timestamp)
	require.Equal(t, big.NewInt(expectedVal), price.Value)

	// Every token was still queried, so the unpriced one never short circuits the loop.
	require.Len(t, client.called, 4)
}
