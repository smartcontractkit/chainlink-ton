package sequences

import (
	"context"
	"encoding/binary"
	"errors"
	"fmt"
	"math/big"
	"strconv"
	"strings"

	"github.com/Masterminds/semver/v3"

	"github.com/xssnick/tonutils-go/address"
	"github.com/xssnick/tonutils-go/tlb"
	"github.com/xssnick/tonutils-go/ton"
	"github.com/xssnick/tonutils-go/tvm/cell"

	mcmstypes "github.com/smartcontractkit/mcms/types"

	cldf_chain "github.com/smartcontractkit/chainlink-deployments-framework/chain"
	cldf_ton "github.com/smartcontractkit/chainlink-deployments-framework/chain/ton"
	"github.com/smartcontractkit/chainlink-deployments-framework/datastore"
	cldf "github.com/smartcontractkit/chainlink-deployments-framework/deployment"
	cldf_ops "github.com/smartcontractkit/chainlink-deployments-framework/operations"

	tokensapi "github.com/smartcontractkit/chainlink-ccip/deployment/tokens"
	"github.com/smartcontractkit/chainlink-ccip/deployment/utils/sequences"

	"github.com/smartcontractkit/chainlink-ton/deployment/pkg/dep"
	opsmcms "github.com/smartcontractkit/chainlink-ton/deployment/pkg/ops/mcms"
	opston "github.com/smartcontractkit/chainlink-ton/deployment/pkg/ops/ton"
	tonstate "github.com/smartcontractkit/chainlink-ton/deployment/state"
	"github.com/smartcontractkit/chainlink-ton/deployment/utils"
	"github.com/smartcontractkit/chainlink-ton/deployment/utils/operation"

	"github.com/smartcontractkit/chainlink-ton/cciplib/ton/tlbe"
	cciptvm "github.com/smartcontractkit/chainlink-ton/cciplib/ton/tvm"
	"github.com/smartcontractkit/chainlink-ton/pkg/bindings"
	jettoncommon "github.com/smartcontractkit/chainlink-ton/pkg/bindings/jetton"
	"github.com/smartcontractkit/chainlink-ton/pkg/bindings/jetton/minter"
	jettonwallet "github.com/smartcontractkit/chainlink-ton/pkg/bindings/jetton/wallet"
	"github.com/smartcontractkit/chainlink-ton/pkg/bindings/lib/access/rbac"
	"github.com/smartcontractkit/chainlink-ton/pkg/ccip/bindings/ownable2step"
	"github.com/smartcontractkit/chainlink-ton/pkg/ccip/bindings/rmnremote"
	"github.com/smartcontractkit/chainlink-ton/pkg/ccip/bindings/tokenpool"
	"github.com/smartcontractkit/chainlink-ton/pkg/ccip/bindings/tokenpool/lockbox"
	"github.com/smartcontractkit/chainlink-ton/pkg/ccip/bindings/tokenpool/lockreleaselockbox"
	ccipcodec "github.com/smartcontractkit/chainlink-ton/pkg/ccip/codec"
	"github.com/smartcontractkit/chainlink-ton/pkg/ton/codec"
	"github.com/smartcontractkit/chainlink-ton/pkg/ton/tracetracking"
	ton_tvm "github.com/smartcontractkit/chainlink-ton/pkg/ton/tvm"
)

const (
	defaultJettonDeployCoin = "1.0"

	defaultJettonContentURI = "smartcontract.com"

	// jettonDecimalsLabelPrefix labels the jetton's datastore ref with its decimals, which the
	// minter does not store on-chain and the pool needs at deploy time.
	jettonDecimalsLabelPrefix = "decimals:"

	// defaultJettonMintCoin is the TON value attached to a MintNewJettons message; it must
	// cover the forwarded amount plus gas for deploying the recipient's jetton wallet.
	defaultJettonMintCoin = "0.1"

	defaultJettonMintForwardCoin = "0.05"

	// defaultJettonDecimals is used when the pool cannot be read. TON jettons commonly use 9 decimals.
	defaultJettonDecimals uint8 = 9
)

// TonTokenAdapter implements tokensapi.TokenAdapter for TON at CCIP v1.6.0. Writes that need the
// timelock are returned as MCMS batch operations.
type TonTokenAdapter struct {
	// Package defaults to utils.ContractsVersionLocal.
	Package string
}

var _ tokensapi.TokenAdapter = (*TonTokenAdapter)(nil)
var _ tokensapi.RateLimitReaderAdapter = (*TonTokenAdapter)(nil)

var defaultTonTokenAdapter = NewTonTokenAdapter()

func NewTonTokenAdapter() *TonTokenAdapter {
	return &TonTokenAdapter{}
}

// SetTonTokenAdapterContractsPackage sets the contracts package the registered TON token adapter
// deploys from, e.g. "github.com/smartcontractkit/chainlink-ton@contracts/1.6.3+aba6aab4e355".
// CLD should call this during pipeline setup: the default is the local build used by devenv.
func SetTonTokenAdapterContractsPackage(pkg string) {
	defaultTonTokenAdapter.Package = pkg
}

func (a *TonTokenAdapter) contractsPackage() string {
	if a.Package == "" {
		return utils.ContractsVersionLocal
	}
	return a.Package
}

// ---------------------------------------------------------------------------
// Derivation helpers
// ---------------------------------------------------------------------------

func (a *TonTokenAdapter) AddressRefToBytes(ref datastore.AddressRef) ([]byte, error) {
	if ref.Address == "" {
		return nil, errors.New("empty address in ref")
	}
	addrCodec := ccipcodec.NewAddressCodec()
	raw, err := addrCodec.AddressStringToBytes(ref.Address)
	if err != nil {
		return nil, fmt.Errorf("failed to convert TON address %q to bytes: %w", ref.Address, err)
	}
	return raw, nil
}

// DeriveTokenAddress falls back to the jetton minter sharing the pool's qualifier when the pool cannot be read.
func (a *TonTokenAdapter) DeriveTokenAddress(e cldf.Environment, chainSelector uint64, poolRef datastore.AddressRef) (string, error) {
	if token, err := readPoolGetter(e, chainSelector, poolRef, tokenpool.GetToken); err == nil {
		return token.String(), nil
	}
	candidates := e.DataStore.Addresses().Filter(
		datastore.AddressRefByChainSelector(chainSelector),
		datastore.AddressRefByType(datastore.ContractType(bindings.ShortJettonMinter)),
		datastore.AddressRefByQualifier(poolRef.Qualifier),
	)
	switch len(candidates) {
	case 0:
		return "", fmt.Errorf("no jetton minter found in datastore for chain %d and qualifier %q", chainSelector, poolRef.Qualifier)
	case 1:
		return candidates[0].Address, nil
	default:
		return "", fmt.Errorf("multiple jetton minters found in datastore for chain %d and qualifier %q", chainSelector, poolRef.Qualifier)
	}
}

