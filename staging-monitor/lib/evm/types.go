package evm

import (
	"github.com/smartcontractkit/chainlink-ccip/chains/evm/gobindings/generated/v1_2_0/router"
	"github.com/smartcontractkit/chainlink-ccip/chains/evm/gobindings/generated/v1_6_0/onramp"
)

var RouterABI = router.RouterABI
var OnRampABI = onramp.OnRampABI

// MessageReceived event ABI
const MessageReceivedEventABI = `[{
	"anonymous":false,
	"inputs":[
		{
			"indexed":false,
			"internalType":"bytes32",
			"name":"messageId",
			"type":"bytes32"
		},
		{
			"indexed":false,
			"internalType":"uint64",
			"name":"sourceChainSelector",
			"type":"uint64"
		},
		{
			"indexed":false,
			"internalType":"bytes",
			"name":"sender",
			"type":"bytes"
		},
		{
			"indexed":false,
			"internalType":"bytes",
			"name":"data",
			"type":"bytes"
		},
		{
			"components":[
				{
					"internalType":"address",
					"name":"token",
					"type":"address"
				},
				{
					"internalType":"uint256",
					"name":"amount",
					"type":"uint256"
				}
			],
			"indexed":false,
			"internalType":"struct Client.EVMTokenAmount[]",
			"name":"destTokenAmounts",
			"type":"tuple[]"
		}
	],
	"name":"MessageReceived",
	"type":"event"
}]`

// MessageReceivedEvent represents the MessageReceived event structure
type MessageReceivedEvent struct {
	MessageID           [32]byte                      `abi:"messageId"`
	SourceChainSelector uint64                        `abi:"sourceChainSelector"`
	Sender              []byte                        `abi:"sender"`
	Data                []byte                        `abi:"data"`
	DestTokenAmounts    []router.ClientEVMTokenAmount `abi:"destTokenAmounts"`
}

const ERC20ABI = `[
	{"type":"function","name":"balanceOf","stateMutability":"view","inputs":[{"name":"account","type":"address"}],"outputs":[{"name":"","type":"uint256"}]},
	{"type":"function","name":"allowance","stateMutability":"view","inputs":[{"name":"owner","type":"address"},{"name":"spender","type":"address"}],"outputs":[{"name":"","type":"uint256"}]},
	{"type":"function","name":"decimals","stateMutability":"view","inputs":[],"outputs":[{"name":"","type":"uint8"}]},
	{"type":"function","name":"approve","stateMutability":"nonpayable","inputs":[{"name":"spender","type":"address"},{"name":"amount","type":"uint256"}],"outputs":[{"name":"","type":"bool"}]},
	{"type":"event","name":"Transfer","anonymous":false,"inputs":[{"name":"from","type":"address","indexed":true},{"name":"to","type":"address","indexed":true},{"name":"value","type":"uint256","indexed":false}]}
]`
