package codec_test

import (
	"encoding/json"
	"math/big"
	"sync/atomic"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"github.com/smartcontractkit/chainlink-ton/cciplib/ccip/bindings/common"
	"github.com/smartcontractkit/chainlink-ton/cciplib/ton/tlbe"
	"github.com/smartcontractkit/chainlink-ton/cciplib/ton/tvm"
	"github.com/smartcontractkit/chainlink-ton/pkg/bindings/jetton/wallet"
	"github.com/smartcontractkit/chainlink-ton/pkg/bindings/mcms/mcms"
	"github.com/smartcontractkit/chainlink-ton/pkg/bindings/mcms/timelock"
	"github.com/smartcontractkit/chainlink-ton/pkg/ton/codec"
	"github.com/smartcontractkit/chainlink-ton/pkg/ton/codec/resolvers"

	"github.com/xssnick/tonutils-go/address"
	"github.com/xssnick/tonutils-go/tlb"
	"github.com/xssnick/tonutils-go/tvm/cell"
)

type Foo struct {
	_   tlb.Magic  `tlb:"#00000001" json:"-"` //nolint:revive // Ignore opcode tag
	Any *cell.Cell `tlb:"^"`
}

type Bar struct {
	_   tlb.Magic `tlb:"#00000002" json:"-"` //nolint:revive // Ignore opcode tag
	Val *big.Int  `tlb:"## 32"`
}

type Baz struct {
	_   tlb.Magic        `tlb:"#00000003" json:"-"` //nolint:revive // Ignore opcode tag
	Val *address.Address `tlb:"addr"`
}

var TLBs = tvm.MustNewTLBMap([]any{
	Foo{},
	Bar{},
	Baz{},
	wallet.AskToTransfer{},
	mcms.Execute{},
	timelock.ScheduleBatch{},
})

func mustToCell(v any) *cell.Cell {
	c, err := tlb.ToCell(v)
	if err != nil {
		panic(err)
	}
	return c
}

// TODO: add *cell.Dictionary test case
// Shared complex test case
var testMCMSExecuteCell = mustToCell(mcms.Execute{
	QueryID: 31,
	Op: mcms.Op{
		ChainID:  big.NewInt(-14),
		MultiSig: address.MustParseAddr("EQADa3W6G0nSiTV4a6euRA42fU9QxSEnb-WeDpcrtWzA2jM8"),
		Nonce:    42,
		To:       address.MustParseAddr("EQADa3W6G0nSiTV4a6euRA42fU9QxSEnb-WeDpcrtWzA2jM8"),
		Value:    tlb.MustFromTON("1.5"),
		Data: mustToCell(timelock.ScheduleBatch{
			QueryID: 31,
			Calls: common.SnakedCell[timelock.Call]{
				timelock.Call{
					Target: address.MustParseAddr("EQADa3W6G0nSiTV4a6euRA42fU9QxSEnb-WeDpcrtWzA2jM8"),
					Value:  tlb.MustFromTON("0.5"),
					Data: mustToCell(Bar{
						Val: big.NewInt(55555555),
					}),
				},
				timelock.Call{
					Target: address.MustParseAddr("EQADa3W6G0nSiTV4a6euRA42fU9QxSEnb-WeDpcrtWzA2jM8"),
					Value:  tlb.MustFromTON("1.0"),
					Data: mustToCell(Baz{
						Val: address.MustParseAddr("EQADa3W6G0nSiTV4a6euRA42fU9QxSEnb-WeDpcrtWzA2jM8"),
					}),
				},
				timelock.Call{
					Target: address.MustParseAddr("EQADa3W6G0nSiTV4a6euRA42fU9QxSEnb-WeDpcrtWzA2jM8"),
					Value:  tlb.MustFromTON("1.5"),
					Data: mustToCell(wallet.AskToTransfer{
						QueryID:           0,
						JettonAmount:      tlb.MustFromTON("0.02"),
						TransferRecipient: address.MustParseAddr("EQADa3W6G0nSiTV4a6euRA42fU9QxSEnb-WeDpcrtWzA2jM8"),
						// CustomPayload is nil by default.
						ForwardPayload:   mustToCell(Foo{Any: mustToCell(Baz{Val: address.MustParseAddr("EQADa3W6G0nSiTV4a6euRA42fU9QxSEnb-WeDpcrtWzA2jM8")})}),
						ForwardTonAmount: tlb.MustFromTON("0.01"),
					}),
				},
			},
			Predecessor: tlbe.NewUint256(big.NewInt(1111)),
			Salt:        tlbe.NewUint256(big.NewInt(1337)),
			Delay:       10000,
		}),
	},
})

