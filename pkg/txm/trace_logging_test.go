package txm

import (
	"bytes"
	"encoding/json"
	"io"
	"testing"

	"github.com/stretchr/testify/require"
	"go.uber.org/zap"
	"go.uber.org/zap/zapcore"

	"github.com/smartcontractkit/chainlink-common/pkg/logger"
)

func testLoggerAtLevel(lvl zapcore.Level, w io.Writer) logger.Logger {
	core := zapcore.NewCore(
		zapcore.NewJSONEncoder(zap.NewProductionEncoderConfig()),
		zapcore.AddSync(w),
		lvl,
	)
	return logger.NewWithCores(core)
}

func TestLazyTraceDumpRendersOnlyWhenDebugEnabled(t *testing.T) {
	var renders int
	dump := lazyTraceDump(func() string {
		renders++
		return "rendered"
	})

	testLoggerAtLevel(zapcore.InfoLevel, io.Discard).Debugw("Msg tree trace", zap.Stringer("trace", dump))
	require.Zero(t, renders, "dump must not be rendered when debug is disabled")

	testLoggerAtLevel(zapcore.DebugLevel, io.Discard).Debugw("Msg tree trace", zap.Stringer("trace", dump))
	require.Equal(t, 1, renders)
}

func TestLazyTraceDumpEncodesAsTraceString(t *testing.T) {
	var buf bytes.Buffer
	dump := lazyTraceDump(func() string {
		return "rendered"
	})

	testLoggerAtLevel(zapcore.DebugLevel, &buf).Debugw("Msg tree trace", zap.Stringer("trace", dump))

	var entry map[string]any
	require.NoError(t, json.Unmarshal(buf.Bytes(), &entry))
	require.Equal(t, "rendered", entry["trace"])
}
