// Package logtail provides bounded incremental and tail reads over MAA log
// files such as debug/asst.log.
package logtail

import (
	"errors"
	"io"
	"os"
	"path/filepath"
	"strconv"
	"strings"
)

// Checkpoint returns an opaque file-size marker for path, or "" if path cannot
// be stat'd.
func Checkpoint(path string) string {
	info, err := os.Stat(path)
	if err != nil {
		return ""
	}
	return filepath.Clean(path) + "|" + strconv.FormatInt(info.Size(), 10)
}

// ParseOffset extracts a non-negative byte offset from either a Checkpoint
// ("<path>|<offset>") or a plain decimal offset string.
func ParseOffset(checkpoint string) (int64, bool) {
	if checkpoint == "" {
		return 0, false
	}
	raw := checkpoint
	if index := strings.LastIndexByte(checkpoint, '|'); index >= 0 {
		raw = checkpoint[index+1:]
	}
	if raw == "" {
		return 0, false
	}
	value, err := strconv.ParseInt(raw, 10, 64)
	if err != nil || value < 0 {
		return 0, false
	}
	return value, true
}

// ReadHeadSince returns up to maxBytes appended to path since checkpoint,
// keeping the beginning of the new window when growth exceeds maxBytes.
func ReadHeadSince(path, checkpoint string, maxBytes int64) (string, error) {
	offset, ok := ParseOffset(checkpoint)
	if !ok {
		return "", nil
	}
	file, err := os.Open(path)
	if err != nil {
		return "", err
	}
	defer file.Close()
	info, err := file.Stat()
	if err != nil {
		return "", err
	}
	if info.Size() <= offset {
		return "", nil
	}
	length := info.Size() - offset
	if maxBytes > 0 && length > maxBytes {
		length = maxBytes
	}
	data, err := readExactWindow(file, offset, length)
	if err != nil {
		return "", err
	}
	return string(data), nil
}

// ReadTailSince returns up to maxBytes appended to path since checkpoint,
// keeping the tail of the new window when growth exceeds maxBytes. If the file
// was truncated below checkpoint or checkpoint is empty, it falls back to the
// last maxBytes of the file.
func ReadTailSince(path, checkpoint string, maxBytes int64) (string, error) {
	file, err := os.Open(path)
	if err != nil {
		return "", err
	}
	defer file.Close()
	info, err := file.Stat()
	if err != nil {
		return "", err
	}
	size := info.Size()
	offset := int64(0)
	if parsed, ok := ParseOffset(checkpoint); ok && parsed > 0 && parsed <= size {
		offset = parsed
	}
	if maxBytes > 0 && size-offset > maxBytes {
		offset = size - maxBytes
	}
	if offset >= size {
		return "", nil
	}
	data, err := readExactWindow(file, offset, size-offset)
	if err != nil {
		return "", err
	}
	return string(data), nil
}

// ReadTail returns at most the last maxBytes of path.
func ReadTail(path string, maxBytes int64) ([]byte, error) {
	file, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	defer file.Close()
	info, err := file.Stat()
	if err != nil {
		return nil, err
	}
	size := info.Size()
	offset := int64(0)
	if maxBytes > 0 && size > maxBytes {
		offset = size - maxBytes
	}
	return readExactWindow(file, offset, size-offset)
}

func readExactWindow(file *os.File, offset, length int64) ([]byte, error) {
	if length <= 0 {
		return nil, nil
	}
	buffer := make([]byte, length)
	n, err := file.ReadAt(buffer, offset)
	if err != nil && !errors.Is(err, io.EOF) {
		return nil, err
	}
	return buffer[:n], nil
}