func TestDecodeJSONMapFromCell(t *testing.T) {
	tests := []struct {
		name      string
		cell      *cell.Cell
		wantType  string
		wantMap   map[string]any
		expectErr bool
	}{
		{
			name:     "Decode Foo",
			cell:     mustToCell(Foo{Any: cell.BeginCell().MustStoreBigInt(big.NewInt(42), 256).EndCell()}),
			wantType: "Foo",
			wantMap: map[string]any{
				"Any": "te6cckEBAQEAIgAAQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAqudxe9A==",
			},
			expectErr: false,
		},
		{
			name:     "Decode Bar",
			cell:     mustToCell(Bar{Val: big.NewInt(1234567890)}),
			wantType: "Bar",
			wantMap: map[string]any{
				"Val": float64(1234567890),
			},
			expectErr: false,
		},
		{
			name:     "Decode Baz",
			cell:     mustToCell(Baz{Val: address.MustParseAddr("EQADa3W6G0nSiTV4a6euRA42fU9QxSEnb-WeDpcrtWzA2jM8")}),
			wantType: "Baz",
			wantMap: map[string]any{
				"Val": "EQADa3W6G0nSiTV4a6euRA42fU9QxSEnb-WeDpcrtWzA2jM8",
			},
			expectErr: false,
		},
		{
			name:      "Unknown opcode",
			cell:      cell.BeginCell().MustStoreBigInt(big.NewInt(42), 32).EndCell(), // not matching any TLB
			wantType:  "Cell",
			wantMap:   nil,
			expectErr: false,
		},
		{
			name:      "Nil cell",
			cell:      nil,
			wantType:  "<nil>",
			wantMap:   nil,
			expectErr: false,
		},
		{
			name:      "Empty cell",
			cell:      tvm.EmptyCell,
			wantType:  "Cell",
			wantMap:   nil,
			expectErr: false,
		},
		{
			name:     "Decode Foo with unknown Any",
			cell:     mustToCell(Foo{Any: cell.BeginCell().MustStoreBigInt(big.NewInt(1), 32).EndCell()}), // not matching any TLB
			wantType: "Foo",
			wantMap: map[string]any{
				"Any": "te6cckEBAQEABgAACAAAAAHgg8T9",
			},
			expectErr: false,
		},
		{
			name:     "Decode Foo with Bar in Any",
			cell:     mustToCell(Foo{Any: mustToCell(Bar{Val: big.NewInt(987654321)})}),
			wantType: "Foo",
			wantMap: map[string]any{
				"Any": map[string]any{
					"Val": float64(987654321),
				},
			},
			expectErr: false,
		},
		{
			name:     "Decode Foo with Baz in Any",
			cell:     mustToCell(Foo{Any: mustToCell(Baz{Val: address.MustParseAddr("EQADa3W6G0nSiTV4a6euRA42fU9QxSEnb-WeDpcrtWzA2jM8")})}),
			wantType: "Foo",
			wantMap: map[string]any{
				"Any": map[string]any{
					"Val": "EQADa3W6G0nSiTV4a6euRA42fU9QxSEnb-WeDpcrtWzA2jM8",
				},
			},
			expectErr: false,
		},
		{
			name:     "Decode Foo with empty cell in Any",
			cell:     mustToCell(Foo{Any: tvm.EmptyCell}),
			wantType: "Foo",
			wantMap: map[string]any{
				"Any": "te6cckEBAQEAAgAAAEysuc0=",
			},
			expectErr: false,
		},
		{
			name: "Decode Jetton AskToTransfer with Foo in ForwardPayload",
			cell: mustToCell(wallet.AskToTransfer{
				QueryID:           0,
				JettonAmount:      tlb.MustFromTON("0.02"),
				TransferRecipient: address.MustParseAddr("EQADa3W6G0nSiTV4a6euRA42fU9QxSEnb-WeDpcrtWzA2jM8"),
				// CustomPayload is nil by default.
				ForwardPayload:   mustToCell(Foo{Any: mustToCell(Baz{Val: address.MustParseAddr("EQADa3W6G0nSiTV4a6euRA42fU9QxSEnb-WeDpcrtWzA2jM8")})}),
				ForwardTonAmount: tlb.MustFromTON("0.01"),
			}),
			wantType: "AskToTransfer",
			wantMap: map[string]any{
				"QueryID":           float64(0),
				"JettonAmount":      "20000000",
				"TransferRecipient": "EQADa3W6G0nSiTV4a6euRA42fU9QxSEnb-WeDpcrtWzA2jM8",
				"CustomPayload":     nil,
				"ForwardPayload": map[string]any{
					"Any": map[string]any{
						"Val": "EQADa3W6G0nSiTV4a6euRA42fU9QxSEnb-WeDpcrtWzA2jM8",
					},
				},
				"ForwardTonAmount": "10000000",
				"SendExcessesTo":   "NONE",
			},
			expectErr: false,
		},
		{
			name:     "Decode MCMS Execute > Timelock ScheduleBatch > Op[]s with Bar and Baz in payload",
			cell:     testMCMSExecuteCell,
			wantType: "Execute",
			wantMap: map[string]any{
				"QueryID": float64(31),
				"Op": map[string]any{
					"ChainID":  float64(-14),
					"MultiSig": "EQADa3W6G0nSiTV4a6euRA42fU9QxSEnb-WeDpcrtWzA2jM8",
					"Nonce":    float64(42),
					"To":       "EQADa3W6G0nSiTV4a6euRA42fU9QxSEnb-WeDpcrtWzA2jM8",
					"Value":    "1500000000",
					"Data": map[string]any{
						"QueryID": float64(31),
						"Calls": []any{
							map[string]any{
								"Target": "EQADa3W6G0nSiTV4a6euRA42fU9QxSEnb-WeDpcrtWzA2jM8",
								"Value":  "500000000",
								"Data": map[string]any{
									"Val": float64(55555555),
								},
							},
							map[string]any{
								"Target": "EQADa3W6G0nSiTV4a6euRA42fU9QxSEnb-WeDpcrtWzA2jM8",
								"Value":  "1000000000",
								"Data": map[string]any{
									"Val": "EQADa3W6G0nSiTV4a6euRA42fU9QxSEnb-WeDpcrtWzA2jM8",
								},
							},
							map[string]any{
								"Target": "EQADa3W6G0nSiTV4a6euRA42fU9QxSEnb-WeDpcrtWzA2jM8",
								"Value":  "1500000000",
								"Data": map[string]any{
									"QueryID":           float64(0),
									"JettonAmount":      "20000000",
									"TransferRecipient": "EQADa3W6G0nSiTV4a6euRA42fU9QxSEnb-WeDpcrtWzA2jM8",
									"CustomPayload":     nil,
									"ForwardPayload": map[string]any{
										"Any": map[string]any{
											"Val": "EQADa3W6G0nSiTV4a6euRA42fU9QxSEnb-WeDpcrtWzA2jM8",
										},
									},
									"ForwardTonAmount": "10000000",
									"SendExcessesTo":   "NONE",
								},
							},
						},
						"Predecessor": "0x457",
						"Salt":        "0x539",
						"Delay":       float64(10000),
					},
				},
				"Proof": nil,
			},
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			gotType, norm, err := codec.DecodeTLBValToJSON(tt.cell, TLBs)
			require.NoError(t, err, "failed to DecodeTLBValToJSON")

			if tt.wantMap == nil {
				return // value is not a map
			}

			var gotMap map[string]any
			rawBytes, err := json.Marshal(norm)
			require.NoError(t, err, "failed to marshal decoded message to JSON")
			err = json.Unmarshal(rawBytes, &gotMap)
			require.NoError(t, err, "failed to unmarshal decoded message JSON to map")

			if (err != nil) != tt.expectErr {
				t.Errorf("DecodeTLBValToJSON() error = %v, expectErr %v", err, tt.expectErr)
			}
			if gotType != tt.wantType {
				t.Errorf("DecodeTLBValToJSON() gotType = %v, want %v", gotType, tt.wantType)
			}

			require.Equal(t, tt.wantMap, gotMap, "DecodeTLBValToJSON() gotMap = %v, want %v", gotMap, tt.wantMap)
		})
	}
}

