package config

import (
	"testing"

	"github.com/stretchr/testify/assert"
)

func TestChainDefaultGettersDoNotAliasGlobals(t *testing.T) {
	var c1, c2 Chain

	txm1 := c1.TxManager()
	origRetries := txm1.MaxSendRetryAttempts
	txm1.MaxSendRetryAttempts = origRetries + 99
	assert.Equal(t, origRetries, c2.TxManager().MaxSendRetryAttempts)
}
