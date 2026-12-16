package relay

import (
	"context"
	"errors"
	"fmt"
	"math/big"

	tonaddress "github.com/xssnick/tonutils-go/address"
	"github.com/xssnick/tonutils-go/tlb"
	"github.com/xssnick/tonutils-go/ton"
	"github.com/xssnick/tonutils-go/ton/wallet"
	"github.com/xssnick/tonutils-go/tvm/cell"

	commontypes "github.com/smartcontractkit/chainlink-common/pkg/types"
	tontypes "github.com/smartcontractkit/chainlink-common/pkg/types/chains/ton"

	"github.com/smartcontractkit/chainlink-ton/pkg/txm"
)

var _ commontypes.TONService = &Service{}

// allowedSendMode is the set of send-mode flags a SendTx caller may set. Flags such as
// CarryAllRemainingBalance (128), CarryAllRemainingIncomingValue (64) and DestroyAccountIfZero (32)
// override the requested amount and would drain or delete the shared transmitter wallet.
const allowedSendMode = wallet.PayGasSeparately | wallet.IgnoreErrors

type Service struct {
	chain Chain
}

func NewService(chain Chain) Service {
	return Service{
		chain: chain,
	}
}

func (s *Service) GetMasterchainInfo(ctx context.Context) (*tontypes.BlockIDExt, error) {
	client, err := s.chain.GetClient(ctx)
	if err != nil {
		return nil, fmt.Errorf("failed to create TON client for chain ID %s: %w", s.chain.ID(), err)
	}

	blockIDExt, err := client.GetMasterchainInfo(ctx)
	if err != nil {
		return nil, fmt.Errorf("failed to call GetMasterchainInfo for chain ID %s: %w", s.chain.ID(), err)
	}

	return &tontypes.BlockIDExt{
		Workchain: blockIDExt.Workchain,
		Shard:     blockIDExt.Shard,
		SeqNo:     blockIDExt.SeqNo,
	}, nil
}

func (s *Service) GetBlockData(ctx context.Context, block *tontypes.BlockIDExt) (*tontypes.Block, error) {
	client, err := s.chain.GetClient(ctx)
	if err != nil {
		return nil, fmt.Errorf("failed to create TON client for chain ID %s: %w", s.chain.ID(), err)
	}

	waiter, blockIDExt, err := resolveBlockID(ctx, client, block)
	if err != nil {
		return nil, err
	}

	blockData, err := waiter.GetBlockData(ctx, blockIDExt) //nolint:tonapiwaitlint // waiter is returned by resolveBlockID, which calls WaitForBlock
	if err != nil {
		return nil, fmt.Errorf("failed to get block data for chain ID %s: %w", s.chain.ID(), err)
	}

	return &tontypes.Block{GlobalID: blockData.GlobalID}, nil
}

func (s *Service) GetAccountBalance(ctx context.Context, address string, block *tontypes.BlockIDExt) (*tontypes.Balance, error) {
	client, err := s.chain.GetClient(ctx)
	if err != nil {
		return nil, fmt.Errorf("failed to create TON client for chain ID %s: %w", s.chain.ID(), err)
	}

	addr, err := tonaddress.ParseAddr(address)
	if err != nil {
		return nil, fmt.Errorf("failed parsing address %s: %w", address, err)
	}

	waiter, blockIDExt, err := resolveBlockID(ctx, client, block)
	if err != nil {
		return nil, err
	}

	acc, err := waiter.GetAccount(ctx, blockIDExt, addr) //nolint:tonapiwaitlint // waiter is returned by resolveBlockID, which calls WaitForBlock
	if err != nil {
		return nil, fmt.Errorf("failed to get account for address %s: %w", address, err)
	}

	var balance *big.Int
	if acc.State != nil {
		balance = acc.State.Balance.Nano()
	} else {
		balance = big.NewInt(0)
	}

	return &tontypes.Balance{
		Balance: balance,
	}, nil
}