// double decoding test (1) domain TLBs or error, (2) context/payload TLBs
func TestDecodeJSONMapFromCellIteratively(t *testing.T) {
	tests := []struct {
		name      string
		cell      *cell.Cell
		tlbs      tvm.TLBMap
		wantType  string
		wantMap   map[string]any
		expectErr bool
	}{
		{
			name: "Decode MCMS Execute > Timelock ScheduleBatch > Ops - payload TLBs available",
			cell: testMCMSExecuteCell,
			tlbs: tvm.MustNewTLBMap([]any{
				mcms.Execute{},
				Foo{},
				Bar{},
				Baz{},
				wallet.AskToTransfer{},
				timelock.ScheduleBatch{},
			}),
			wantType: "map[string]interface {}",
			wantMap: map[string]any{
				"QueryID": float64(31),
				"Op": map[string]any{
					"ChainID":  float64(-14),
					"MultiSig": "EQADa3W6G0nSiTV4a6euRA42fU9QxSEnb-WeDpcrtWzA2jM8",
					"Nonce":    float64(42),
					"To":       "EQADa3W6G0nSiTV4a6euRA42fU9QxSEnb-WeDpcrtWzA2jM8",
					"Value":    "1500000000",
					"Data": map[string]any{
						"QueryID": float64(31),
						"Calls": []any{
							map[string]any{
								"Target": "EQADa3W6G0nSiTV4a6euRA42fU9QxSEnb-WeDpcrtWzA2jM8",
								"Value":  "500000000",
								"Data": map[string]any{
									"Val": float64(55555555),
								},
							},
							map[string]any{
								"Target": "EQADa3W6G0nSiTV4a6euRA42fU9QxSEnb-WeDpcrtWzA2jM8",
								"Value":  "1000000000",
								"Data": map[string]any{
									"Val": "EQADa3W6G0nSiTV4a6euRA42fU9QxSEnb-WeDpcrtWzA2jM8",
								},
							},
							map[string]any{
								"Target": "EQADa3W6G0nSiTV4a6euRA42fU9QxSEnb-WeDpcrtWzA2jM8",
								"Value":  "1500000000",
								"Data": map[string]any{
									"QueryID":           float64(0),
									"JettonAmount":      "20000000",
									"TransferRecipient": "EQADa3W6G0nSiTV4a6euRA42fU9QxSEnb-WeDpcrtWzA2jM8",
									"CustomPayload":     nil,
									"ForwardPayload": map[string]any{
										"Any": map[string]any{
											"Val": "EQADa3W6G0nSiTV4a6euRA42fU9QxSEnb-WeDpcrtWzA2jM8",
										},
									},
									"ForwardTonAmount": "10000000",
									"SendExcessesTo":   "NONE",
								},
							},
						},
						"Predecessor": "0x457",
						"Salt":        "0x539",
						"Delay":       float64(10000),
					},
				},
				"Proof": nil,
			},
		},
		{
			name: "Decode MCMS Execute > Timelock ScheduleBatch > Ops - payload TLBs (some) NOT available",
			cell: testMCMSExecuteCell,
			tlbs: tvm.MustNewTLBMap([]any{
				mcms.Execute{},
				Foo{},
				Bar{},
				Baz{},
				timelock.ScheduleBatch{},
			}),
			wantType: "map[string]interface {}",
			wantMap: map[string]any{
				"QueryID": float64(31),
				"Op": map[string]any{
					"ChainID":  float64(-14),
					"MultiSig": "EQADa3W6G0nSiTV4a6euRA42fU9QxSEnb-WeDpcrtWzA2jM8",
					"Nonce":    float64(42),
					"To":       "EQADa3W6G0nSiTV4a6euRA42fU9QxSEnb-WeDpcrtWzA2jM8",
					"Value":    "1500000000",
					"Data": map[string]any{
						"QueryID": float64(31),
						"Calls": []any{
							map[string]any{
								"Target": "EQADa3W6G0nSiTV4a6euRA42fU9QxSEnb-WeDpcrtWzA2jM8",
								"Value":  "500000000",
								"Data": map[string]any{
									"Val": float64(55555555),
								},
							},
							map[string]any{
								"Target": "EQADa3W6G0nSiTV4a6euRA42fU9QxSEnb-WeDpcrtWzA2jM8",
								"Value":  "1000000000",
								"Data": map[string]any{
									"Val": "EQADa3W6G0nSiTV4a6euRA42fU9QxSEnb-WeDpcrtWzA2jM8",
								},
							},
							map[string]any{
								"Target": "EQADa3W6G0nSiTV4a6euRA42fU9QxSEnb-WeDpcrtWzA2jM8",
								"Value":  "1500000000",
								"Data":   "te6cckEBAgEAZQABcw+KfqUAAAAAAAAAAEATEtAIAAbW63Q2k6USavDXT1yIHGz6nqGKQk7fyzwdLldq2YG0DmJaAAAAAAMBAEsAAAADgABtbrdDaTpRJq8NdPXIgcbPqeoYpCTt/LPB0uV2rZgbUNAF680=",
							},
						},
						"Predecessor": "0x457",
						"Salt":        "0x539",
						"Delay":       float64(10000),
					},
				},
				"Proof": nil,
			},
		},
		{
			name: "Decode MCMS Execute > Timelock ScheduleBatch > Ops - payload TLBs (most) NOT available",
			cell: testMCMSExecuteCell,
			tlbs: tvm.MustNewTLBMap([]any{
				mcms.Execute{},
				Foo{},
				Bar{},
				Baz{},
			}),
			wantType: "map[string]interface {}",
			wantMap: map[string]any{
				"QueryID": float64(31),
				"Op": map[string]any{
					"ChainID":  float64(-14),
					"MultiSig": "EQADa3W6G0nSiTV4a6euRA42fU9QxSEnb-WeDpcrtWzA2jM8",
					"Nonce":    float64(42),
					"To":       "EQADa3W6G0nSiTV4a6euRA42fU9QxSEnb-WeDpcrtWzA2jM8",
					"Value":    "1500000000",
					"Data":     "te6cckECBQEAATkAAaAJRxj0AAAAAAAAAB8AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAEVwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAU5AAAnEAED44AAbW63Q2k6USavDXT1yIHGz6nqGKQk7fyzwdLldq2YG0g7msoBAADa3W6G0nSiTV4a6euRA42fU9QxSEnb+WeDpcrtWzA2kO5rKAIAAbW63Q2k6USavDXT1yIHGz6nqGKQk7fyzwdLldq2YG0iy0F4BAIEAwAQAAAAAgNPteMBcw+KfqUAAAAAAAAAAEATEtAIAAbW63Q2k6USavDXT1yIHGz6nqGKQk7fyzwdLldq2YG0DmJaAAAAAAMEAEsAAAADgABtbrdDaTpRJq8NdPXIgcbPqeoYpCTt/LPB0uV2rZgbUFnx9dM=",
				},
				"Proof": nil,
			},
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			registry := codec.NewResolverRegistry(
				codec.NewTypedResolver(resolvers.NewCellToStructResolver(tt.tlbs)),
				codec.NewTypedResolver(resolvers.NewStructToMapResolver(tt.tlbs)),
			)
			norm, err := registry.Resolve(tt.cell)
			require.NoError(t, err, "failed to Resolve - tlbs main")

			rawBytes, err := json.Marshal(norm)
			require.NoError(t, err, "failed to marshal decoded message to JSON")

			var gotMap map[string]any
			err = json.Unmarshal(rawBytes, &gotMap)
			require.NoError(t, err, "failed to unmarshal decoded message JSON to map")

			if (err != nil) != tt.expectErr {
				t.Errorf("Resolve() error = %v, expectErr %v", err, tt.expectErr)
			}

			require.Equal(t, tt.wantMap, gotMap, "Resolve() gotMap = %v, want %v", gotMap, tt.wantMap)
		})
	}
}

