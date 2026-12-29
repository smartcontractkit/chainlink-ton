package relay

import (
	"context"
	"crypto/ed25519"
	"encoding/hex"
	"errors"
	"fmt"
	"math/big"
	"math/rand/v2"
	"strconv"
	"sync"
	"time"

	"github.com/xssnick/tonutils-go/liteclient"
	"github.com/xssnick/tonutils-go/ton"
	"github.com/xssnick/tonutils-go/ton/wallet"
	"github.com/xssnick/tonutils-go/tvm/cell"

	"github.com/smartcontractkit/chainlink-common/pkg/chains"
	commonconfig "github.com/smartcontractkit/chainlink-common/pkg/config"
	"github.com/smartcontractkit/chainlink-common/pkg/logger"
	"github.com/smartcontractkit/chainlink-common/pkg/monitoring/balance"
	"github.com/smartcontractkit/chainlink-common/pkg/services"
	"github.com/smartcontractkit/chainlink-common/pkg/sqlutil"
	commontypes "github.com/smartcontractkit/chainlink-common/pkg/types"
	"github.com/smartcontractkit/chainlink-common/pkg/types/core"

	chainsel "github.com/smartcontractkit/chain-selectors"

	"github.com/smartcontractkit/chainlink-ton/pkg/bindings"
	"github.com/smartcontractkit/chainlink-ton/pkg/ccip/ocr"
	"github.com/smartcontractkit/chainlink-ton/pkg/config"
	"github.com/smartcontractkit/chainlink-ton/pkg/fees"
	"github.com/smartcontractkit/chainlink-ton/pkg/logpoller"
	txloader "github.com/smartcontractkit/chainlink-ton/pkg/logpoller/loader"
	lppgstore "github.com/smartcontractkit/chainlink-ton/pkg/logpoller/store/postgres"
	"github.com/smartcontractkit/chainlink-ton/pkg/relay/monitor"
	tonchain "github.com/smartcontractkit/chainlink-ton/pkg/ton/chain"
	tonconfig "github.com/smartcontractkit/chainlink-ton/pkg/ton/config"
	"github.com/smartcontractkit/chainlink-ton/pkg/ton/tracetracking"
	"github.com/smartcontractkit/chainlink-ton/pkg/txm"
)

const (
	balancePollPeriod          = 1 * time.Minute
	defaultTONClientRetryCount = 5
	// Max time stablishing a connection to a TON node before giving up. This is used when creating a new connection pool.
	ConnectionTimeout = 1 * time.Second
)

type Chain interface {
	commontypes.ChainService

	ID() string
	TxManager() TxManager
	LogPoller() logpoller.Service
	GetClient(ctx context.Context) (ton.APIClientWrapped, error)
	ContractTransmitterConfig() *ocr.Config
}

type ChainOpts struct {
	Logger   logger.Logger
	KeyStore core.Keystore
	DS       sqlutil.DataSource
}

var _ Chain = (*chain)(nil)

type cachedClient struct {
	client    ton.APIClientWrapped
	timestamp time.Time
}

type chain struct {
	commontypes.UnimplementedChainService
	services.StateMachine

	id   string
	cfg  *config.TOMLConfig
	lggr logger.Logger
	ds   sqlutil.DataSource
	ks   core.Keystore

	txm *txm.Txm
	lp  logpoller.Service
	bm  services.Service

	clientCache map[int]*cachedClient
	cacheMu     sync.RWMutex
	pools       map[int]*liteclient.ConnectionPool
}

func NewChain(cfg *config.TOMLConfig, opts ChainOpts) (Chain, error) {
	if !cfg.IsEnabled() {
		return nil, fmt.Errorf("cannot create new chain with ID %s: chain is disabled", cfg.ChainID)
	}

	return newChain(cfg, opts.KeyStore, opts.Logger, opts.DS)
}