func (a *TonTokenAdapter) DeriveTokenDecimals(e cldf.Environment, chainSelector uint64, poolRef datastore.AddressRef, token []byte) (uint8, error) {
	if decimals, err := readPoolGetter(e, chainSelector, poolRef, tokenpool.GetTokenDecimals); err == nil {
		return decimals, nil
	}
	return defaultJettonDecimals, nil
}

func readPoolGetter[T any](e cldf.Environment, chainSelector uint64, poolRef datastore.AddressRef, getter cciptvm.Getter[cciptvm.NoArgs, T]) (T, error) {
	var zero T
	chain, ok := e.BlockChains.TonChains()[chainSelector]
	if !ok || poolRef.Address == "" {
		return zero, errors.New("pool not readable")
	}
	poolAddr, err := address.ParseAddr(poolRef.Address)
	if err != nil {
		return zero, err
	}
	return ton_tvm.CallGetterLatest(e.GetContext(), chain.Client, poolAddr, getter)
}

// DeriveTokenPoolCounterpart is the identity for TON: the pool address IS the deployed
// address (no PDA derivation like Solana).
func (a *TonTokenAdapter) DeriveTokenPoolCounterpart(e cldf.Environment, chainSelector uint64, tokenPool []byte, token []byte) ([]byte, error) {
	return tokenPool, nil
}

func (a *TonTokenAdapter) DeployTokenVerify(e cldf.Environment, in tokensapi.DeployTokenInput) error {
	if in.Type != bindings.ShortJettonMinter {
		return fmt.Errorf("unsupported token type %q for TON; only %q is supported", in.Type, bindings.ShortJettonMinter)
	}
	if in.ExternalAdmin != "" {
		if _, err := address.ParseAddr(in.ExternalAdmin); err != nil {
			return fmt.Errorf("invalid external admin %q: %w", in.ExternalAdmin, err)
		}
	}
	return nil
}

// ---------------------------------------------------------------------------
// Write-side sequences
// ---------------------------------------------------------------------------

// DeployToken deploys a jetton (TEP-74 minter + wallet code) on TON. A jetton already recorded in
// the datastore under the same symbol is reused. The deployer is the admin while pre-minting;
// afterwards admin is handed to ExternalAdmin, which claims it (planned when it is the timelock).
func (a *TonTokenAdapter) DeployToken() *cldf_ops.Sequence[tokensapi.DeployTokenInput, sequences.OnChainOutput, cldf_chain.BlockChains] {
	return cldf_ops.NewSequence(
		"ton/sequences/ccip/tooling-api/token-adapter/deploy-token",
		semver.MustParse("1.6.0"),
		"Deploys a jetton (minter + wallet code) on a TON chain",
		func(b cldf_ops.Bundle, chains cldf_chain.BlockChains, input tokensapi.DeployTokenInput) (sequences.OnChainOutput, error) {
			chain, ok := chains.TonChains()[input.ChainSelector]
			if !ok {
				return sequences.OnChainOutput{}, fmt.Errorf("chain %d not found or not a TON chain", input.ChainSelector)
			}
			// TODO[TOOLING-TT-DEPLOYMENT]: [NONEVM-6573] We should check the Type value in the DeployTokenInput to decide wether we deploy this standard token, wGram, or a cross-chain token implementation
			if input.Type != bindings.ShortJettonMinter {
				return sequences.OnChainOutput{}, fmt.Errorf("unsupported token type %q for TON; only %q is supported", input.Type, bindings.ShortJettonMinter)
			}
			ctx := b.GetContext()

			existing, found, err := existingTokenRef(input)
			if err != nil {
				return sequences.OnChainOutput{}, err
			}
			if found {
				b.Logger.Infow("Jetton already deployed, reusing it", "symbol", input.Symbol, "address", existing.Address)
				return reuseJetton(b, chain, existing, input)
			}

			compiledContracts, err := utils.RetrieveCompiledTONContracts(ctx, b.Logger, &utils.RetrieveCompiledContractsOpts{
				Package:   a.contractsPackage(),
				Contracts: []ton_tvm.FullyQualifiedName{bindings.TypeJettonMinter, bindings.TypeJettonWallet},
			})
			if err != nil {
				return sequences.OnChainOutput{}, fmt.Errorf("failed to retrieve contracts: %w", err)
			}
			compiledWallet := compiledContracts[bindings.TypeJettonWallet]
			compiledMinter := compiledContracts[bindings.TypeJettonMinter]

			deployer := chain.Wallet.WalletAddress()
			initData, err := tlb.ToCell(minter.InitData{
				TotalSupply:   tlb.ZeroCoins,
				Admin:         deployer,
				TransferAdmin: nil,
				WalletCode:    compiledWallet.Code,
				// The content is part of the minter address, so it includes the symbol to keep
				// distinct tokens from the same deployer at distinct addresses.
				JettonContent: buildOffchainJettonContent(defaultJettonContentURI + "/" + input.Symbol),
			})
			if err != nil {
				return sequences.OnChainOutput{}, fmt.Errorf("failed to build jetton init data: %w", err)
			}
			minterAddr := tlb.StateInit{Code: compiledMinter.Code, Data: initData}.CalcAddress(0)

			active, err := isAccountActive(ctx, chain.Client, minterAddr)
			if err != nil {
				return sequences.OnChainOutput{}, err
			}
			if active {
				b.Logger.Infow("Jetton minter already deployed at its derived address, reusing it", "address", minterAddr.String())
			} else {
				// The pinned jetton minter does not accept the 32-bit top-up form.
				var topUpMsg *cell.Cell
				if topUpMsg, err = tlb.ToCell(jettoncommon.TopUpTons{}); err != nil {
					return sequences.OnChainOutput{}, fmt.Errorf("failed to build jetton deploy body: %w", err)
				}
				conn := tracetracking.NewSignedAPIClient(chain.Client, *chain.Wallet)
				if minterAddr, _, err = conn.DeployActivateOnlyAndWaitForTrace(ctx, compiledMinter.Code, initData, tlb.MustFromTON(defaultJettonDeployCoin), topUpMsg); err != nil {
					return sequences.OnChainOutput{}, fmt.Errorf("failed to deploy jetton minter: %w", err)
				}
			}

			batchOps, err := settleJetton(b, chain, minterAddr, input)
			if err != nil {
				return sequences.OnChainOutput{}, err
			}

			return sequences.OnChainOutput{
				Addresses: []datastore.AddressRef{{
					Address:       minterAddr.String(),
					ChainSelector: input.ChainSelector,
					Type:          datastore.ContractType(bindings.ShortJettonMinter),
					Version:       semver.MustParse("1.0.0"),
					Qualifier:     input.Symbol,
					Labels: datastore.NewLabelSet(
						"package:github.com/smartcontractkit/chainlink-ton/jetton",
						jettonDecimalsLabelPrefix+strconv.Itoa(int(input.Decimals)),
					),
				}},
				BatchOps: batchOps,
			}, nil
		},
	)
}

