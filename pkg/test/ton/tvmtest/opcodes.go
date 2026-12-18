// Package tvmtest provides reusable assertions for TON Go bindings.
package tvmtest

import (
	"fmt"
	"os"
	"path/filepath"
	"reflect"
	"regexp"
	"strconv"
	"strings"
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/smartcontractkit/chainlink-ton/cciplib/ton/tvm"
)

var tolkStructOpcodePattern = regexp.MustCompile(`^\s*struct\s*\(\s*(0x[0-9a-fA-F]+)\s*\)\s*([A-Za-z_][A-Za-z0-9_]*)`)

// OpcodeSpec configures CheckOpcodes.
type OpcodeSpec struct {
	// Prefix is prepended to the Go type name to form the on-chain Tolk struct
	// name, e.g. "TokenPool_" -> "TokenPool_SetDeployableCode".
	Prefix string

	// Package restricts validation to types declared in this Go package path.
	// Types from other packages (shared libs, aliases) are skipped and covered
	// by their own package's test.
	Package string

	// TolkNames overrides the derived Tolk struct name for Go types whose Tolk
	// name does not follow the Prefix+GoName convention.
	TolkNames map[string]string

	// Skip lists Go types whose opcode is intentionally excluded from validation.
	Skip map[string]bool
}

// CheckOpcodes verifies that every opcode registered in a contract's TLBMap
// equals the opcode declared for the corresponding Tolk struct in contracts/contracts.
func CheckOpcodes(t *testing.T, tlbs tvm.TLBMap, spec OpcodeSpec) {
	t.Helper()

	contractOpcodes := loadContractOpcodes(t)

	for magic, v := range tlbs {
		if magic == tvm.TLBMapKeyStorage {
			continue
		}
		rt := reflect.TypeOf(v)
		if rt == nil || rt.Kind() != reflect.Struct {
			continue
		}
		if spec.Package != "" && rt.PkgPath() != spec.Package {
			continue
		}

		name := goTypeName(rt)
		if spec.Skip[name] {
			continue
		}
		tolkName := spec.Prefix + name
		if override, ok := spec.TolkNames[name]; ok {
			tolkName = override
		}

		t.Run(name, func(t *testing.T) {
			want, ok := contractOpcodes[tolkName]
			require.True(t, ok, "Tolk struct %s not found under contracts/contracts", tolkName)
			require.Equal(t, want, magic,
				"opcode mismatch for %s: TLBMap has 0x%08X, %s declares 0x%08X",
				name, magic, tolkName, want)
		})
	}
}

func loadContractOpcodes(t *testing.T) map[string]uint64 {
	t.Helper()

	root, err := findRepoRoot()
	require.NoError(t, err)
	contractsDir := filepath.Join(root, "contracts", "contracts")

	opcodes := make(map[string]uint64)
	err = filepath.WalkDir(contractsDir, func(path string, entry os.DirEntry, walkErr error) error {
		if walkErr != nil {
			return walkErr
		}
		if entry.IsDir() || filepath.Ext(path) != ".tolk" {
			return nil
		}
		data, err := os.ReadFile(path)
		if err != nil {
			return err
		}
		for _, line := range strings.Split(string(data), "\n") {
			match := tolkStructOpcodePattern.FindStringSubmatch(line)
			if match == nil {
				continue
			}
			opcode, err := strconv.ParseUint(strings.TrimPrefix(strings.ToLower(match[1]), "0x"), 16, 64)
			if err != nil {
				return fmt.Errorf("parse opcode %s for %s in %s: %w", match[1], match[2], path, err)
			}
			name := match[2]
			if existing, ok := opcodes[name]; ok && existing != opcode {
				return fmt.Errorf("conflicting opcodes for Tolk struct %s: 0x%08X and 0x%08X", name, existing, opcode)
			}
			opcodes[name] = opcode
		}
		return nil
	})
	require.NoError(t, err)
	require.NotEmpty(t, opcodes)
	return opcodes
}

func findRepoRoot() (string, error) {
	dir, err := os.Getwd()
	if err != nil {
		return "", err
	}
	for {
		if _, err := os.Stat(filepath.Join(dir, "go.mod")); err == nil {
			return dir, nil
		}
		parent := filepath.Dir(dir)
		if parent == dir {
			return "", fmt.Errorf("go.mod not found above %s", dir)
		}
		dir = parent
	}
}

// goTypeName returns the bare type name, stripping any generic instantiation
// suffix (e.g. "RMNAccessControlMessage[interface {}]" -> "RMNAccessControlMessage").
func goTypeName(rt reflect.Type) string {
	name := rt.Name()
	if i := strings.IndexByte(name, '['); i >= 0 {
		name = name[:i]
	}
	return name
}
