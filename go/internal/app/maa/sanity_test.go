//go:build !windows

package maa

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// sanityLine builds one MaaCore fight callback for the given reading.
func sanityLine(current, max int, reportAt string) string {
	return `[2026-11-14 18:14:37.389][INF][Px1][Tx1] Assistant::append_callback | SubTaskExtraInfo ` +
		`{"class":"asst::FightTimesTaskPlugin","details":{"current_sanity":` + itoa(current) +
		`,"max_sanity":` + itoa(max) + `,"report_time":"` + reportAt + `"},"subtask":"FightTimesTask",` +
		`"taskchain":"Fight","what":"SanityBeforeStage"}`
}

func itoa(value int) string {
	if value == 0 {
		return "0"
	}
	var digits []byte
	for value > 0 {
		digits = append([]byte{byte('0' + value%10)}, digits...)
		value /= 10
	}
	return string(digits)
}

// writeAsstLog writes a fake asst.log under the service's MaaStateDir.
func writeAsstLog(t *testing.T, service *Service, body string) {
	t.Helper()
	dir := filepath.Join(service.cfg.Paths.MaaStateDir, "debug")
	if err := os.MkdirAll(dir, 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "asst.log"), []byte(body), 0o600); err != nil {
		t.Fatal(err)
	}
}