func reuseJetton(b cldf_ops.Bundle, chain cldf_ton.Chain, ref datastore.AddressRef, input tokensapi.DeployTokenInput) (sequences.OnChainOutput, error) {
	minterAddr, err := address.ParseAddr(ref.Address)
	if err != nil {
		return sequences.OnChainOutput{}, fmt.Errorf("failed to parse jetton address %q: %w", ref.Address, err)
	}
	batchOps, err := settleJetton(b, chain, minterAddr, input)
	if err != nil {
		return sequences.OnChainOutput{}, err
	}
	return sequences.OnChainOutput{Addresses: []datastore.AddressRef{ref}, BatchOps: batchOps}, nil
}

// settleJetton pre-mints while the deployer is the jetton admin, then hands the admin over to
// ExternalAdmin. It also runs on reused jettons, so an interrupted hand-over is completed.
func settleJetton(b cldf_ops.Bundle, chain cldf_ton.Chain, minterAddr *address.Address, input tokensapi.DeployTokenInput) ([]mcmstypes.BatchOperation, error) {
	tx, err := newTokenTx(b, chain, input.ExistingDataStore)
	if err != nil {
		return nil, err
	}
	data, err := ton_tvm.CallGetterLatest(b.GetContext(), chain.Client, minterAddr, minter.GetJettonData)
	if err != nil {
		return nil, fmt.Errorf("failed to read jetton data of %s: %w", minterAddr, err)
	}
	admin := data.Admin
	if input.PreMint != nil && *input.PreMint > 0 {
		if tx.isDeployer(admin) {
			if err = preMint(b, tx, minterAddr, input); err != nil {
				return nil, err
			}
		} else {
			b.Logger.Warnw("Skipping pre-mint: the deployer is not the jetton admin", "jetton", minterAddr.String(), "admin", admin.String())
		}
	}
	if err = handOverJettonAdmin(tx, minterAddr, admin, input); err != nil {
		return nil, err
	}
	return tx.batchOps, nil
}

// tokenDecimalsFromRef reads the decimals label DeployToken puts on the jetton ref, looking the ref
// up by address when the given one carries no labels.
func tokenDecimalsFromRef(b cldf_ops.Bundle, ds datastore.DataStore, ref datastore.AddressRef) uint8 {
	refs := []datastore.AddressRef{ref}
	if ds != nil {
		refs = append(refs, ds.Addresses().Filter(
			datastore.AddressRefByChainSelector(ref.ChainSelector),
			datastore.AddressRefByAddress(ref.Address),
		)...)
	}
	for _, r := range refs {
		for _, label := range r.Labels.List() {
			if v, ok := strings.CutPrefix(label, jettonDecimalsLabelPrefix); ok {
				if d, err := strconv.ParseUint(v, 10, 8); err == nil {
					return uint8(d)
				}
			}
		}
	}
	b.Logger.Warnw("Token decimals unknown, assuming the default", "token", ref.Address, "decimals", defaultJettonDecimals)
	return defaultJettonDecimals
}

func existingTokenRef(input tokensapi.DeployTokenInput) (datastore.AddressRef, bool, error) {
	if input.ExistingDataStore == nil {
		return datastore.AddressRef{}, false, nil
	}
	refs := input.ExistingDataStore.Addresses().Filter(
		datastore.AddressRefByChainSelector(input.ChainSelector),
		datastore.AddressRefByType(datastore.ContractType(bindings.ShortJettonMinter)),
		datastore.AddressRefByQualifier(input.Symbol),
	)
	switch len(refs) {
	case 0:
		return datastore.AddressRef{}, false, nil
	case 1:
		return refs[0], true, nil
	default:
		return datastore.AddressRef{}, false, fmt.Errorf("found %d jettons with symbol %q on chain %d in the datastore, expected at most one", len(refs), input.Symbol, input.ChainSelector)
	}
}

// preMint mints PreMint whole tokens to the first sender (or the deployer), unless that account
// already holds at least that much, which is the case when re-running.
func preMint(b cldf_ops.Bundle, tx *tokenTx, minterAddr *address.Address, input tokensapi.DeployTokenInput) error {
	ctx := b.GetContext()
	client := tx.chain.Client
	recipient := tx.deployer()
	if len(input.Senders) > 0 && input.Senders[0] != "" {
		parsed, err := address.ParseAddr(input.Senders[0])
		if err != nil {
			return fmt.Errorf("failed to parse pre-mint recipient %q: %w", input.Senders[0], err)
		}
		recipient = parsed
	}

	mintBaseUnits := new(big.Int).Mul(
		new(big.Int).SetUint64(*input.PreMint),
		new(big.Int).Exp(big.NewInt(10), big.NewInt(int64(input.Decimals)), nil),
	)
	balanceBefore, err := jettonBalance(ctx, client, minterAddr, recipient)
	if err != nil {
		return err
	}
	if balanceBefore.Cmp(mintBaseUnits) >= 0 {
		b.Logger.Infow("Pre-mint recipient already holds the pre-mint amount, skipping", "recipient", recipient.String())
		return nil
	}

	mintAmount, err := tlb.FromNano(mintBaseUnits, int(input.Decimals))
	if err != nil {
		return fmt.Errorf("failed to build pre-mint amount: %w", err)
	}
	queryID, err := ton_tvm.RandomQueryID()
	if err != nil {
		return err
	}
	err = tx.send(fmt.Sprintf("pre-mint %d tokens to %s", *input.PreMint, recipient), []opston.InternalMessage[any]{{
		Bounce:  true,
		DstAddr: minterAddr,
		Amount:  tlb.MustFromTON(defaultJettonMintCoin),
		Body: codec.MustWrapMessage[any](bindings.TypeJettonMinter, minter.MintNewJettons{
			QueryID:       queryID,
			MintRecipient: recipient,
			TonAmount:     tlb.MustFromTON(defaultJettonMintForwardCoin),
			InternalTransferMsg: jettonwallet.InternalTransferStep{
				QueryID:           queryID,
				JettonAmount:      mintAmount,
				TransferInitiator: tx.deployer(),
				SendExcessesTo:    tx.deployer(),
				ForwardTonAmount:  tlb.ZeroCoins,
			},
		}),
	}})
	if err != nil {
		return err
	}

	balanceAfter, err := jettonBalance(ctx, client, minterAddr, recipient)
	if err != nil {
		return err
	}
	if minted := new(big.Int).Sub(balanceAfter, balanceBefore); minted.Cmp(mintBaseUnits) != 0 {
		return fmt.Errorf("pre-mint balance mismatch for %s: expected +%s base units, got +%s", recipient, mintBaseUnits, minted)
	}
	return nil
}