func newChain(cfg *config.TOMLConfig, loopKs core.Keystore, lggr logger.Logger, ds sqlutil.DataSource) (*chain, error) {
	lggr = logger.With(lggr, "chainID", cfg.ChainID)

	_, err := strconv.ParseInt(cfg.ChainID, 10, 16)
	if err != nil {
		return nil, fmt.Errorf("invalid chain ID %s: could not parse as an integer: %w", cfg.ChainID, err)
	}

	// Randomize node order to avoid always hitting the same node first
	nodes := make([]*config.Node, len(cfg.Nodes))
	//nolint:gosec // Non-cryptographic shuffle for load distribution only.
	indexes := rand.Perm(len(nodes))
	for i, idx := range indexes {
		nodes[i] = cfg.Nodes[idx]
	}
	cfg.Nodes = nodes

	ch := &chain{
		id:          cfg.ChainID,
		cfg:         cfg,
		lggr:        logger.Named(lggr, "Chain"),
		ds:          ds,
		ks:          loopKs,
		clientCache: make(map[int]*cachedClient),
		pools:       make(map[int]*liteclient.ConnectionPool),
	}

	// TODO(@jadepark-dev): TXM technically doesn't need SignedAPIClient, revisit to refactor
	signedClientProvider := func(ctx context.Context) (tracetracking.SignedAPIClient, error) {
		tonClient, err1 := ch.GetClient(ctx)
		if err1 != nil {
			return tracetracking.SignedAPIClient{}, fmt.Errorf("failed to create TON client for chain ID %s: %w", cfg.ChainID, err1)
		}

		signerWallet, err1 := ch.GetSignerWallet(ctx, tonClient, loopKs)
		if err1 != nil {
			return tracetracking.SignedAPIClient{}, fmt.Errorf("failed to get signer wallet for chain ID %s: %w", cfg.ChainID, err1)
		}

		return tracetracking.SignedAPIClient{
			Client: tonClient,
			Wallet: *signerWallet,
		}, nil
	}

	ch.txm, err = txm.New(lggr, ch.id, loopKs, signedClientProvider, *ch.cfg.TxManager(),
		txm.WithTraceBoundaries(bindings.CCIPReceiverFollowCondition, bindings.CCIPReceiverOutcomeBoundary))
	if err != nil {
		return nil, fmt.Errorf("failed to create TON TXM for chain ID %s: %w", cfg.ChainID, err)
	}
	lggr.Infow("Creating new chain", "chainID", ch.ID())

	orm := lppgstore.NewORM(ch.ID(), ds, lggr)
	lgOpts := &logpoller.ServiceOptions{
		Config:      *ch.cfg.LogPollerConfig(), // get LogPoller configuration from chain config
		TxLoader:    txloader.New(lggr, ch.GetClient),
		FilterStore: lppgstore.NewFilterStore(ch.ID(), orm, lggr),
		LogStore:    lppgstore.NewLogStore(ch.ID(), orm, lggr),
	}

	ch.lp, err = logpoller.NewService(lggr, ch.ID(), ch.GetClient, lgOpts)
	if err != nil {
		return nil, fmt.Errorf("failed to create logpoller service: %w", err)
	}

	// Setup accounts balance monitor
	chainInfo, err := ch.GetChainInfo(context.Background())
	if err != nil {
		return nil, fmt.Errorf("failed to get chain info for balance monitor: %w", err)
	}

	ch.bm, err = monitor.NewBalanceMonitor(monitor.BalanceMonitorOpts{
		ChainInfo: balance.ChainInfo{
			ChainFamilyName: chainInfo.FamilyName,
			ChainID:         chainInfo.ChainID,
			NetworkName:     chainInfo.NetworkName,
			NetworkNameFull: chainInfo.NetworkNameFull,
		},
		Config: balance.GenericBalanceConfig{
			BalancePollPeriod: *commonconfig.MustNewDuration(balancePollPeriod),
		},
		Logger:    logger.Named(lggr, "BalanceMonitor"),
		Keystore:  loopKs,
		NewClient: ch.GetClient,
	})
	if err != nil {
		return nil, fmt.Errorf("failed to create balance monitor: %w", err)
	}

	return ch, nil
}

