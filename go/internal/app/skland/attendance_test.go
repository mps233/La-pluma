package skland

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/mps233/la-pluma/go/internal/config"
)

type stubSignInNotifier struct {
	count int
	title string
	body  string
	level string
}

func (n *stubSignInNotifier) Notify(_ context.Context, title, content, level string) error {
	n.count++
	n.title, n.body, n.level = title, content, level
	return nil
}

func TestSignInArknightsAndEndfieldSuccessAndAlreadySigned(t *testing.T) {
	var akCalls, efCalls atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/api/v1/game/player/binding":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"code": 0,
				"data": map[string]any{
					"list": []map[string]any{
						{
							"appCode":    "arknights",
							"defaultUid": "10001",
							"bindingList": []map[string]any{
								{"uid": "10001", "gameId": 1, "channelName": "官服", "nickName": "博士A", "isOfficial": true, "isDefault": true},
							},
						},
						{
							"appCode": "endfield",
							"bindingList": []map[string]any{
								{
									"gameId":      3,
									"channelName": "官服",
									"roles": []map[string]any{
										{"roleId": "ef-99", "serverId": "1", "nickname": "管理员A"},
									},
								},
							},
						},
					},
				},
			})
		case arknightsAttendancePath:
			n := akCalls.Add(1)
			raw, _ := io.ReadAll(r.Body)
			ts := r.Header.Get("timestamp")
			var tsInt int64
			_ = json.Unmarshal([]byte(ts), &tsInt)
			if got, want := r.Header.Get("sign"), signRequest("tok-1", arknightsAttendancePath, string(raw), tsInt); got != want {
				t.Errorf("arknights sign mismatch: got %q want %q", got, want)
			}
			if n == 1 {
				_ = json.NewEncoder(w).Encode(map[string]any{
					"code": 0,
					"data": map[string]any{
						"awards": []map[string]any{
							{"count": 200, "resource": map[string]any{"name": "合成玉"}},
						},
					},
				})
			} else {
				_ = json.NewEncoder(w).Encode(map[string]any{"code": 10001, "message": "请勿重复签到！"})
			}
		case endfieldAttendancePath:
			n := efCalls.Add(1)
			if r.Header.Get("sk-game-role") != "3_ef-99_1" {
				t.Errorf("sk-game-role = %q, want 3_ef-99_1", r.Header.Get("sk-game-role"))
			}
			if n == 1 {
				_ = json.NewEncoder(w).Encode(map[string]any{
					"code": 0,
					"data": map[string]any{
						"awardIds": []map[string]any{{"id": "a1"}},
						"resourceInfoMap": map[string]any{
							"a1": map[string]any{"name": "折金票", "count": 3000},
						},
					},
				})
			} else {
				_ = json.NewEncoder(w).Encode(map[string]any{"code": 10001, "message": "今日已签到"})
			}
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()

	fixedNow := time.Date(2026, 12, 31, 9, 0, 0, 0, shanghaiLoc)
	notifier := &stubSignInNotifier{}
	svc := NewService(Options{
		Paths:    config.Paths{DataDir: t.TempDir()},
		BaseURL:  srv.URL,
		HTTP:     srv.Client(),
		Now:      func() time.Time { return fixedNow },
		Notifier: notifier,
	})
	if _, err := svc.SaveAccountCredentialsForUser(context.Background(), "", "cred-1", "tok-1", "", ""); err != nil {
		t.Fatal(err)
	}
	if _, err := svc.UpdateSignInConfigForUser("", SignInConfig{
		AutoSignIn:     true,
		Arknights:      true,
		Endfield:       true,
		NotifyOnSignIn: true,
	}); err != nil {
		t.Fatal(err)
	}

	summary, err := svc.SignInForUser(context.Background(), "")
	if err != nil {
		t.Fatal(err)
	}
	if !summary.SignedToday || summary.LastRecord == nil || len(summary.LastRecord.Results) != 2 {
		t.Fatalf("summary = %+v", summary)
	}
	if summary.LastRecord.Results[0].Status != SignInStatusSigned || !strings.Contains(summary.LastRecord.Results[0].Message, "合成玉×200") {
		t.Fatalf("arknights result = %+v", summary.LastRecord.Results[0])
	}
	if summary.LastRecord.Results[1].Status != SignInStatusSigned || !strings.Contains(summary.LastRecord.Results[1].Message, "折金票×3000") {
		t.Fatalf("endfield result = %+v", summary.LastRecord.Results[1])
	}
	if notifier.count != 1 || notifier.level != "success" {
		t.Fatalf("notifier = %+v", notifier)
	}

	// Second call on same day returns already_signed cleanly.
	summary2, err := svc.SignInForUser(context.Background(), "")
	if err != nil {
		t.Fatal(err)
	}
	if !summary2.SignedToday || summary2.LastRecord.Results[0].Status != SignInStatusAlreadySigned || summary2.LastRecord.Results[1].Status != SignInStatusAlreadySigned {
		t.Fatalf("second sign-in = %+v", summary2)
	}

	// Auto sign-in skips when already signed today, and runs automatically next CST day.
	svc.autoSignInUserIfDue(context.Background(), "")
	if akCalls.Load() != 2 {
		t.Fatalf("autoSignIn should skip when already signed today; akCalls=%d", akCalls.Load())
	}
	fixedNow = fixedNow.Add(24 * time.Hour)
	svc.autoSignInUserIfDue(context.Background(), "")
	if akCalls.Load() != 3 {
		t.Fatalf("autoSignIn should run on next CST day; akCalls=%d", akCalls.Load())
	}
}