// dagBranch forms a shared-cell DAG: each node references the same child twice.
// Decoding it must visit each distinct cell once rather than expanding 2^depth
// paths.
type dagBranch struct {
	_     tlb.Magic  `tlb:"#0000000b" json:"-"` //nolint:revive // magic opcode field
	Left  *cell.Cell `tlb:"^"`
	Right *cell.Cell `tlb:"^"`
}

var memoLeafLoads atomic.Int32

type memoLeaf struct {
	_ tlb.Magic `tlb:"#0000000c" json:"-"` //nolint:revive // magic opcode field
}

func (m *memoLeaf) LoadFromCell(_ *cell.Slice) error {
	memoLeafLoads.Add(1)
	return nil
}

func TestDecodeTLBMemoizesDecodedCells(t *testing.T) {
	tlbs := tvm.MustNewTLBMap([]any{memoLeaf{}, dagBranch{}})

	const depth = 100
	root := mustToCell(memoLeaf{})
	for i := 0; i < depth; i++ {
		root = mustToCell(dagBranch{Left: root, Right: root})
	}
	parsed, err := cell.FromBOC(root.ToBOC())
	require.NoError(t, err)

	memoLeafLoads.Store(0)
	done := make(chan error, 1)
	go func() {
		_, _, decodeErr := codec.DecodeTLBValToJSON(parsed, tlbs)
		done <- decodeErr
	}()

	select {
	case err = <-done:
		require.NoError(t, err)
	case <-time.After(time.Second):
		t.Fatal("decoding a shared-cell DAG did not complete in bounded time")
	}
	require.Equal(t, int32(1), memoLeafLoads.Load(), "shared cell must be decoded once")
}