func (c *chain) Name() string {
	return c.lggr.Name()
}

func (c *chain) Start(ctx context.Context) error {
	return c.StartOnce("Chain", func() error {
		if _, err := signerAccount(ctx, c.ks); err != nil {
			return fmt.Errorf("failed to resolve signer account for chain ID %s: %w", c.id, err)
		}

		c.lggr.Debug("Starting txm, log poller, and balance monitor")
		var ms services.MultiStart

		if err := ms.Start(ctx, c.txm); err != nil {
			return fmt.Errorf("failed to start txm service: %w", err)
		}
		if err := ms.Start(ctx, c.lp); err != nil {
			return fmt.Errorf("failed to start log poller service: %w", err)
		}
		if err := ms.Start(ctx, c.bm); err != nil {
			return fmt.Errorf("failed to start balance monitor service: %w", err)
		}
		return nil
	})
}

func (c *chain) Close() error {
	return c.StopOnce("Chain", func() error {
		c.lggr.Debug("Stopping txm, log poller, and balance monitor")
		err := services.CloseAll(c.txm, c.lp, c.bm)

		c.cacheMu.Lock()
		poolsToBeClosed := c.pools
		c.pools = make(map[int]*liteclient.ConnectionPool)
		c.cacheMu.Unlock()
		for _, pool := range poolsToBeClosed {
			if pool != nil {
				pool.Stop()
			}
		}

		return err
	})
}

func (c *chain) Ready() error {
	return errors.Join(c.StateMachine.Ready(), c.txm.Ready())
}

func (c *chain) HealthReport() map[string]error {
	report := map[string]error{c.Name(): c.Healthy()}
	services.CopyHealth(report, c.txm.HealthReport())
	services.CopyHealth(report, c.lp.HealthReport())
	services.CopyHealth(report, c.bm.HealthReport())
	return report
}

func (c *chain) LatestHead(ctx context.Context) (commontypes.Head, error) {
	client, err := c.GetClient(ctx)
	if err != nil {
		return commontypes.Head{}, fmt.Errorf("failed to get client: %w", err)
	}

	// Get the latest masterchain block ID
	blockID, err := client.GetMasterchainInfo(ctx)
	if err != nil {
		return commontypes.Head{}, fmt.Errorf("failed to get masterchain info: %w", err)
	}

	// Load the full block to get timestamp and hash
	block, err := client.WaitForBlock(blockID.SeqNo).GetBlockData(ctx, blockID)
	if err != nil {
		return commontypes.Head{}, fmt.Errorf("failed to get block data: %w", err)
	}

	return commontypes.Head{
		Hash:      blockID.RootHash,
		Height:    strconv.FormatUint(uint64(blockID.SeqNo), 10),
		Timestamp: uint64(block.BlockInfo.GenUtime),
	}, nil
}

func (c *chain) GetChainInfo(_ context.Context) (commontypes.ChainInfo, error) {
	chainID := c.cfg.ChainID

	// Check if chain ID is an integer
	id, err := strconv.ParseInt(chainID, 10, 32)
	if err != nil {
		return commontypes.ChainInfo{}, fmt.Errorf("chainID '%s' must be a valid int32: %w", chainID, err)
	}

	networkName, err := chainsel.TonNameFromChainId(int32(id))
	if err != nil {
		return commontypes.ChainInfo{}, fmt.Errorf("failed to get network name from chain ID: %s, err: %w", c.id, err)
	}

	return commontypes.ChainInfo{
		FamilyName:      "ton",
		ChainID:         chainID,
		NetworkName:     networkName,
		NetworkNameFull: networkName,
	}, nil
}

func (c *chain) GetChainStatus(ctx context.Context) (commontypes.ChainStatus, error) {
	toml, err := c.cfg.TOMLString()
	if err != nil {
		return commontypes.ChainStatus{}, err
	}
	return commontypes.ChainStatus{
		ID:      c.id,
		Enabled: c.cfg.IsEnabled(),
		Config:  toml,
	}, nil
}

