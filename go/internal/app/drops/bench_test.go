package drops

import (
	"fmt"
	"testing"
	"time"

	"github.com/mps233/la-pluma/go/internal/config"
	"github.com/mps233/la-pluma/go/internal/util/jsonstore"
)

func setupDropBenchFixtures(b *testing.B, days int) *Service {
	b.Helper()
	dir := b.TempDir()
	now := time.Date(2026, 12, 25, 12, 0, 0, 0, time.UTC)
	svc := NewWithOptions(config.Paths{DataDir: dir}, Options{
		TimeZone: "Asia/Shanghai",
		StatsTTL: -1,
		Now:      func() time.Time { return now },
	})
	svc.statsTTL = 0
	if err := jsonstore.EnsureDir(svc.recordsDir); err != nil {
		b.Fatal(err)
	}
	for i := 0; i < days; i++ {
		date := now.AddDate(0, 0, -i).Format("2006-01-02")
		rec := DropRecordFile{
			Date: date,
			Summary: DropSummary{
				TotalSanity: 240, TotalBattles: 12,
				ItemsSummary: map[string]float64{"固源岩": 15, "固源岩组": 3, "龙门币": 2400},
			},
			Records: []DropRecordEntry{
				{
					Timestamp: date + "T08:00:00.000Z", Stage: "1-7", Times: 6, Sanity: 36, Source: "fight", Mode: "normal",
					Items: []DropRecordItem{{"name": "固源岩", "count": float64(8)}, {"name": "固源岩组", "count": float64(1)}},
				},
				{
					Timestamp: date + "T20:00:00.000Z", Stage: "R8-11", Times: 6, Sanity: 126, Source: "fight", Mode: "normal",
					Items: []DropRecordItem{{"name": "炽合金", "count": float64(4)}, {"name": "龙门币", "count": float64(2400)}},
				},
			},
		}
		if err := jsonstore.Write(svc.recordPath(date), rec, true); err != nil {
			b.Fatal(err)
		}
	}
	return svc
}

func BenchmarkGetDropStatistics_30Days_Cold(b *testing.B) {
	svc := setupDropBenchFixtures(b, 30)
	b.ResetTimer()
	for b.Loop() {
		if _, err := svc.GetDropStatistics(30); err != nil {
			b.Fatal(err)
		}
	}
}

func BenchmarkGetDropStatistics_365Days_Cold(b *testing.B) {
	svc := setupDropBenchFixtures(b, 365)
	b.ResetTimer()
	for b.Loop() {
		if _, err := svc.GetDropStatistics(365); err != nil {
			b.Fatal(err)
		}
	}
}

func BenchmarkReadRecordFile(b *testing.B) {
	svc := setupDropBenchFixtures(b, 1)
	p := svc.recordPath(fmt.Sprintf("%04d-%02d-%02d", 2026, 12, 25))
	b.ResetTimer()
	for b.Loop() {
		if _, err := readRecordFile(p); err != nil {
			b.Fatal(err)
		}
	}
}