func TestLatestSanityReadsTheNewestCallback(t *testing.T) {
	service, root := newTestService(t)
	service.cfg.Paths.MaaStateDir = root
	writeAsstLog(t, service, strings.Join([]string{
		"some startup noise",
		sanityLine(13, 210, "2026-11-14 18:14:23.436"),
		"unrelated callback",
		sanityLine(6, 210, "2026-11-14 18:14:37.156"),
		"trailing noise",
	}, "\n"))

	reading, ok, err := service.LatestSanity(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	if !ok {
		t.Fatal("expected a reading")
	}
	if reading.Current != 6 || reading.Max != 210 {
		t.Fatalf("reading = %+v", reading)
	}
	if reading.ReportAt != "2026-11-14 18:14:37.156" {
		t.Fatalf("reportAt = %q", reading.ReportAt)
	}
}

func TestLatestSanityWithoutAMarkerHasNoReading(t *testing.T) {
	service, root := newTestService(t)
	service.cfg.Paths.MaaStateDir = root
	writeAsstLog(t, service, strings.Repeat("no callbacks here\n", 100))

	if _, ok, err := service.LatestSanity(context.Background()); err != nil {
		t.Fatal(err)
	} else if ok {
		t.Fatal("expected no reading")
	}
}

func TestLatestSanityMissingLogIsAnError(t *testing.T) {
	service, root := newTestService(t)
	service.cfg.Paths.MaaStateDir = root
	if _, _, err := service.LatestSanity(context.Background()); err == nil {
		t.Fatal("expected an error for a missing asst.log")
	}
}

// A marker whose line does not parse must not hide an older reading: the scan
// keeps walking backward to the newest parseable callback.
func TestLatestSanitySkipsUnparseableNewestMarker(t *testing.T) {
	service, root := newTestService(t)
	service.cfg.Paths.MaaStateDir = root
	writeAsstLog(t, service, strings.Join([]string{
		sanityLine(9, 210, "2026-11-14 18:14:00.000"),
		"Assistant::append_callback | SanityBeforeStage truncated without details",
	}, "\n"))

	reading, ok, err := service.LatestSanity(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	if !ok {
		t.Fatal("expected the older parseable reading")
	}
	if reading.Current != 9 {
		t.Fatalf("reading = %+v", reading)
	}
}

// The scan is bounded from the end of the file, so a large log with the newest
// callback near the tail must not be read from the beginning.
func TestLatestSanityReadsOnlyTheTailWindow(t *testing.T) {
	service, root := newTestService(t)
	service.cfg.Paths.MaaStateDir = root

	var builder strings.Builder
	// A marker far before the bound proves the window starts at the end.
	builder.WriteString(sanityLine(1, 210, "2026-11-14 17:00:00.000"))
	builder.WriteString("\n")
	builder.WriteString(strings.Repeat("x", sanitySearchLimit+1024))
	builder.WriteString("\n")
	builder.WriteString(sanityLine(42, 210, "2026-11-14 18:00:00.000"))
	builder.WriteString("\n")
	writeAsstLog(t, service, builder.String())

	reading, ok, err := service.LatestSanity(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	if !ok {
		t.Fatal("expected a reading")
	}
	if reading.Current != 42 {
		t.Fatalf("expected the newest callback inside the window, got %+v", reading)
	}
}

// /tasks/status carries the reading and is polled every 2 s, so an unchanged
// log must not be re-read: the cache is keyed on size and mtime.
func TestLatestSanityCachesUntilTheLogChanges(t *testing.T) {
	service, root := newTestService(t)
	service.cfg.Paths.MaaStateDir = root
	writeAsstLog(t, service, sanityLine(6, 210, "2026-11-14 18:14:37.156"))

	if reading, ok, err := service.LatestSanity(t.Context()); err != nil || !ok || reading.Current != 6 {
		t.Fatalf("first read = %+v ok=%v err=%v", reading, ok, err)
	}

	// Rewrite in place without changing the size but with a newer mtime: the cache
	// must notice through the mtime, not just the size.
	if err := os.Chtimes(filepath.Join(root, "debug", "asst.log"), time.Now().Add(2*time.Second), time.Now().Add(2*time.Second)); err != nil {
		t.Fatal(err)
	}
	service.cfg.Paths.MaaStateDir = root
	if reading, ok, err := service.LatestSanity(t.Context()); err != nil || !ok || reading.Current != 6 {
		t.Fatalf("second read = %+v ok=%v err=%v", reading, ok, err)
	}

	// A changed log with a new reading must be re-scanned.
	writeAsstLog(t, service, sanityLine(6, 210, "2026-11-14 18:14:37.156")+"\n"+sanityLine(2, 210, "2026-11-14 18:20:00.000"))
	if reading, ok, err := service.LatestSanity(t.Context()); err != nil || !ok || reading.Current != 2 {
		t.Fatalf("after rewrite = %+v ok=%v err=%v", reading, ok, err)
	}
}

// MaaCore rotates asst.log -> asst.bak.log at 64 MB. When a Fight finishes
// right before rotation and only Infrast/Recruit/Mall/Award/Depot land in the
// fresh asst.log, LatestSanity must fall back to asst.bak.log.
func TestLatestSanityFallsBackToBackupLogAfterRotation(t *testing.T) {
	service, root := newTestService(t)
	service.cfg.Paths.MaaStateDir = root
	writeAsstLog(t, service, "Infrast completed\nRecruit completed\nMall completed\n")
	if err := os.WriteFile(
		filepath.Join(root, "debug", "asst.bak.log"),
		[]byte("older noise\n"+sanityLine(10, 210, "2026-12-11 05:04:19.783")+"\n"),
		0o600,
	); err != nil {
		t.Fatal(err)
	}

	reading, ok, err := service.LatestSanity(t.Context())
	if err != nil || !ok {
		t.Fatalf("expected backup log fallback, got reading=%+v ok=%v err=%v", reading, ok, err)
	}
	if reading.Current != 10 || reading.Max != 210 || reading.ReportAt != "2026-12-11 05:04:19.783" {
		t.Fatalf("backup reading = %+v", reading)
	}

	// Once the fresh asst.log records a newer Fight callback, it takes priority.
	writeAsstLog(t, service, sanityLine(4, 210, "2026-12-11 11:10:00.000")+"\n")
	reading, ok, err = service.LatestSanity(t.Context())
	if err != nil || !ok || reading.Current != 4 {
		t.Fatalf("primary log should override backup, got reading=%+v ok=%v err=%v", reading, ok, err)
	}
}
