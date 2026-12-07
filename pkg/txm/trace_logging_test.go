package txm

import (
	"io"
	"testing"

	"github.com/stretchr/testify/require"
	"go.uber.org/zap"
	"go.uber.org/zap/zapcore"

	"github.com/smartcontractkit/chainlink-common/pkg/logger"
)

func testLoggerAtLevel(lvl zapcore.Level) logger.Logger {
	core := zapcore.NewCore(
		zapcore.NewJSONEncoder(zap.NewProductionEncoderConfig()),
		zapcore.AddSync(io.Discard),
		lvl,
	)
	return logger.NewWithCores(core)
}

func TestLazyTraceDumpRendersOnlyWhenDebugEnabled(t *testing.T) {
	var renders int
	dump := lazyTraceDump(func() string {
		renders++
		return "trace"
	})

	testLoggerAtLevel(zapcore.InfoLevel).Debugw("Msg tree trace", "trace", dump)
	require.Zero(t, renders, "dump must not be rendered when debug is disabled")

	testLoggerAtLevel(zapcore.DebugLevel).Debugw("Msg tree trace", "trace", dump)
	require.Equal(t, 1, renders)
}