func (s *Service) SendTx(ctx context.Context, msg tontypes.Message) error {
	toAddr, err := tonaddress.ParseAddr(msg.ToAddress)
	if err != nil {
		return fmt.Errorf("failed parsing msg.ToAddress %s: %w", msg.ToAddress, err)
	}

	body, err := optionalCellFromBOC(msg.Body)
	if err != nil {
		return fmt.Errorf("failed parsing msg.Body %x: %w", msg.Body, err)
	}

	stateInit, err := optionalCellFromBOC(msg.StateInit)
	if err != nil {
		return fmt.Errorf("failed parsing msg.StateInit %x: %w", msg.StateInit, err)
	}

	amount, err := tlb.FromTON(msg.Amount)
	if err != nil {
		return fmt.Errorf("failed parsing msg.Amount %q: %w", msg.Amount, err)
	}
	if amount.Nano().Sign() <= 0 {
		return fmt.Errorf("msg.Amount must be positive, got %q", msg.Amount)
	}

	if msg.Mode&^uint8(allowedSendMode) != 0 {
		return fmt.Errorf("msg.Mode %d not allowed: only PayGasSeparately and IgnoreErrors flags are supported", msg.Mode)
	}

	txManager := s.chain.TxManager()
	client, err := txManager.GetClient(ctx)
	if err != nil {
		return fmt.Errorf("failed to get client: %w", err)
	}
	fromWallet := client.Wallet

	request := txm.Request{
		Mode:            msg.Mode,
		FromWallet:      fromWallet,
		ContractAddress: *toAddr,
		Amount:          amount,
		Body:            body,
		StateInit:       stateInit,
		Bounce:          msg.Bounce,
	}

	return txManager.Enqueue(request)
}

func (s *Service) GetTxStatus(ctx context.Context, lt uint64) (commontypes.TransactionStatus, tontypes.ExitCode, error) {
	status, exitCode, _, err := s.chain.TxManager().GetTransactionStatus(ctx, lt)
	return status, tontypes.ExitCode(exitCode), err
}

func (s *Service) GetTxExecutionFees(ctx context.Context, lt uint64) (*tontypes.TransactionFee, error) {
	status, _, totalActionFees, err := s.chain.TxManager().GetTransactionStatus(ctx, lt)
	if err != nil {
		return nil, fmt.Errorf("failed getting tx execution fees: %w", err)
	}

	if status != commontypes.Finalized && status != commontypes.Failed {
		return nil, fmt.Errorf("unexpected transaction status %d for lt %d: transaction not finalized", status, lt)
	}

	return &tontypes.TransactionFee{
		TransactionFee: totalActionFees.Nano(),
	}, nil
}

func (s *Service) HasFilter(ctx context.Context, name string) bool {
	// TODO(NONEVM-1460): implement
	return false
}

func (s *Service) RegisterFilter(ctx context.Context, filter tontypes.LPFilterQuery) error {
	// TODO(NONEVM-1460): implement
	return nil
}

func (s *Service) UnregisterFilter(ctx context.Context, name string) error {
	// TODO(NONEVM-1460): implement
	return nil
}

// optionalCellFromBOC treats only nil as absent; an empty non-nil BOC is a malformed input.
func optionalCellFromBOC(boc []byte) (*cell.Cell, error) {
	if boc == nil {
		return nil, nil
	}
	return cell.FromBOC(boc)
}

// resolveBlockID looks up the full block ID, since the common BlockIDExt type carries no
// root/file hashes and liteserver requests need them for proof verification. It also returns the
// client waiting for that block, to be reused for the follow-up request.
func resolveBlockID(ctx context.Context, client ton.APIClientWrapped, block *tontypes.BlockIDExt) (ton.APIClientWrapped, *ton.BlockIDExt, error) {
	if block == nil {
		return nil, nil, errors.New("block is nil")
	}
	waiter := client.WaitForBlock(block.SeqNo)
	full, err := waiter.LookupBlock(ctx, block.Workchain, block.Shard, block.SeqNo)
	if err != nil {
		return nil, nil, fmt.Errorf("failed to look up block %d:%x:%d: %w", block.Workchain, uint64(block.Shard), block.SeqNo, err) //nolint:gosec // shard printed as its unsigned hex form
	}
	if full == nil || len(full.RootHash) != 32 || len(full.FileHash) != 32 {
		return nil, nil, fmt.Errorf("invalid block ID returned for block %d:%x:%d", block.Workchain, uint64(block.Shard), block.SeqNo) //nolint:gosec // shard printed as its unsigned hex form
	}
	return waiter, full, nil
}