// handOverJettonAdmin proposes ExternalAdmin as the jetton admin. The TEP-74 minter makes the new
// admin claim the role, which we plan when it is the timelock.
func handOverJettonAdmin(tx *tokenTx, minterAddr, currentAdmin *address.Address, input tokensapi.DeployTokenInput) error {
	if input.ExternalAdmin == "" {
		return nil
	}
	newAdmin, err := address.ParseAddr(input.ExternalAdmin)
	if err != nil {
		return fmt.Errorf("invalid external admin %q: %w", input.ExternalAdmin, err)
	}
	if sameAddress(currentAdmin, newAdmin) {
		return nil
	}
	if !tx.isDeployer(currentAdmin) {
		return fmt.Errorf("jetton %s is administered by %v, not the deployer, so its admin cannot be changed to %s", minterAddr, currentAdmin, newAdmin)
	}
	if input.TimelockAddress != "" && tx.timelock == nil {
		if tx.timelock, err = address.ParseAddr(input.TimelockAddress); err != nil {
			return fmt.Errorf("invalid timelock address %q: %w", input.TimelockAddress, err)
		}
	}

	queryID, err := ton_tvm.RandomQueryID()
	if err != nil {
		return err
	}
	if err = tx.send(fmt.Sprintf("propose %s as admin of jetton %s", newAdmin, minterAddr), []opston.InternalMessage[any]{{
		Bounce:  true,
		DstAddr: minterAddr,
		Amount:  tlb.MustFromTON("0.05"),
		Body:    codec.MustWrapMessage[any](bindings.TypeJettonMinter, minter.ChangeMinterAdmin{QueryID: queryID, NewAdminAddress: newAdmin}),
	}}); err != nil {
		return err
	}

	if !tx.isTimelock(newAdmin) {
		tx.b.Logger.Infow("Proposed an external jetton admin; it must claim the role itself", "jetton", minterAddr.String(), "admin", newAdmin.String())
		return nil
	}
	_, err = tx.execute(newAdmin, fmt.Sprintf("claim admin of jetton %s", minterAddr), opsmcms.OperationMetadata{
		ContractType:     bindings.ShortJettonMinter,
		ContractTypeFull: bindings.TypeJettonMinter,
		Tags:             []string{},
	}, opston.InternalMessage[any]{
		Bounce:  true,
		DstAddr: minterAddr,
		Amount:  tlb.MustFromTON("0.05"),
		Body:    codec.MustWrapMessage[any](bindings.TypeJettonMinter, minter.ClaimMinterAdmin{QueryID: queryID}),
	})
	return err
}

