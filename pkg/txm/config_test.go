package txm

import (
	"math"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/smartcontractkit/chainlink-common/pkg/config"
)

func TestConfig_ApplyDefaults(t *testing.T) {
	t.Run("applies all defaults to empty config", func(t *testing.T) {
		cfg := &Config{}
		cfg.ApplyDefaults()

		assert.Equal(t, DefaultConfigSet.BroadcastChanSize, cfg.BroadcastChanSize)
		assert.Equal(t, DefaultConfigSet.ConfirmPollInterval, cfg.ConfirmPollInterval)
		assert.Equal(t, DefaultConfigSet.SendRetryDelay, cfg.SendRetryDelay)
		assert.Equal(t, DefaultConfigSet.MaxSendRetryAttempts, cfg.MaxSendRetryAttempts)
		assert.Equal(t, DefaultConfigSet.MaxSendRetryDelay, cfg.MaxSendRetryDelay)
		assert.Equal(t, DefaultConfigSet.TxExpiration, cfg.TxExpiration)
		assert.Equal(t, DefaultConfigSet.CleanupInterval, cfg.CleanupInterval)
		assert.Equal(t, DefaultConfigSet.FinalizedTxRetention, cfg.FinalizedTxRetention)
	})

	t.Run("preserves custom values and applies defaults to missing fields", func(t *testing.T) {
		customBroadcastSize := uint(500)
		customRetryDelay := config.MustNewDuration(15 * time.Second)

		cfg := &Config{
			BroadcastChanSize: customBroadcastSize,
			SendRetryDelay:    customRetryDelay,
		}
		cfg.ApplyDefaults()

		// Custom values
		assert.Equal(t, customBroadcastSize, cfg.BroadcastChanSize)
		assert.Equal(t, customRetryDelay, cfg.SendRetryDelay)

		// Defaults, except the unset max follows the larger custom send delay.
		assert.Equal(t, DefaultConfigSet.ConfirmPollInterval, cfg.ConfirmPollInterval)
		assert.Equal(t, DefaultConfigSet.MaxSendRetryAttempts, cfg.MaxSendRetryAttempts)
		assert.Equal(t, customRetryDelay, cfg.MaxSendRetryDelay)
		assert.Equal(t, DefaultConfigSet.TxExpiration, cfg.TxExpiration)
		assert.Equal(t, DefaultConfigSet.CleanupInterval, cfg.CleanupInterval)
		assert.Equal(t, DefaultConfigSet.FinalizedTxRetention, cfg.FinalizedTxRetention)
		assert.NoError(t, cfg.ValidateConfig())
	})

	t.Run("all fields set - nothing should change", func(t *testing.T) {
		customConfig := Config{
			BroadcastChanSize:    999,
			ConfirmPollInterval:  config.MustNewDuration(1 * time.Second),
			SendRetryDelay:       config.MustNewDuration(2 * time.Second),
			MaxSendRetryAttempts: 10,
			MaxSendRetryDelay:    config.MustNewDuration(1 * time.Minute),
			TxExpiration:         config.MustNewDuration(10 * time.Minute),
			CleanupInterval:      config.MustNewDuration(120 * time.Minute),
			FinalizedTxRetention: config.MustNewDuration(3 * time.Hour),
		}

		original := customConfig
		customConfig.ApplyDefaults()

		// All values should remain unchanged
		assert.Equal(t, original.BroadcastChanSize, customConfig.BroadcastChanSize)
		assert.Equal(t, original.ConfirmPollInterval, customConfig.ConfirmPollInterval)
		assert.Equal(t, original.SendRetryDelay, customConfig.SendRetryDelay)
		assert.Equal(t, original.MaxSendRetryAttempts, customConfig.MaxSendRetryAttempts)
		assert.Equal(t, original.TxExpiration, customConfig.TxExpiration)
		assert.Equal(t, original.CleanupInterval, customConfig.CleanupInterval)
		assert.Equal(t, original.FinalizedTxRetention, customConfig.FinalizedTxRetention)
	})
}

func TestConfig_ValidateConfig(t *testing.T) {
	valid := func() Config {
		cfg := Config{}
		cfg.ApplyDefaults()
		return cfg
	}

	t.Run("default config passes", func(t *testing.T) {
		cfg := valid()
		assert.NoError(t, cfg.ValidateConfig())
	})

	t.Run("accepts positive durations", func(t *testing.T) {
		for name, d := range map[string]time.Duration{
			"default": DefaultConfigSet.TxExpiration.Duration(),
			// any positive duration is accepted: no TxExpiration can make the expiration timestamp overflow
			"max duration": math.MaxInt64,
		} {
			t.Run(name, func(t *testing.T) {
				cfg := valid()
				cfg.TxExpiration = config.MustNewDuration(d)
				assert.NoError(t, cfg.ValidateConfig())
			})
		}
	})

	durationFields := []struct {
		name string
		set  func(*Config, *config.Duration)
	}{
		{"ConfirmPollInterval", func(c *Config, d *config.Duration) { c.ConfirmPollInterval = d }},
		{"SendRetryDelay", func(c *Config, d *config.Duration) { c.SendRetryDelay = d }},
		{"MaxSendRetryDelay", func(c *Config, d *config.Duration) { c.MaxSendRetryDelay = d }},
		{"TxExpiration", func(c *Config, d *config.Duration) { c.TxExpiration = d }},
		{"CleanupInterval", func(c *Config, d *config.Duration) { c.CleanupInterval = d }},
		{"FinalizedTxRetention", func(c *Config, d *config.Duration) { c.FinalizedTxRetention = d }},
		{"SendTimeout", func(c *Config, d *config.Duration) { c.SendTimeout = d }},
		{"TraceTimeout", func(c *Config, d *config.Duration) { c.TraceTimeout = d }},
	}

	for _, field := range durationFields {
		t.Run(field.name+" is nil", func(t *testing.T) {
			cfg := valid()
			field.set(&cfg, nil)
			require.ErrorContains(t, cfg.ValidateConfig(), field.name)
		})
		t.Run(field.name+" is zero", func(t *testing.T) {
			cfg := valid()
			field.set(&cfg, config.MustNewDuration(0))
			require.ErrorContains(t, cfg.ValidateConfig(), field.name)
		})
	}

	t.Run("MaxSendRetryDelay equal to SendRetryDelay is accepted", func(t *testing.T) {
		cfg := valid()
		cfg.SendRetryDelay = config.MustNewDuration(5 * time.Second)
		cfg.MaxSendRetryDelay = config.MustNewDuration(5 * time.Second)
		assert.NoError(t, cfg.ValidateConfig())
	})

	t.Run("MaxSendRetryDelay less than SendRetryDelay is rejected", func(t *testing.T) {
		cfg := valid()
		cfg.SendRetryDelay = config.MustNewDuration(5 * time.Second)
		cfg.MaxSendRetryDelay = config.MustNewDuration(time.Second)
		err := cfg.ValidateConfig()
		require.ErrorContains(t, err, "MaxSendRetryDelay")
		require.ErrorContains(t, err, "SendRetryDelay")
	})
}
