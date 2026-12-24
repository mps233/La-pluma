package jsonstore

import (
	"os"
	"path/filepath"
	"sync/atomic"
	"testing"
	"time"
)

func TestFileCacheHitsAndInvalidatesOnChange(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "data.json")
	if err := os.WriteFile(path, []byte(`{"v":1}`), 0o600); err != nil {
		t.Fatal(err)
	}

	var cache FileCache[int]
	var loads atomic.Int32
	load := func() (int, error) {
		return int(loads.Add(1)), nil
	}

	v1, err := cache.Get(dir, []string{path}, load)
	if err != nil || v1 != 1 {
		t.Fatalf("first load = (%d, %v), want (1, nil)", v1, err)
	}
	v2, err := cache.Get(dir, []string{path}, load)
	if err != nil || v2 != 1 {
		t.Fatalf("cached load = (%d, %v), want (1, nil)", v2, err)
	}

	// Modify file content + mtime -> must invalidate.
	if err := os.WriteFile(path, []byte(`{"v":22}`), 0o600); err != nil {
		t.Fatal(err)
	}
	future := time.Now().Add(2 * time.Second)
	_ = os.Chtimes(path, future, future)

	v3, err := cache.Get(dir, []string{path}, load)
	if err != nil || v3 != 2 {
		t.Fatalf("reloaded = (%d, %v), want (2, nil)", v3, err)
	}

	// Different key -> must invalidate.
	v4, err := cache.Get(dir+"-other", []string{path}, load)
	if err != nil || v4 != 3 {
		t.Fatalf("key switch = (%d, %v), want (3, nil)", v4, err)
	}

	cache.Clear()
	v5, err := cache.Get(dir+"-other", []string{path}, load)
	if err != nil || v5 != 4 {
		t.Fatalf("after clear = (%d, %v), want (4, nil)", v5, err)
	}
}