// DeployTokenPoolForToken deploys a LockReleaseLockboxTokenPool and its JettonLockBox. Both
// addresses are derived from their storage, so a re-run with the same inputs reuses what an
// earlier run deployed.
func (a *TonTokenAdapter) DeployTokenPoolForToken() *cldf_ops.Sequence[tokensapi.DeployTokenPoolInput, sequences.OnChainOutput, cldf_chain.BlockChains] {
	return cldf_ops.NewSequence(
		"ton/sequences/ccip/tooling-api/token-adapter/deploy-token-pool",
		semver.MustParse("1.6.0"),
		"Deploys a LockReleaseLockboxTokenPool for a jetton on a TON chain",
		func(b cldf_ops.Bundle, chains cldf_chain.BlockChains, input tokensapi.DeployTokenPoolInput) (sequences.OnChainOutput, error) {
			chain, ok := chains.TonChains()[input.ChainSelector]
			if !ok {
				return sequences.OnChainOutput{}, fmt.Errorf("chain %d not found or not a TON chain", input.ChainSelector)
			}
			if input.TokenRef == nil {
				return sequences.OnChainOutput{}, errors.New("token ref is required to deploy a TON token pool")
			}
			ctx := b.GetContext()
			tokenAddr, err := address.ParseAddr(input.TokenRef.Address)
			if err != nil {
				return sequences.OnChainOutput{}, fmt.Errorf("failed to parse token ref address %q: %w", input.TokenRef.Address, err)
			}

			stateCCIP, err := tonstate.LoadCCIPOnChainStateUsingDataStore(input.ExistingDataStore, input.ChainSelector)
			if err != nil {
				return sequences.OnChainOutput{}, fmt.Errorf("failed to load TON CCIP state for chain %d: %w", input.ChainSelector, err)
			}
			dp, err := dep.NewDependencyProvider(dep.Provide(chain), dep.Provide(stateCCIP))
			if err != nil {
				return sequences.OnChainOutput{}, fmt.Errorf("failed to create dependency provider: %w", err)
			}

			compiledContracts, err := utils.RetrieveCompiledTONContracts(ctx, b.Logger, &utils.RetrieveCompiledContractsOpts{
				Package: a.contractsPackage(),
				Contracts: []ton_tvm.FullyQualifiedName{
					bindings.TypeLockReleaseLockboxTokenPool,
					bindings.TypeJettonLockBox,
					bindings.TypeJettonWallet,
				},
			})
			if err != nil {
				return sequences.OnChainOutput{}, fmt.Errorf("failed to retrieve token pool contracts: %w", err)
			}
			compiled := compiledContracts[bindings.TypeLockReleaseLockboxTokenPool]
			compiled.Metadata.ID = bindings.TypeLockReleaseLockboxTokenPool
			compiledLockBox := compiledContracts[bindings.TypeJettonLockBox]
			compiledWallet := compiledContracts[bindings.TypeJettonWallet]

			// The deployer owns the pool and administers the lockbox until UpdateAuthorities hands
			// them to the timelock, since configuring them needs those permissions.
			owner := chain.Wallet.WalletAddress()

			routerAddr := stateCCIP.Router
			if input.RouterRef != nil && input.RouterRef.Address != "" {
				parsedRouter, routerErr := address.ParseAddr(input.RouterRef.Address)
				if routerErr != nil {
					return sequences.OnChainOutput{}, fmt.Errorf("failed to parse router ref address %q: %w", input.RouterRef.Address, routerErr)
				}
				routerAddr = *parsedRouter
			}
			rateLimitAdmin, err := parseMaybeAddr(input.RateLimitAdmin)
			if err != nil {
				return sequences.OnChainOutput{}, fmt.Errorf("failed to parse rate limit admin address: %w", err)
			}
			feeAdmin, err := parseMaybeAddr(input.FeeAdmin)
			if err != nil {
				return sequences.OnChainOutput{}, fmt.Errorf("failed to parse fee admin address: %w", err)
			}
			rawFinality := input.AllowedFinalityConfig.Raw()
			allowedFinality := binary.BigEndian.Uint32(rawFinality[:])

			// Mirrors the TokenPool_Data layout in contracts/contracts/ccip/pools/lib/token_pool.
			// Remote chain configs are populated later via ApplyChainUpdates. An unseeded curse
			// policy matches `CursePolicy.empty()`: the pool owner implicitly bears both curse roles.
			decimals := tokenDecimalsFromRef(b, input.ExistingDataStore, *input.TokenRef)
			poolData := tokenpool.Storage{
				AdminConfig: tokenpool.AdminConfig{
					Ownable: ownable2step.Storage{Owner: owner},
					DynamicConfig: tokenpool.DynamicConfig{
						Router:         &routerAddr,
						RateLimitAdmin: rateLimitAdmin,
						FeeAdmin:       feeAdmin,
					},
					AllowedDepositNamespaces: tlbe.NewEmptyDict[uint32, struct{}](),
					JettonClient: tokenpool.JettonClient{
						MasterAddress:    tokenAddr,
						JettonWalletCode: compiledWallet.Code,
					},
					AllowedFinalityConfig: allowedFinality,
				},
				LocalPolicy: tokenpool.LocalPolicy{
					CursePolicy: tokenpool.CursePolicy{
						Admin: ownable2step.Storage{
							Owner:        owner,
							PendingOwner: address.NewAddressNone(),
						},
						RBAC: rmnremote.EmptyAccessControlData(),
						CursedSubjects: tokenpool.CursedSubjects{
							Data: tlbe.NewEmptyDict[tlbe.Uint128, struct{}](),
						},
					},
				},
				TokenDecimals: decimals,
				AccruedFees:   tlb.ZeroCoins,
			}

			// `walletAddress` stays null in the deployed lockbox storage: its init handler writes
			// it from the init message, so the lockbox address does not depend on it.
			// Each pool gets its own lockbox: the ID is derived from the pool's parameters, so a
			// re-run with the same inputs finds the same lockbox and a different pool never shares it.
			poolDataCell, err := tlb.ToCell(poolData)
			if err != nil {
				return sequences.OnChainOutput{}, fmt.Errorf("failed to pack token pool data: %w", err)
			}
			lockBoxData := lockbox.Storage{
				ID:            binary.BigEndian.Uint64(poolDataCell.Hash()[:8]),
				Initializer:   owner,
				MinterAddress: tokenAddr,
				RBAC:          rbac.Data{Roles: tlbe.NewEmptyDict[tlbe.Uint256, rbac.RoleRef]()},
			}
			lockBoxDataCell, err := tlb.ToCell(lockBoxData)
			if err != nil {
				return sequences.OnChainOutput{}, fmt.Errorf("failed to pack jetton lockbox data: %w", err)
			}
			lockBoxAddr := tlb.StateInit{Code: compiledLockBox.Code, Data: lockBoxDataCell}.CalcAddress(0)

			// LockReleaseLockboxTokenPool's storage is `poolData: Cell<TokenPool_Data>`, so the
			// pool data has to go behind a ref.
			storage := lockreleaselockbox.Storage{PoolData: poolData, Lockbox: lockBoxAddr}
			poolStorageCell, err := tlb.ToCell(storage)
			if err != nil {
				return sequences.OnChainOutput{}, fmt.Errorf("failed to pack token pool storage: %w", err)
			}
			poolAddr := tlb.StateInit{Code: compiled.Code, Data: poolStorageCell}.CalcAddress(0)

			poolRef := datastore.AddressRef{
				Address:       poolAddr.String(),
				ChainSelector: input.ChainSelector,
				Type:          datastore.ContractType(bindings.ShortLockReleaseLockboxTokenPool),
				Version:       compiled.Version,
				Qualifier:     input.TokenPoolQualifier,
			}
			if input.PoolType != "" {
				poolRef.Type = datastore.ContractType(input.PoolType)
			}
			if input.TokenPoolVersion != nil {
				poolRef.Version = input.TokenPoolVersion
			}
			lockBoxRef := datastore.AddressRef{
				Address:       lockBoxAddr.String(),
				ChainSelector: input.ChainSelector,
				Type:          datastore.ContractType(bindings.ShortJettonLockBox),
				Version:       compiledLockBox.Version,
				Qualifier:     input.TokenPoolQualifier,
			}
			output := sequences.OnChainOutput{Addresses: []datastore.AddressRef{poolRef, lockBoxRef}}

			poolActive, err := isAccountActive(ctx, chain.Client, poolAddr)
			if err != nil {
				return sequences.OnChainOutput{}, err
			}
			if poolActive {
				var initialized bool
				if initialized, err = ton_tvm.CallGetterLatest(ctx, chain.Client, poolAddr, tokenpool.GetIsInitialized); err != nil {
					return sequences.OnChainOutput{}, fmt.Errorf("failed to read initialization of existing pool %s: %w", poolAddr, err)
				}
				if !initialized {
					return sequences.OnChainOutput{}, fmt.Errorf("pool %s exists but is not initialized; its lockbox %s handshake must be retried", poolAddr, lockBoxAddr)
				}
				b.Logger.Infow("Token pool already deployed, reusing it", "pool", poolAddr.String(), "lockbox", lockBoxAddr.String())
				return output, nil
			}

			lockBoxActive, err := isAccountActive(ctx, chain.Client, lockBoxAddr)
			if err != nil {
				return sequences.OnChainOutput{}, err
			}
			if !lockBoxActive {
				if err = deployLockBox(b, dp, chain, compiledLockBox, lockBoxData, tokenAddr, lockBoxAddr, owner); err != nil {
					return sequences.OnChainOutput{}, err
				}
			}

			tx, err := newTokenTx(b, chain, input.ExistingDataStore)
			if err != nil {
				return sequences.OnChainOutput{}, err
			}
			// Granting to the precomputed pool address is safe: it is fully determined by the
			// StateInit deployed below.
			if err = grantLockBoxRole(tx, lockBoxAddr, lockbox.OperatorRole, poolAddr); err != nil {
				return sequences.OnChainOutput{}, fmt.Errorf("failed to authorize pool on lockbox: %w", err)
			}

			poolInitQueryID, err := ton_tvm.RandomQueryID()
			if err != nil {
				return sequences.OnChainOutput{}, err
			}
			poolInitBody, err := tlb.ToCell(tokenpool.Init{QueryID: poolInitQueryID})
			if err != nil {
				return sequences.OnChainOutput{}, fmt.Errorf("failed to pack token pool init body: %w", err)
			}
			deployResult, err := operation.InvokeDeployContractOperationWithTrace(b, dp, input.ChainSelector, compiled, storage, poolInitBody, defaultJettonDeployCoin)
			if err != nil {
				return sequences.OnChainOutput{}, fmt.Errorf("failed to deploy lock-release token pool: %w", err)
			}
			if deployResult.TraceExitCode != ton_tvm.ExitCodeSuccess {
				return sequences.OnChainOutput{}, fmt.Errorf(
					"token pool %s did not initialize: lockbox %s handshake failed (trace exit code %d: %s)",
					poolAddr, lockBoxAddr, deployResult.TraceExitCode, deployResult.TraceExitCode.Describe(),
				)
			}
			return output, nil
		},
	)
}

func tokenAdminRegistryFromDataStore(ds datastore.DataStore, selector uint64) (*address.Address, error) {
	stateCCIP, err := tonstate.LoadCCIPOnChainStateUsingDataStore(ds, selector)
	if err != nil {
		return nil, fmt.Errorf("failed to load TON CCIP state for chain %d: %w", selector, err)
	}
	r := stateCCIP.TokenAdminRegistry
	return &r, nil
}