type dupRef struct {
	_   tlb.Magic  `tlb:"#0000000f" json:"-"` //nolint:revive // magic opcode field
	Ref *cell.Cell `tlb:"^"`
}

type dupValA struct {
	_   tlb.Magic `tlb:"#0000000f" json:"-"` //nolint:revive // magic opcode field
	Val uint64    `tlb:"## 64"`
}

type dupValB struct {
	_   tlb.Magic `tlb:"#0000000f" json:"-"` //nolint:revive // magic opcode field
	Val uint64    `tlb:"## 64"`
}

func TestDecodeTLBCellToAnyFallsBackToNextMap(t *testing.T) {
	first := tvm.MustNewTLBMap([]any{dupRef{}})
	second := tvm.MustNewTLBMap([]any{dupValA{}})
	c := mustToCell(dupValA{Val: 42})

	inst, err := codec.DecodeTLBCellToAny(c, first, second)
	require.NoError(t, err)
	require.IsType(t, &dupValA{}, inst)

	typeName, out, err := codec.DecodeTLBValToJSON(c, first, second)
	require.NoError(t, err)
	require.Equal(t, "dupValA", typeName)
	require.Equal(t, uint64(42), out.(map[string]any)["Val"])
}

func TestDecodeTLBCellToAnyUsesFirstMatchingMap(t *testing.T) {
	first := tvm.MustNewTLBMap([]any{dupValA{}})
	second := tvm.MustNewTLBMap([]any{dupValB{}})
	c := mustToCell(dupValA{Val: 42})

	inst, err := codec.DecodeTLBCellToAny(c, first, second)
	require.NoError(t, err)
	require.IsType(t, &dupValA{}, inst)
}

