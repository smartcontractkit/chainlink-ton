package lib

import (
	"testing"

	"github.com/stretchr/testify/require"
)

func TestWithSharedCellRefsCollapsesRepeatedValues(t *testing.T) {
	sharedMap := map[string]any{"v": "x"}
	sharedSlice := []any{"a", "b"}
	root := map[string]any{
		"m1": sharedMap,
		"m2": sharedMap,
		"s1": sharedSlice,
		"s2": sharedSlice,
	}

	info, err := NewMessageInfo("test", root)
	require.NoError(t, err)
	require.NotContains(t, info.Body().Compact(), `"$cell"`, "default rendering must stay lossless")

	refs := WithSharedCellRefs(info)
	compact := refs.Body().Compact()
	require.Contains(t, compact, `"$cell"`, "repeated values must render as references")
	require.Contains(t, refs.Body().Describe(), `"$cell"`, "pretty rendering must also use references")
}