func (c *chain) ListNodeStatuses(ctx context.Context, pageSize int32, pageToken string) (stats []commontypes.NodeStatus, nextPageToken string, total int, err error) {
	return chains.ListNodeStatuses(int(pageSize), pageToken, c.listNodeStatuses)
}

func (c *chain) Transact(ctx context.Context, from, to string, amount *big.Int, balanceCheck bool) error {
	return errors.ErrUnsupported
}

func (c *chain) Replay(ctx context.Context, fromBlock string, _ map[string]any) error {
	fromBlockNum, err := strconv.ParseUint(fromBlock, 10, 32)
	if err != nil {
		return fmt.Errorf("invalid fromBlock: %w", err)
	}
	err = c.lp.Replay(ctx, uint32(fromBlockNum))
	return err
}

func (c *chain) ID() string {
	return c.id
}

func (c *chain) TxManager() TxManager {
	return c.txm
}

func (c *chain) FeeEstimator() fees.Estimator {
	// TODO(NONEVM-1460): implement
	return nil
}

func (c *chain) LogPoller() logpoller.Service {
	return c.lp
}

func (c *chain) ContractTransmitterConfig() *ocr.Config {
	return c.cfg.ContractTransmitter
}

func (c *chain) ChainID() string {
	return c.id
}

// GetClient returns a client, randomly selecting one from available and valid nodes
func (c *chain) GetClient(ctx context.Context) (ton.APIClientWrapped, error) {
	var lastErr error
	nodes := c.cfg.Nodes
	if len(nodes) == 0 {
		return nil, errors.New("no nodes available")
	}

	for i, node := range nodes {
		// Check cache
		c.cacheMu.RLock()
		entry, ok := c.clientCache[i]
		c.cacheMu.RUnlock()

		if ok && time.Since(entry.timestamp) < c.cfg.ClientTTL {
			c.lggr.Debugw("Using cached client", "name", node.Name)
			return entry.client, nil
		} else if ok {
			// TTL expired — evict
			c.lggr.Debugw("Evicting expired client", "name", node.Name)
			c.cacheMu.Lock()
			delete(c.clientCache, i)
			c.cacheMu.Unlock()
		}

		// Build new client, expected URL format: liteserver://publickey@host:port
		connectionPool, cerr := c.getOrCreatePool(ctx, i)
		if cerr != nil {
			lastErr = fmt.Errorf("failed to get connection pool for node %d: %w", i, cerr)
			c.lggr.Warnw("failed to get connection pool", "name", node.Name, "ton-url", node.URL, "err", cerr)
			continue
		}

		client := ton.NewAPIClient(connectionPool, ton.ProofCheckPolicyFast).WithRetryTimeout(defaultTONClientRetryCount, 0)

		blockID, err := client.CurrentMasterchainInfo(ctx)
		if err != nil {
			lastErr = fmt.Errorf("CurrentMasterchainInfo failed for node %d: %w", i, err)
			c.evictClient(i, *node.Name, "CurrentMasterchainInfo failed")
			continue
		}
		// set starting point to verify master block proofs chain
		client.SetTrustedBlock(blockID)

		block, err := client.WaitForBlock(blockID.SeqNo).GetBlockData(ctx, blockID)
		if err != nil {
			lastErr = fmt.Errorf("GetBlockData failed for node %d: %w", i, err)
			c.evictClient(i, *node.Name, "GetBlockData failed")
			continue
		}

		chainID := block.GlobalID
		if strconv.FormatInt(int64(chainID), 10) != c.id {
			lastErr = fmt.Errorf("unexpected chain id for node %d: local %s, remote %d", i, c.id, chainID)
			c.lggr.Errorw("unexpected chain id", "name", node.Name, "localChainId", c.id, "remoteChainId", chainID)
			continue
		}

		// Cache the fresh client
		c.cacheMu.Lock()
		c.clientCache[i] = &cachedClient{
			client:    client,
			timestamp: time.Now(),
		}
		c.cacheMu.Unlock()

		c.lggr.Debugw("Created and cached client", "name", node.Name)
		return client, nil
	}

	return nil, fmt.Errorf("no valid TON nodes available, last error: %w", lastErr)
}

