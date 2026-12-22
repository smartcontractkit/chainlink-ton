package tlbe // tlb extras

import (
	"encoding/json"
	"testing"

	"github.com/stretchr/testify/require"
	"github.com/xssnick/tonutils-go/address"
	"github.com/xssnick/tonutils-go/tlb"
	"github.com/xssnick/tonutils-go/tvm/cell"
)

func TestCellJSONRoundTrip(t *testing.T) {
	// Create a sample InternalMessage
	addr := address.MustParseAddr("EQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAM9c")
	body := cell.BeginCell().MustStoreUInt(12345, 32).EndCell()

	internalMsg := tlb.InternalMessage{
		IHRDisabled: true,
		Bounce:      true,
		DstAddr:     addr,
		Amount:      tlb.MustFromTON("1.5"),
		Body:        body,
	}

	// Create a Cell[tlb.InternalMessage]
	c, err := NewCellFrom(internalMsg)
	require.NoError(t, err)
	require.NotNil(t, c)

	// Marshal to JSON
	jsonData, err := json.Marshal(c)
	require.NoError(t, err)
	require.NotEmpty(t, jsonData)

	// Unmarshal from JSON
	var c2 *Cell[tlb.InternalMessage]
	err = json.Unmarshal(jsonData, &c2)
	require.NoError(t, err)

	// Compare cell hashes to ensure the full structure is the same
	// This is the most reliable way to compare the cells
	require.Equal(t, c.MustToCell().Hash(), c2.MustToCell().Hash())

	// Also verify the JSON representation is consistent
	jsonData2, err := json.Marshal(c2)
	require.NoError(t, err)
	require.JSONEq(t, string(jsonData), string(jsonData2))

	// Finally, convert back to value and compare
	msg1, err := c.ToValue()
	require.NoError(t, err)
	msg1c, err := tlb.ToCell(msg1)
	require.NoError(t, err)
	require.Equal(t, c.MustToCell().Hash(), msg1c.Hash())

	msg2, err := c2.ToValue()
	require.NoError(t, err)
	msg2c, err := tlb.ToCell(msg2)
	require.NoError(t, err)
	require.Equal(t, c2.MustToCell().Hash(), msg2c.Hash())
}

func TestCellRejectsPointerTypes(t *testing.T) {
	// Attempt to create a Cell with a pointer type parameter
	addr := address.MustParseAddr("EQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAM9c")
	body := cell.BeginCell().MustStoreUInt(54321, 32).EndCell()

	internalMsg := &tlb.InternalMessage{
		IHRDisabled: true,
		Bounce:      false,
		DstAddr:     addr,
		Amount:      tlb.MustFromTON("0.5"),
		Body:        body,
	}

	// This should fail with a clear error message
	_, err := NewCellFrom(internalMsg) // internalMsg is *tlb.InternalMessage, so T = *tlb.InternalMessage
	require.Error(t, err)
	require.Contains(t, err.Error(), "must be a value type, not a pointer type")
}

// ToCell backs Dict key/value encoding: Dict.AsDictionary calls it for every
// key and value, and lookupDictKeyBits accepts uint/int and named integer
// kinds. No current Dict uses those kinds, so this guards the helper contract
// and the latent Dict path.
func TestToCellIntegerKinds(t *testing.T) {
	type namedUint8 uint8
	type namedUint64 uint64
	type namedInt16 int16

	tests := []struct {
		name   string
		v      any
		bits   uint
		uvalue uint64
		ivalue int64
		signed bool
	}{
		{"uint", uint(42), 64, 42, 0, false},
		{"int", int(-42), 64, 0, -42, true},
		{"named uint8", namedUint8(42), 8, 42, 0, false},
		{"named uint64", namedUint64(42), 64, 42, 0, false},
		{"named int16", namedInt16(-42), 16, 0, -42, true},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			var c *cell.Cell
			var err error
			require.NotPanics(t, func() { c, err = ToCell(tt.v) })
			require.NoError(t, err)
			require.Equal(t, tt.bits, c.BitsSize())

			s, err := c.BeginParse()
			require.NoError(t, err)
			if tt.signed {
				var got int64
				got, err = s.LoadInt(tt.bits)
				require.NoError(t, err)
				require.Equal(t, tt.ivalue, got)
				return
			}
			got, err := s.LoadUInt(tt.bits)
			require.NoError(t, err)
			require.Equal(t, tt.uvalue, got)
		})
	}

	t.Run("nil", func(t *testing.T) {
		_, err := ToCell(nil)
		require.Error(t, err)
	})
}
