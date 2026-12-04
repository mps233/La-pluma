package maa

import (
	"bytes"
	"context"
	"io"
	"os"
	"path/filepath"

	"github.com/mps233/la-pluma/go/internal/infra/maa/results"
)

// sanitySearchLimit bounds the backward scan: asst.log can pass 40 MB, and a reading from earlier
// in the session is still within a few MB of the end. A log that has no fight in this window has no
// reading to show.
const sanitySearchLimit = 16 * 1024 * 1024

// sanityMarker is the callback name written once per fight stage start.
var sanityMarker = []byte("SanityBeforeStage")

// LatestSanity returns the newest current/max sanity MaaCore reported. The callback is written
// during fight stages, so it can sit far behind the log tail once the game is idle; the scan reads
// one bounded window from the end and walks its markers backward instead of reading the whole file.
//
// The window is read into a single buffer and searched in place. Prepending each 256 KiB chunk to
// an accumulating tail copied the whole window once per chunk (about 500 MiB of memcpy for a 16 MiB
// window, measured at 180 ms per call on a 47 MB asst.log); one ReadAt pass plus a backward
// LastIndex is a straight scan at about 11 ms.
//
// The result is cached against the log's size and mtime. `/tasks/status` carries this reading and is
// polled every 2 s while a task runs, so without the cache a dashboard poll would re-read the window
// each time; with it an unchanged log costs one stat.
func (s *Service) LatestSanity(_ context.Context) (results.SanityReading, bool, error) {
	path := filepath.Join(s.cfg.Paths.MaaStateDir, "debug", "asst.log")
	file, err := os.Open(path)
	if err != nil {
		return results.SanityReading{}, false, err
	}
	defer file.Close()

	info, err := file.Stat()
	if err != nil {
		return results.SanityReading{}, false, err
	}

	size := info.Size()
	modTime := info.ModTime()

	s.sanityMu.Lock()
	if s.sanityValid && s.sanitySize == size && s.sanityModTime.Equal(modTime) {
		reading, ok := s.sanityReading, s.sanityOK
		s.sanityMu.Unlock()
		return reading, ok, nil
	}
	s.sanityMu.Unlock()

	reading, ok, err := scanLatestSanity(file, size)
	if err != nil {
		return results.SanityReading{}, false, err
	}

	s.sanityMu.Lock()
	s.sanitySize = size
	s.sanityModTime = modTime
	s.sanityReading = reading
	s.sanityOK = ok
	s.sanityValid = true
	s.sanityMu.Unlock()

	return reading, ok, nil
}

// scanLatestSanity reads the newest marker out of the bounded window at the end of file.
func scanLatestSanity(file *os.File, size int64) (results.SanityReading, bool, error) {
	if size <= 0 {
		return results.SanityReading{}, false, nil
	}
	window := size
	if window > sanitySearchLimit {
		window = sanitySearchLimit
	}
	offset := size - window

	buf := make([]byte, window)
	read := int64(0)
	for read < window {
		n, readErr := file.ReadAt(buf[read:], offset+read)
		read += int64(n)
		if readErr != nil {
			if readErr == io.EOF {
				break
			}
			return results.SanityReading{}, false, readErr
		}
	}
	buf = buf[:read]

	// A marker whose line does not parse keeps the search going: the newest reading is the last one
	// that parsed, not the last marker present.
	for searchEnd := len(buf); searchEnd > 0; {
		index := bytes.LastIndex(buf[:searchEnd], sanityMarker)
		if index < 0 {
			break
		}
		lineStart := bytes.LastIndexByte(buf[:index], '\n') + 1
		lineEnd := len(buf)
		if next := bytes.IndexByte(buf[index:], '\n'); next >= 0 {
			lineEnd = index + next
		}
		if reading, ok := results.LatestSanityState(string(buf[lineStart:lineEnd])); ok {
			return reading, true, nil
		}
		searchEnd = index
	}

	return results.SanityReading{}, false, nil
}
