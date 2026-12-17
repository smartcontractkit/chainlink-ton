package txm

// lazyTraceDump implements fmt.Stringer so zap encodes it as a string and calls
// String only when the log entry is actually emitted.
type lazyTraceDump func() string

func (f lazyTraceDump) String() string {
	return f()
}
