// Package logtail provides bounded incremental and tail reads over MAA log
// files such as debug/asst.log.
package logtail

import (
	"bufio"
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

func openAppendedWindow(path, checkpoint string, maxBytes int64) (*os.File, int64, int64, error) {
	offset, ok := ParseOffset(checkpoint)
	if !ok {
		return nil, 0, 0, nil
	}
	file, err := os.Open(path)
	if err != nil {
		return nil, 0, 0, err
	}
	info, err := file.Stat()
	if err != nil {
		file.Close()
		return nil, 0, 0, err
	}
	if info.Size() <= offset {
		file.Close()
		return nil, 0, 0, nil
	}
	length := info.Size() - offset
	if maxBytes > 0 && length > maxBytes {
		length = maxBytes
	}
	return file, offset, length, nil
}

// ReadHeadSince returns up to maxBytes appended to path since checkpoint,
// keeping the beginning of the new window when growth exceeds maxBytes.
func ReadHeadSince(path, checkpoint string, maxBytes int64) (string, error) {
	file, offset, length, err := openAppendedWindow(path, checkpoint, maxBytes)
	if err != nil || file == nil {
		return "", err
	}
	defer file.Close()
	data, err := readExactWindow(file, offset, length)
	if err != nil {
		return "", err
	}
	return string(data), nil
}

// ReadMatchingLinesSince streams bytes appended to path since checkpoint (up to
// maxScanBytes when positive) and returns only lines containing needle (capped
// at maxOutBytes when positive). This keeps callback extraction lossless across
// multi-megabyte verbose logs such as long Infrast runs without holding the
// full raw log in memory.
func ReadMatchingLinesSince(path, checkpoint, needle string, maxScanBytes, maxOutBytes int64) (string, error) {
	if needle == "" {
		return ReadAnyMatchingLinesSince(path, checkpoint, nil, maxScanBytes, maxOutBytes)
	}
	return ReadAnyMatchingLinesSince(path, checkpoint, []string{needle}, maxScanBytes, maxOutBytes)
}

// ReadAnyMatchingLinesSince streams bytes appended to path since checkpoint (up
// to maxScanBytes when positive) and returns lines containing any needle in
// needles (or all lines when needles is empty), capped at maxOutBytes.
func ReadAnyMatchingLinesSince(path, checkpoint string, needles []string, maxScanBytes, maxOutBytes int64) (string, error) {
	file, offset, limit, err := openAppendedWindow(path, checkpoint, maxScanBytes)
	if err != nil || file == nil {
		return "", err
	}
	defer file.Close()
	if _, err := file.Seek(offset, io.SeekStart); err != nil {
		return "", err
	}
	reader := bufio.NewReaderSize(io.LimitReader(file, limit), 64*1024)
	var out strings.Builder
	for {
		line, readErr := reader.ReadString('\n')
		if len(line) > 0 && lineMatchesAny(line, needles) {
			if maxOutBytes > 0 && int64(out.Len()+len(line)) > maxOutBytes {
				break
			}
			out.WriteString(line)
		}
		if readErr != nil {
			if errors.Is(readErr, io.EOF) {
				break
			}
			return out.String(), readErr
		}
	}
	return out.String(), nil
}

func lineMatchesAny(line string, needles []string) bool {
	if len(needles) == 0 {
		return true
	}
	for _, needle := range needles {
		if needle == "" || strings.Contains(line, needle) {
			return true
		}
	}
	return false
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