type dupShort struct {
	_   tlb.Magic `tlb:"#0000000f" json:"-"` //nolint:revive // magic opcode field
	Val uint32    `tlb:"## 32"`
}

type dupLong struct {
	_   tlb.Magic `tlb:"#0000000f" json:"-"` //nolint:revive // magic opcode field
	Val uint64    `tlb:"## 64"`
}

func TestDecodeTLBCellToAnyUnknownAcrossMaps(t *testing.T) {
	first := tvm.MustNewTLBMap([]any{dupValA{}})
	second := tvm.MustNewTLBMap([]any{dupValB{}})
	c := cell.BeginCell().MustStoreUInt(0xdeadbeef, 32).EndCell()

	_, err := codec.DecodeTLBCellToAny(c, first, second)
	require.ErrorIs(t, err, codec.ErrUnknownMessage)
}

func TestDecodeTLBCellToAnyAllCandidatesFail(t *testing.T) {
	first := tvm.MustNewTLBMap([]any{dupRef{}})
	second := tvm.MustNewTLBMap([]any{dupRef{}})
	c := mustToCell(dupValA{Val: 42})

	_, err := codec.DecodeTLBCellToAny(c, first, second)
	require.Error(t, err)
	require.NotErrorIs(t, err, codec.ErrUnknownMessage)
}

