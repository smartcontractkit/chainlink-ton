package txm

// lazyTraceDump renders a trace visualization only when String is called. Pass
// it through zap.Stringer so disabled debug logs never call it.
type lazyTraceDump func() string

func (f lazyTraceDump) String() string {
	return f()
}