func deployLockBox(b cldf_ops.Bundle, dp *dep.DependencyProvider, chain cldf_ton.Chain, compiledLockBox opston.CompiledContract, lockBoxData lockbox.Storage, tokenAddr, lockBoxAddr, owner *address.Address) error {
	lockBoxWalletAddr, err := ton_tvm.CallGetterLatest(b.GetContext(), chain.Client, tokenAddr, minter.GetWalletAddress, lockBoxAddr)
	if err != nil {
		return fmt.Errorf("failed to derive jetton lockbox wallet address: %w", err)
	}
	queryID, err := ton_tvm.RandomQueryID()
	if err != nil {
		return err
	}
	lockBoxInitBody, err := tlb.ToCell(lockbox.Init{
		QueryID:       queryID,
		MinterAddress: tokenAddr,
		WalletAddress: lockBoxWalletAddr,
		Admin:         owner,
		// Keep the deploy/init value as the lockbox's initial funding.
		ReturnExcess: false,
	})
	if err != nil {
		return fmt.Errorf("failed to pack lockbox init body: %w", err)
	}
	lockBoxResult, err := operation.InvokeDeployContractOperationWithTrace(b, dp, chain.Selector, compiledLockBox, lockBoxData, lockBoxInitBody, defaultJettonDeployCoin)
	if err != nil {
		return fmt.Errorf("failed to deploy jetton lockbox: %w", err)
	}
	if lockBoxResult.TraceExitCode != ton_tvm.ExitCodeSuccess {
		return fmt.Errorf("jetton lockbox %s did not initialize: trace exit code %d (%s)",
			lockBoxAddr, lockBoxResult.TraceExitCode, lockBoxResult.TraceExitCode.Describe())
	}
	return nil
}

func grantLockBoxRole(tx *tokenTx, lockBoxAddr *address.Address, role uint64, account *address.Address) error {
	roleInt := new(big.Int).SetUint64(role)
	has, err := ton_tvm.CallGetterLatest(tx.b.GetContext(), tx.chain.Client, lockBoxAddr, lockbox.GetHasRole, lockbox.HasRoleArgs{Role: roleInt, Account: account})
	if err != nil {
		return fmt.Errorf("failed to read lockbox role: %w", err)
	}
	if has {
		return nil
	}
	queryID, err := ton_tvm.RandomQueryID()
	if err != nil {
		return err
	}
	return tx.send(fmt.Sprintf("grant lockbox %s role %d to %s", lockBoxAddr, role, account), []opston.InternalMessage[any]{{
		Bounce:  true,
		DstAddr: lockBoxAddr,
		Amount:  tlb.MustFromTON("0.1"),
		Body: codec.MustWrapMessage[any](bindings.TypeRBAC, rbac.GrantRole{
			QueryID: queryID,
			Role:    tlbe.NewUint256(roleInt),
			Account: account,
		}),
	}})
}

func (a *TonTokenAdapter) ConfigureTokenForTransfersSequence() *cldf_ops.Sequence[tokensapi.ConfigureTokenForTransfersInput, sequences.OnChainOutput, cldf_chain.BlockChains] {
	return cldf_ops.NewSequence(
		"ton/sequences/ccip/tooling-api/token-adapter/configure-token-for-transfers",
		semver.MustParse("1.6.0"),
		"Registers a jetton with the TON TokenAdminRegistry and configures its pool",
		func(b cldf_ops.Bundle, chains cldf_chain.BlockChains, input tokensapi.ConfigureTokenForTransfersInput) (sequences.OnChainOutput, error) {
			chain, ok := chains.TonChains()[input.ChainSelector]
			if !ok {
				return sequences.OnChainOutput{}, fmt.Errorf("chain %d not found or not a TON chain", input.ChainSelector)
			}

			tokenAddrStr := input.TokenRef.Address
			if tokenAddrStr == "" {
				tokenAddrStr = input.TokenAddress
			}
			tokenAddr, err := address.ParseAddr(tokenAddrStr)
			if err != nil {
				return sequences.OnChainOutput{}, fmt.Errorf("failed to parse token address %q: %w", tokenAddrStr, err)
			}
			poolAddr, err := address.ParseAddr(input.TokenPoolAddress)
			if err != nil {
				return sequences.OnChainOutput{}, fmt.Errorf("failed to parse token pool address %q: %w", input.TokenPoolAddress, err)
			}
			registryPoolAddr := poolAddr
			if input.RegistryTokenPoolAddress != "" {
				if registryPoolAddr, err = address.ParseAddr(input.RegistryTokenPoolAddress); err != nil {
					return sequences.OnChainOutput{}, fmt.Errorf("failed to parse registry token pool address %q: %w", input.RegistryTokenPoolAddress, err)
				}
			}

			tx, err := newTokenTx(b, chain, input.ExistingDataStore)
			if err != nil {
				return sequences.OnChainOutput{}, err
			}

			if err = configureRemoteChains(tx, poolAddr, input.RemoteChains); err != nil {
				return sequences.OnChainOutput{}, fmt.Errorf("failed to configure remote chains on token pool %s: %w", poolAddr, err)
			}

			if input.SkipTokenAdminRegistrySetup {
				b.Logger.Infow("Skipping TokenAdminRegistry setup", "token", tokenAddr.String())
				return sequences.OnChainOutput{BatchOps: tx.batchOps}, nil
			}

			reg := tokenRegistration{token: tokenAddr, pool: registryPoolAddr}
			if input.RegistryAddress != "" {
				if reg.registry, err = address.ParseAddr(input.RegistryAddress); err != nil {
					return sequences.OnChainOutput{}, fmt.Errorf("failed to parse TokenAdminRegistry address %q: %w", input.RegistryAddress, err)
				}
			} else {
				if reg.registry, err = tokenAdminRegistryFromDataStore(input.ExistingDataStore, input.ChainSelector); err != nil {
					return sequences.OnChainOutput{}, err
				}
			}
			if reg.externalAdmin, err = parseMaybeAddr(input.ExternalAdmin); err != nil {
				return sequences.OnChainOutput{}, fmt.Errorf("failed to parse external admin: %w", err)
			}
			compiledContracts, err := utils.RetrieveCompiledTONContracts(b.GetContext(), b.Logger, &utils.RetrieveCompiledContractsOpts{
				Package:   a.contractsPackage(),
				Contracts: []ton_tvm.FullyQualifiedName{bindings.TypeDeployable},
			})
			if err != nil {
				return sequences.OnChainOutput{}, fmt.Errorf("failed to retrieve Deployable code: %w", err)
			}
			reg.deployableCode = compiledContracts[bindings.TypeDeployable].Code

			if err = registerToken(tx, reg); err != nil {
				return sequences.OnChainOutput{}, err
			}
			return sequences.OnChainOutput{BatchOps: tx.batchOps}, nil
		},
	)
}

