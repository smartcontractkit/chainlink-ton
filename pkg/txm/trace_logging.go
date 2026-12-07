package txm

import "go.uber.org/zap/zapcore"

// lazyTraceDump renders a trace visualization only when the log entry is
// actually emitted. It is passed to Debugw as a zapcore.ObjectMarshaler, so no
// dump work is done when debug logging is disabled.
type lazyTraceDump func() string

func (f lazyTraceDump) MarshalLogObject(enc zapcore.ObjectEncoder) error {
	enc.AddString("trace", f())
	return nil
}
