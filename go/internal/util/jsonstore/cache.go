package jsonstore

import (
	"os"
	"slices"
	"sync"
)

type fileStamp struct {
	path    string
	exists  bool
	size    int64
	modNano int64
}

func statFiles(paths []string) []fileStamp {
	stamps := make([]fileStamp, len(paths))
	for i, p := range paths {
		stamps[i].path = p
		if info, err := os.Stat(p); err == nil {
			stamps[i].exists = true
			stamps[i].size = info.Size()
			stamps[i].modNano = info.ModTime().UnixNano()
		}
	}
	return stamps
}

// FileCache caches a derived value loaded from one or more files on disk and
// automatically invalidates it whenever any watched file's existence, size, or
// modification time changes (or when the cache key changes).
//
// Callers must treat returned reference values (maps, slices, pointers) as
// read-only.
type FileCache[T any] struct {
	mu     sync.RWMutex
	loadMu sync.Mutex
	key    string
	stamps []fileStamp
	value  T
	valid  bool
}

// Get returns the cached value if key and all watched file stamps match,
// otherwise invokes loader (serialized across concurrent misses) and caches
// successful results.
func (c *FileCache[T]) Get(key string, watchPaths []string, loader func() (T, error)) (T, error) {
	stamps := statFiles(watchPaths)

	c.mu.RLock()
	if c.valid && c.key == key && slices.Equal(c.stamps, stamps) {
		val := c.value
		c.mu.RUnlock()
		return val, nil
	}
	c.mu.RUnlock()

	c.loadMu.Lock()
	defer c.loadMu.Unlock()

	// Re-check after acquiring loadMu in case another goroutine already loaded it.
	stamps = statFiles(watchPaths)
	c.mu.RLock()
	if c.valid && c.key == key && slices.Equal(c.stamps, stamps) {
		val := c.value
		c.mu.RUnlock()
		return val, nil
	}
	c.mu.RUnlock()

	val, err := loader()
	if err != nil {
		var zero T
		return zero, err
	}

	c.mu.Lock()
	c.key = key
	c.stamps = stamps
	c.value = val
	c.valid = true
	c.mu.Unlock()
	return val, nil
}

// Clear drops any cached value.
func (c *FileCache[T]) Clear() {
	c.mu.Lock()
	var zero T
	c.key = ""
	c.stamps = nil
	c.value = zero
	c.valid = false
	c.mu.Unlock()
}