// TODO[TOOLING-TT-DEPLOYMENT]: [NONEVM-6573] ManualRegistration is a no-op for the minimal skeleton.
func (a *TonTokenAdapter) ManualRegistration() *cldf_ops.Sequence[tokensapi.ManualRegistrationSequenceInput, sequences.OnChainOutput, cldf_chain.BlockChains] {
	return cldf_ops.NewSequence(
		"ton/sequences/ccip/tooling-api/token-adapter/manual-registration",
		semver.MustParse("1.6.0"),
		"TODO: No-op manual token registration on TON",
		func(b cldf_ops.Bundle, chains cldf_chain.BlockChains, input tokensapi.ManualRegistrationSequenceInput) (sequences.OnChainOutput, error) {
			return sequences.OnChainOutput{}, nil
		},
	)
}

func (a *TonTokenAdapter) SetTokenPoolRateLimits() *cldf_ops.Sequence[tokensapi.TPRLRemotes, sequences.OnChainOutput, cldf_chain.BlockChains] {
	return cldf_ops.NewSequence(
		"ton/sequences/ccip/tooling-api/token-adapter/set-token-pool-rate-limits",
		semver.MustParse("1.6.0"),
		"Sets default and fast-finality rate limits on a TON token pool",
		func(b cldf_ops.Bundle, chains cldf_chain.BlockChains, input tokensapi.TPRLRemotes) (sequences.OnChainOutput, error) {
			chain, ok := chains.TonChains()[input.ChainSelector]
			if !ok {
				return sequences.OnChainOutput{}, fmt.Errorf("chain %d not found or not a TON chain", input.ChainSelector)
			}
			poolAddr, err := address.ParseAddr(input.TokenPoolRef.Address)
			if err != nil {
				return sequences.OnChainOutput{}, fmt.Errorf("failed to parse token pool address %q: %w", input.TokenPoolRef.Address, err)
			}

			var buckets []tokenpool.RateLimitConfigArgs
			for _, bucket := range input.RateLimitBuckets {
				buckets = append(buckets, rateLimitConfigArgs(input.RemoteChainSelector, bucket.FastFinality, bucket.OutboundRateLimiterConfig, bucket.InboundRateLimiterConfig))
			}
			if len(input.RateLimitBuckets) == 0 {
				buckets = append(buckets, rateLimitConfigArgs(input.RemoteChainSelector, false, input.OutboundRateLimiterConfig, input.InboundRateLimiterConfig))
			}

			tx, err := newTokenTx(b, chain, input.ExistingDataStore)
			if err != nil {
				return sequences.OnChainOutput{}, err
			}
			if err = setRateLimits(tx, poolAddr, buckets, input.SkipIfMissingPermissions); err != nil {
				return sequences.OnChainOutput{}, err
			}
			return sequences.OnChainOutput{BatchOps: tx.batchOps}, nil
		},
	)
}

// UpdateAuthorities hands the pool and its lockbox to the timelock: pool ownership is transferred
// and the timelock's acceptance is planned, and the timelock is granted lockbox admin before the
// deployer renounces it.
func (a *TonTokenAdapter) UpdateAuthorities() *cldf_ops.Sequence[tokensapi.UpdateAuthoritiesInput, sequences.OnChainOutput, *cldf.Environment] {
	return cldf_ops.NewSequence(
		"ton/sequences/ccip/tooling-api/token-adapter/update-authorities",
		semver.MustParse("1.6.0"),
		"Transfers a TON token pool and its lockbox to the timelock",
		func(b cldf_ops.Bundle, env *cldf.Environment, input tokensapi.UpdateAuthoritiesInput) (sequences.OnChainOutput, error) {
			chain, ok := env.BlockChains.TonChains()[input.ChainSelector]
			if !ok {
				return sequences.OnChainOutput{}, fmt.Errorf("chain %d not found or not a TON chain", input.ChainSelector)
			}
			tx, err := newTokenTx(b, chain, env.DataStore)
			if err != nil {
				return sequences.OnChainOutput{}, err
			}
			if tx.timelock == nil {
				return sequences.OnChainOutput{}, fmt.Errorf("no timelock found in the datastore for chain %d", input.ChainSelector)
			}
			poolAddr, err := address.ParseAddr(input.TokenPoolRef.Address)
			if err != nil {
				return sequences.OnChainOutput{}, fmt.Errorf("failed to parse token pool address %q: %w", input.TokenPoolRef.Address, err)
			}
			if err = transferPoolOwnership(tx, poolAddr); err != nil {
				return sequences.OnChainOutput{}, err
			}
			lockBoxAddr, err := ton_tvm.CallGetterLatest(b.GetContext(), chain.Client, poolAddr, lockreleaselockbox.GetLockbox)
			if err != nil {
				return sequences.OnChainOutput{}, fmt.Errorf("failed to read lockbox of pool %s: %w", poolAddr, err)
			}
			if err = transferLockBoxAdmin(tx, lockBoxAddr); err != nil {
				return sequences.OnChainOutput{}, err
			}
			return sequences.OnChainOutput{BatchOps: tx.batchOps}, nil
		},
	)
}

func transferPoolOwnership(tx *tokenTx, poolAddr *address.Address) error {
	ctx := tx.b.GetContext()
	owner, err := ton_tvm.CallGetterLatest(ctx, tx.chain.Client, poolAddr, tokenpool.GetOwner)
	if err != nil {
		return fmt.Errorf("failed to read pool owner: %w", err)
	}
	if tx.isTimelock(owner) {
		return nil
	}
	pending, err := ton_tvm.CallGetterLatest(ctx, tx.chain.Client, poolAddr, tokenpool.GetPendingOwner)
	if err != nil {
		return fmt.Errorf("failed to read pool pending owner: %w", err)
	}
	if !tx.isTimelock(pending) {
		var queryID uint64
		if queryID, err = ton_tvm.RandomQueryID(); err != nil {
			return err
		}
		if _, err = tx.execute(owner, fmt.Sprintf("transfer ownership of pool %s to the timelock", poolAddr), poolMetadata, opston.InternalMessage[any]{
			Bounce:  true,
			DstAddr: poolAddr,
			Amount:  tlb.MustFromTON("0.1"),
			Body:    codec.MustWrapMessage[any](bindings.TypeOwnable, ownable2step.TransferOwnership{QueryID: queryID, NewOwner: tx.timelock}),
		}); err != nil {
			return err
		}
	}
	queryID, err := ton_tvm.RandomQueryID()
	if err != nil {
		return err
	}
	_, err = tx.execute(tx.timelock, fmt.Sprintf("accept ownership of pool %s", poolAddr), poolMetadata, opston.InternalMessage[any]{
		Bounce:  true,
		DstAddr: poolAddr,
		Amount:  tlb.MustFromTON("0.1"),
		Body:    codec.MustWrapMessage[any](bindings.TypeOwnable, ownable2step.AcceptOwnership{QueryID: queryID}),
	})
	return err
}