// signerAccount returns the Keystore's only TON account. With several, the signer would be
// ambiguous because the Keystore lists them in no stable order.
func signerAccount(ctx context.Context, ks core.Keystore) (string, error) {
	accounts, err := ks.Accounts(ctx)
	if err != nil {
		return "", fmt.Errorf("failed to list accounts: %w", err)
	}
	if len(accounts) != 1 {
		return "", fmt.Errorf("keystore must hold exactly one TON key, found %d: %v", len(accounts), accounts)
	}
	return accounts[0], nil
}

func (c *chain) GetSignerWallet(ctx context.Context, client ton.APIClientWrapped, loopKs core.Keystore) (*wallet.Wallet, error) {
	account, err := signerAccount(ctx, loopKs)
	if err != nil {
		return nil, err
	}

	// Decode the account string as a hex-encoded ed25519 public key
	pubKeyBytes, err := hex.DecodeString(account)
	if err != nil {
		return nil, fmt.Errorf("invalid account hex string: %w", err)
	}
	if len(pubKeyBytes) != ed25519.PublicKeySize {
		return nil, fmt.Errorf("invalid public key size: %d", len(pubKeyBytes))
	}
	pubKey := ed25519.PublicKey(pubKeyBytes)

	// Wrap your loopKs.Sign into a compatible signer function
	signer := func(ctx context.Context, toSign *cell.Cell, subwallet uint32) ([]byte, error) {
		return loopKs.Sign(ctx, account, toSign.Hash())
	}

	// Create the wallet from public key + signer wrapper
	w, err := wallet.FromPubKeyWithOptions(pubKey, tonconfig.WalletVersion, wallet.WithAPI(client), wallet.WithSigner(signer))
	if err != nil {
		return nil, fmt.Errorf("failed to create wallet: %w", err)
	}

	return w, nil
}

// getOrCreatePool returns the long-lived ConnectionPool, creating it on first call.
// Caller must NOT hold cacheMu — this method locks it internally.
func (c *chain) getOrCreatePool(ctx context.Context, nodeIndex int) (*liteclient.ConnectionPool, error) {
	c.cacheMu.RLock()
	cachedPool := c.pools[nodeIndex]
	c.cacheMu.RUnlock()
	if cachedPool != nil {
		return cachedPool, nil
	}

	liteServerURL := c.cfg.Nodes[nodeIndex].URL.String()
	ctxTimeout, cancel := context.WithTimeout(ctx, ConnectionTimeout)
	defer cancel()
	pool, err := tonchain.CreateLiteserverConnectionPool(ctxTimeout, liteServerURL)
	if err != nil {
		return nil, err
	}

	c.cacheMu.Lock()

	// Double-check: another goroutine may have created it
	cachedPool = c.pools[nodeIndex]
	if cachedPool != nil {
		c.cacheMu.Unlock()
		pool.Stop() // discard the one we just made
		return cachedPool, nil
	}
	defer c.cacheMu.Unlock()

	c.pools[nodeIndex] = pool

	return pool, nil
}

func (c *chain) evictClient(index int, name string, reason string) {
	c.cacheMu.Lock()
	defer c.cacheMu.Unlock()
	delete(c.clientCache, index)
	c.lggr.Warnw("evicted client due to error", "name", name, "reason", reason)
}

func (c *chain) listNodeStatuses(start, end int) ([]commontypes.NodeStatus, int, error) {
	stats := make([]commontypes.NodeStatus, 0)
	total := len(c.cfg.Nodes)
	if start >= total {
		return stats, total, chains.ErrOutOfRange
	}
	if end > total {
		end = total
	}
	nodes := c.cfg.Nodes[start:end]
	for _, node := range nodes {
		stat, err := config.NodeStatus(node, c.ChainID())
		if err != nil {
			return stats, total, err
		}
		stats = append(stats, stat)
	}
	return stats, total, nil
}
