package codec

import (
	"bytes"
	"context"
	"math/big"
	"testing"

	"github.com/stretchr/testify/mock"
	"github.com/stretchr/testify/require"

	chainsel "github.com/smartcontractkit/chain-selectors"

	"github.com/smartcontractkit/chainlink-common/pkg/types/ccipocr3"

	"github.com/smartcontractkit/chainlink-ton/cciplib/ccip/bindings/common"
	mocks "github.com/smartcontractkit/chainlink-ton/cciplib/mocks/ccipocr3"
)

// TestExecutePluginCodecV1_MaxCanonicalReport pins the decode-budget headroom:
// a canonical report at the protocol's maximum payload sizes must still decode.
// Each SnakeBytes is capped at MaxCellChainBytes (the TON byte-snake limit), and
// the report carries the maximum proof count. The current report expands to
// roughly 1,900 cells, well below the 32,768 expanded-cell budget.
func TestExecutePluginCodecV1_MaxCanonicalReport(t *testing.T) {
	ctx := context.Background()
	mockExtraDataCodec := new(mocks.SourceChainExtraDataCodec)
	edc := ccipocr3.ExtraDataCodecMap(map[string]ccipocr3.SourceChainExtraDataCodec{
		chainsel.FamilyEVM:    mockExtraDataCodec,
		chainsel.FamilySolana: mockExtraDataCodec,
		chainsel.FamilyTon:    mockExtraDataCodec,
	})
	mockExtraDataCodec.On("DecodeDestExecDataToMap", mock.Anything).Return(map[string]any{
		"destgasamount": uint32(1000),
	}, nil)
	mockExtraDataCodec.On("DecodeExtraArgsToMap", mock.Anything).Return(map[string]any{
		"gasLimit": big.NewInt(1000),
	}, nil)

	codec := NewExecutePluginCodecV1(edc)
	report := randomTONExecuteReport(t, 5009297550715157269)

	maxBytes := common.MaxCellChainBytes
	msg := &report.ChainReports[0].Messages[0]
	msg.Data = ccipocr3.Bytes(bytes.Repeat([]byte{0xAB}, maxBytes))
	msg.TokenAmounts[0].ExtraData = ccipocr3.Bytes(bytes.Repeat([]byte{0xCD}, maxBytes))
	report.ChainReports[0].OffchainTokenData = [][][]byte{{bytes.Repeat([]byte{0xEF}, maxBytes)}}
	report.ChainReports[0].Proofs = make([]ccipocr3.Bytes32, common.MaxArrayLength)
	for i := range report.ChainReports[0].Proofs {
		report.ChainReports[0].Proofs[i][0] = byte(i)
	}

	encoded, err := codec.Encode(ctx, report)
	require.NoError(t, err)

	decoded, err := codec.Decode(ctx, encoded)
	require.NoError(t, err)

	require.Len(t, decoded.ChainReports, 1)
	require.Len(t, decoded.ChainReports[0].Messages, 1)
	require.Len(t, decoded.ChainReports[0].Messages[0].Data, maxBytes)
	require.Len(t, decoded.ChainReports[0].Messages[0].TokenAmounts[0].ExtraData, maxBytes)
	require.Len(t, decoded.ChainReports[0].OffchainTokenData, 1)
	require.Len(t, decoded.ChainReports[0].OffchainTokenData[0], 1)
	require.Len(t, decoded.ChainReports[0].OffchainTokenData[0][0], maxBytes)
	require.Len(t, decoded.ChainReports[0].Proofs, common.MaxArrayLength)
}