func transferLockBoxAdmin(tx *tokenTx, lockBoxAddr *address.Address) error {
	if err := grantLockBoxRole(tx, lockBoxAddr, rbac.DefaultAdminRole, tx.timelock); err != nil {
		return err
	}
	adminRole := new(big.Int).SetUint64(rbac.DefaultAdminRole)
	has, err := ton_tvm.CallGetterLatest(tx.b.GetContext(), tx.chain.Client, lockBoxAddr, lockbox.GetHasRole, lockbox.HasRoleArgs{Role: adminRole, Account: tx.deployer()})
	if err != nil {
		return fmt.Errorf("failed to read lockbox role: %w", err)
	}
	if !has {
		return nil
	}
	queryID, err := ton_tvm.RandomQueryID()
	if err != nil {
		return err
	}
	return tx.send(fmt.Sprintf("renounce lockbox %s admin role", lockBoxAddr), []opston.InternalMessage[any]{{
		Bounce:  true,
		DstAddr: lockBoxAddr,
		Amount:  tlb.MustFromTON("0.1"),
		Body: codec.MustWrapMessage[any](bindings.TypeRBAC, rbac.RenounceRole{
			QueryID:            queryID,
			Role:               tlbe.NewUint256(adminRole),
			CallerConfirmation: tx.deployer(),
		}),
	}})
}

// TODO[TOOLING-TT-DEPLOYMENT]: [NONEVM-6573] MigrateLockReleasePoolLiquiditySequence is not supported on TON. The interface
// permits returning nil.
func (a *TonTokenAdapter) MigrateLockReleasePoolLiquiditySequence() *cldf_ops.Sequence[tokensapi.MigrateLockReleasePoolLiquidityInput, sequences.OnChainOutput, cldf_chain.BlockChains] {
	return nil
}

// GetOnchainRateLimits reads the lane's default or fast-finality bucket from the pool. A lane the
// pool does not support reads as disabled.
func (a *TonTokenAdapter) GetOnchainRateLimits(
	b cldf_ops.Bundle,
	chains cldf_chain.BlockChains,
	ds datastore.DataStore,
	chainSelector uint64,
	poolRef datastore.AddressRef,
	tokenRef datastore.AddressRef,
	remoteSelector uint64,
	fastFinality bool,
) (tokensapi.OnchainRateLimits, error) {
	chain, ok := chains.TonChains()[chainSelector]
	if !ok {
		return tokensapi.OnchainRateLimits{}, fmt.Errorf("chain %d not found or not a TON chain", chainSelector)
	}
	poolAddr, err := resolvePoolAddress(ds, chainSelector, poolRef)
	if err != nil {
		return tokensapi.OnchainRateLimits{}, err
	}
	cfg, err := ton_tvm.CallGetterLatest(b.GetContext(), chain.Client, poolAddr, tokenpool.GetRemoteChainConfig, remoteSelector)
	if err != nil {
		return tokensapi.OnchainRateLimits{}, fmt.Errorf("failed to read remote chain config %d from pool %s: %w", remoteSelector, poolAddr, err)
	}
	if !cfg.IsFound {
		disabled := tokensapi.RateLimiterConfig{Capacity: big.NewInt(0), Rate: big.NewInt(0)}
		return tokensapi.OnchainRateLimits{Outbound: disabled, Inbound: disabled}, nil
	}
	limiters := cfg.Config.RateLimiters
	if fastFinality {
		limiters = cfg.Config.FastFinalityRateLimiters
	}
	return tokensapi.OnchainRateLimits{
		Outbound: fromPoolTokenBucket(limiters.Outbound),
		Inbound:  fromPoolTokenBucket(limiters.Inbound),
	}, nil
}

func resolvePoolAddress(ds datastore.DataStore, chainSelector uint64, poolRef datastore.AddressRef) (*address.Address, error) {
	if poolRef.Address != "" {
		return address.ParseAddr(poolRef.Address)
	}
	if ds == nil {
		return nil, errors.New("pool ref has no address and no datastore was given")
	}
	poolRef.ChainSelector = chainSelector
	refs := ds.Addresses().Filter(addressRefFilters(poolRef)...)
	if len(refs) != 1 {
		return nil, fmt.Errorf("expected one pool for ref %+v on chain %d, found %d", poolRef, chainSelector, len(refs))
	}
	return address.ParseAddr(refs[0].Address)
}

func addressRefFilters(ref datastore.AddressRef) []datastore.FilterFunc[datastore.AddressRefKey, datastore.AddressRef] {
	filters := []datastore.FilterFunc[datastore.AddressRefKey, datastore.AddressRef]{datastore.AddressRefByChainSelector(ref.ChainSelector)}
	if ref.Type != "" {
		filters = append(filters, datastore.AddressRefByType(ref.Type))
	}
	if ref.Qualifier != "" {
		filters = append(filters, datastore.AddressRefByQualifier(ref.Qualifier))
	}
	if ref.Version != nil {
		filters = append(filters, datastore.AddressRefByVersion(ref.Version))
	}
	return filters
}

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------

func buildOffchainJettonContent(uri string) *cell.Cell {
	b := cell.BeginCell()
	if uri != "" {
		if err := b.StoreStringSnake(uri); err != nil {
			return cell.BeginCell().EndCell()
		}
	}
	return b.EndCell()
}

func parseMaybeAddr(addr string) (*address.Address, error) {
	if addr == "" {
		return nil, nil
	}
	out, err := address.ParseAddr(addr)
	if err != nil {
		return nil, fmt.Errorf("failed to parse address %q: %w", addr, err)
	}
	return out, nil
}

func isAccountActive(ctx context.Context, client ton.APIClientWrapped, addr *address.Address) (bool, error) {
	block, err := client.CurrentMasterchainInfo(ctx)
	if err != nil {
		return false, fmt.Errorf("failed to get masterchain info: %w", err)
	}
	account, err := client.WaitForBlock(block.SeqNo).GetAccount(ctx, block, addr)
	if err != nil {
		return false, fmt.Errorf("failed to get account %s: %w", addr, err)
	}
	return account.IsActive && account.State != nil && account.State.Status == tlb.AccountStatusActive, nil
}

func jettonBalance(ctx context.Context, client ton.APIClientWrapped, minterAddr, owner *address.Address) (*big.Int, error) {
	walletAddr, err := ton_tvm.CallGetterLatest(ctx, client, minterAddr, minter.GetWalletAddress, owner)
	if err != nil {
		return nil, fmt.Errorf("failed to derive jetton wallet of %s: %w", owner, err)
	}
	active, err := isAccountActive(ctx, client, walletAddr)
	if err != nil || !active {
		return big.NewInt(0), err
	}
	balance, err := ton_tvm.CallGetterLatest(ctx, client, walletAddr, jettonwallet.GetWalletData)
	if err != nil {
		return nil, fmt.Errorf("failed to read jetton balance of %s: %w", owner, err)
	}
	return balance, nil
}
