package maintenance

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"
	"time"

	"github.com/mps233/la-pluma/go/internal/config"
)

func TestParseMaintenanceTextMajorAndHotWindows(t *testing.T) {
	nowCN := time.Date(2026, 12, 30, 12, 0, 0, 0, shanghaiLoc)

	win, ok := ParseMaintenanceText(
		"9001",
		"12月31日停机维护公告",
		"服务器停机维护",
		"本次维护时间为12月31日10:00 ~ 16:00，需要进行客户端版本强制更新。",
		defaultNewsHost,
		nowCN,
	)
	if !ok {
		t.Fatal("expected maintenance window")
	}
	if win.UpdateType != "major" {
		t.Fatalf("updateType = %q, want major", win.UpdateType)
	}
	if win.StartTime.Hour() != 10 || win.EndTime.Hour() != 16 || win.StartTime.Day() != 31 {
		t.Fatalf("unexpected time window: %+v", win)
	}

	hot, ok := ParseMaintenanceText(
		"9002",
		"01月01日闪断更新公告",
		"",
		"维护时间：1月1日 23:50-00:10，本次更新无需更新客户端。",
		defaultNewsHost,
		nowCN,
	)
	if !ok {
		t.Fatal("expected year-rollover hot window")
	}
	if hot.UpdateType != "hot" {
		t.Fatalf("updateType = %q, want hot", hot.UpdateType)
	}
	if hot.StartTime.Year() != 2027 || hot.EndTime.Day() != 2 || hot.EndTime.Minute() != 10 {
		t.Fatalf("unexpected rollover/overnight window: %+v", hot)
	}
}

func TestServiceFetchesCachesAndRespectsSettings(t *testing.T) {
	var hits atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/api/news":
			hits.Add(1)
			_ = json.NewEncoder(w).Encode(map[string]any{
				"code": 0,
				"data": map[string]any{
					"end": true,
					"list": []map[string]any{
						{"cid": "555", "title": "12月31日停机维护公告", "brief": "预计停机维护"},
					},
				},
			})
		case "/news/555":
			_, _ = w.Write([]byte(`<html><body><p>维护时间：2026年12月31日10:00~16:00，本次无需更新客户端。</p></body></html>`))
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()

	now := time.Date(2026, 12, 31, 11, 30, 0, 0, shanghaiLoc)
	svc := New(Options{
		Paths:    config.Paths{DataDir: t.TempDir()},
		HTTP:     srv.Client(),
		NewsHost: srv.URL,
		Now:      func() time.Time { return now },
	})

	st := svc.Status(context.Background(), "Official", false)
	if !st.Supported || !st.Active || !st.DeferEnabled || st.Current == nil || st.Current.ID != "555" {
		t.Fatalf("status = %+v", st)
	}
	if hits.Load() != 1 {
		t.Fatalf("hits = %d, want 1", hits.Load())
	}

	// Second call hits cache.
	win, active := svc.ActiveWindow(context.Background(), "Bilibili")
	if !active || win == nil || hits.Load() != 1 {
		t.Fatalf("expected cached active window; active=%v hits=%d", active, hits.Load())
	}

	// Non-CN server is never blocked by CN announcement.
	if _, activeEN := svc.ActiveWindow(context.Background(), "YoStarEN"); activeEN {
		t.Fatal("YoStarEN must not be deferred by CN maintenance notice")
	}

	// Disabling deferral persists and turns ActiveWindow off.
	if _, err := svc.UpdateSettings(Settings{DeferEnabled: false}); err != nil {
		t.Fatal(err)
	}
	if _, activeAfterDisable := svc.ActiveWindow(context.Background(), "Official"); activeAfterDisable {
		t.Fatal("ActiveWindow should be false when DeferEnabled is false")
	}
}

func FuzzParseMaintenanceText(f *testing.F) {
	f.Add("100", "停机维护公告", "12月31日10:00~16:00", "客户端版本更新")
	f.Add("101", "闪断更新", "", "2026年2月30日24:00-24:30")
	f.Add("", "", "", "")
	f.Fuzz(func(t *testing.T, cid, title, brief, detail string) {
		now := time.Date(2026, 12, 31, 10, 0, 0, 0, shanghaiLoc)
		_, _ = ParseMaintenanceText(cid, title, brief, detail, defaultNewsHost, now)
	})
}
