package maa

import (
	"os"
	"path/filepath"
	"testing"
)

func TestCopilotIDsFromArgs(t *testing.T) {
	cases := []struct {
		args []string
		want []int
	}{
		{[]string{"prts://26766"}, []int{26766}},
		{[]string{"prts://26766", "prts://26766", "prts://108601"}, []int{26766, 108601}},
		{[]string{"prts://s56593"}, nil},
		{[]string{"/tmp/local.json", "https://prts.plus/copilot/1"}, nil},
		{[]string{"PRTS://42"}, []int{42}},
		{nil, nil},
	}
	for _, testCase := range cases {
		got := CopilotIDsFromArgs(testCase.args)
		if len(got) != len(testCase.want) {
			t.Fatalf("%v -> %v, want %v", testCase.args, got, testCase.want)
		}
		for index := range got {
			if got[index] != testCase.want[index] {
				t.Fatalf("%v -> %v, want %v", testCase.args, got, testCase.want)
			}
		}
	}
}

func TestInvalidateCopilotCacheRemovesOnlyRequestedIDs(t *testing.T) {
	cacheDir := t.TempDir()
	copilotDir := filepath.Join(cacheDir, "copilot")
	if err := os.MkdirAll(copilotDir, 0o755); err != nil {
		t.Fatal(err)
	}
	for _, name := range []string{"101.json", "202.json", "303.json"} {
		if err := os.WriteFile(filepath.Join(copilotDir, name), []byte("{}"), 0o600); err != nil {
			t.Fatal(err)
		}
	}

	removed := InvalidateCopilotCache(cacheDir, []int{101, 101, 0, -1, 999})
	if removed != 1 {
		t.Fatalf("removed = %d", removed)
	}
	if _, err := os.Stat(filepath.Join(copilotDir, "101.json")); !os.IsNotExist(err) {
		t.Fatalf("101.json still exists: %v", err)
	}
	for _, name := range []string{"202.json", "303.json"} {
		if _, err := os.Stat(filepath.Join(copilotDir, name)); err != nil {
			t.Fatalf("%s should remain: %v", name, err)
		}
	}
}

func TestInvalidateCopilotCacheToleratesMissingDir(t *testing.T) {
	if removed := InvalidateCopilotCache(filepath.Join(t.TempDir(), "missing"), []int{1}); removed != 0 {
		t.Fatalf("removed = %d", removed)
	}
	if removed := InvalidateCopilotCache("", []int{1}); removed != 0 {
		t.Fatalf("removed = %d", removed)
	}
}