func TestIsKnownOpcode(t *testing.T) {
	tlbs := tvm.MustNewTLBMap([]any{dupValA{}})
	require.True(t, codec.IsKnownOpcode(mustToCell(dupValA{}), tlbs))

	unknown := cell.BeginCell().MustStoreUInt(0xdeadbeef, 32).EndCell()
	require.False(t, codec.IsKnownOpcode(unknown, tlbs))
	require.False(t, codec.IsKnownOpcode(nil, tlbs))
}

func TestDecodeTLBCellToAnySingleCandidateAllowsTrailingData(t *testing.T) {
	short := tvm.MustNewTLBMap([]any{dupShort{}})
	c := mustToCell(dupLong{Val: 42})

	inst, err := codec.DecodeTLBCellToAny(c, short)
	require.NoError(t, err)
	require.IsType(t, &dupShort{}, inst)
}

func TestDecodeTLBCellToAnyShortCellIsUnknown(t *testing.T) {
	for _, bits := range []uint{1, 8, 31} {
		c := cell.BeginCell().MustStoreUInt(0, bits).EndCell()
		_, err := codec.DecodeTLBCellToAny(c, nil)
		require.ErrorIs(t, err, codec.ErrUnknownMessage, "bits=%d", bits)
	}
}

// A short inline Either payload must be kept as an opaque cell instead of
// failing recursive resolution.
func TestResolveNotificationWithInlineForwardPayload(t *testing.T) {
	addr := address.MustParseAddr("EQADa3W6G0nSiTV4a6euRA42fU9QxSEnb-WeDpcrtWzA2jM8")
	payload := cell.BeginCell().MustStoreUInt(0xaa, 8).EndCell()
	c, err := tlb.ToCell(wallet.TransferNotificationForRecipient{
		QueryID:           1,
		JettonAmount:      tlb.MustFromTON("0.02"),
		TransferInitiator: addr,
		ForwardPayload:    payload,
	})
	require.NoError(t, err)

	registry := codec.NewResolverRegistry(
		codec.NewTypedResolver(resolvers.NewCellToStructResolver(wallet.TLBs)),
		codec.NewTypedResolver(resolvers.NewStructToMapResolver(wallet.TLBs)),
	)
	norm, err := registry.Resolve(c)
	require.NoError(t, err)

	raw, err := json.Marshal(norm)
	require.NoError(t, err)
	var got map[string]any
	require.NoError(t, json.Unmarshal(raw, &got))

	wantRaw, err := json.Marshal(payload)
	require.NoError(t, err)
	var want string
	require.NoError(t, json.Unmarshal(wantRaw, &want))
	require.Equal(t, want, got["ForwardPayload"])
}
