package skland

import (
	"context"
	"encoding/json"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/mps233/la-pluma/go/internal/config"
)

func TestStatusReportsAutoRefresh(t *testing.T) {
	dir := t.TempDir()
	store := NewStore(config.Paths{DataDir: dir})
	if err := store.SaveCredentials(Credentials{
		Cred: "cred", Token: "token", UID: "uid", Account: "phone", Password: "secret",
	}); err != nil {
		t.Fatalf("save credentials: %v", err)
	}
	service := NewService(Options{Paths: config.Paths{DataDir: dir}, Logger: slog.Default()})
	status, err := service.Status()
	if err != nil {
		t.Fatalf("status: %v", err)
	}
	if !status.AutoRefresh {
		t.Fatal("password-backed credentials should report auto refresh")
	}
	if status.UID != "uid" {
		t.Fatalf("uid = %q", status.UID)
	}
}

func TestSignRequestMatchesMowerFormat(t *testing.T) {
	got := signRequest("test-token", "/api/v1/game/player/binding", "", 1700000000)
	if got != "69175353eb096a8a756e985b2bc15b6e" {
		t.Fatalf("signature = %s", got)
	}
	if other := signRequest("test-token", "/api/v1/game/cultivate/player", "uid=1", 1700000000); other == got {
		t.Fatal("query must participate in the signature")
	}
}

func TestServiceSyncAndCredentialStorage(t *testing.T) {
	dir := t.TempDir()
	now := time.Date(2026, 11, 17, 0, 0, 0, 0, time.UTC)
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("cred") != "cred-1" {
			t.Errorf("cred header = %q", r.Header.Get("cred"))
		}
		if r.Header.Get("sign") == "" || len(r.Header.Get("sign")) != 32 {
			t.Errorf("sign header = %q", r.Header.Get("sign"))
		}
		if r.Header.Get("platform") != "" || r.Header.Get("vName") != "" {
			t.Errorf("unexpected signing headers: %v", r.Header)
		}
		switch r.URL.Path {
		case "/api/v1/game/player/binding":
			writeEnvelope(t, w, map[string]any{
				"list": []any{map[string]any{
					"appCode":    "arknights",
					"defaultUid": "uid-1",
					"bindingList": []any{map[string]any{
						"uid":         "uid-1",
						"channelName": "官服",
						"nickname":    "Dr. Test",
						"isOfficial":  true,
					}},
				}},
			})
		case "/api/v1/game/cultivate/player":
			if r.URL.Query().Get("uid") != "uid-1" {
				t.Errorf("cultivate uid = %q", r.URL.Query().Get("uid"))
			}
			writeEnvelope(t, w, map[string]any{
				"characters": []any{
					map[string]any{
						"id": "char_1", "name": "测试干员", "evolvePhase": 2, "level": 60,
						"skills": []any{map[string]any{"id": "sk1", "level": 2}, map[string]any{"id": "sk2", "level": 0}},
					},
					map[string]any{
						"id": "char_2", "name": "教练", "evolvePhase": 2, "level": 60,
						"skills": []any{},
					},
				},
			})
		case "/api/v1/game/player/info":
			writeEnvelope(t, w, map[string]any{
				"status": map[string]any{
					"name": "Dr. Test",
					"ap": map[string]any{
						"current":              66,
						"max":                  135,
						"completeRecoveryTime": time.Now().Add(69 * 6 * time.Minute).Unix(),
					},
				},
				"building": map[string]any{"training": map[string]any{
					"trainee":    map[string]any{"charId": "char_1", "targetSkill": 0},
					"trainer":    map[string]any{"charId": "char_2"},
					"remainSecs": 3600,
					"slotState":  1,
				}},
			})
		default:
			http.NotFound(w, r)
		}
	}))
	defer server.Close()

	service := NewService(Options{
		Paths:   config.Paths{DataDir: dir},
		BaseURL: server.URL,
		Now:     func() time.Time { return now },
	})
	status, err := service.SaveCredentials(context.Background(), "cred-1", "token-1", "")
	if err != nil {
		t.Fatalf("save credentials: %v", err)
	}
	if !status.Configured || status.UID != "uid-1" || status.Channel != "官服" {
		t.Fatalf("unexpected status: %+v", status)
	}
	raw, err := os.ReadFile(filepath.Join(dir, "user-configs", "skland.json"))
	if err != nil {
		t.Fatalf("read stored credentials: %v", err)
	}
	if strings.Contains(string(raw), "token-1") || strings.Contains(string(raw), "cred-1") {
		t.Fatal("credential file must not contain plaintext values")
	}

	status, err = service.Sync(context.Background())
	if err != nil {
		t.Fatalf("sync: %v", err)
	}
	if status.CharacterCount != 2 || status.Training == nil {
		t.Fatalf("unexpected synced status: %+v", status)
	}
	snapshot, ok, err := service.Snapshot()
	if err != nil || !ok {
		t.Fatalf("snapshot: %v %v", ok, err)
	}
	if snapshot.Nickname != "Dr. Test" || snapshot.FetchedAt == "" {
		t.Fatalf("unexpected snapshot: %+v", snapshot)
	}
	if snapshot.Training.TraineeName != "测试干员" || snapshot.Training.TrainerName != "教练" {
		t.Fatalf("training names not resolved: %+v", snapshot.Training)
	}
	if snapshot.Training.RemainSecs != 3600 || snapshot.Training.SlotState != 1 {
		t.Fatalf("unexpected training state: %+v", snapshot.Training)
	}
	if len(snapshot.Characters) != 2 || len(snapshot.Characters[0].Skills) != 2 || snapshot.Characters[0].Skills[0].Level != 2 {
		t.Fatalf("unexpected characters: %+v", snapshot.Characters)
	}
	trainingState, ok, err := service.Training(context.Background())
	if err != nil || !ok {
		t.Fatalf("training probe: %v %v", ok, err)
	}
	if trainingState.TraineeID != "char_1" || trainingState.TraineeName != "测试干员" || trainingState.RemainSecs != 3600 {
		t.Fatalf("unexpected training probe: %+v", trainingState)
	}
	if snapshot.Sanity == nil || snapshot.Sanity.Current != 66 || snapshot.Sanity.Max != 135 {
		t.Fatalf("unexpected sanity snapshot: %+v", snapshot.Sanity)
	}
	if status.Sanity == nil || status.Sanity.Current != 66 || status.Sanity.Max != 135 {
		t.Fatalf("unexpected status sanity: %+v", status.Sanity)
	}

	if err := service.ClearCredentials(); err != nil {
		t.Fatalf("clear credentials: %v", err)
	}
	status, err = service.Status()
	if err != nil || status.Configured || status.CharacterCount != 0 {
		t.Fatalf("credentials not cleared: %+v %v", status, err)
	}
}

func writeEnvelope(t *testing.T, w http.ResponseWriter, data any) {
	t.Helper()
	w.Header().Set("Content-Type", "application/json")
	if err := json.NewEncoder(w).Encode(map[string]any{"code": 0, "message": "ok", "data": data}); err != nil {
		t.Errorf("encode envelope: %v", err)
	}
}

func TestRichSnapshotParsingAndBindingSwitch(t *testing.T) {
	dir := t.TempDir()
	now := time.Date(2026, 12, 11, 4, 0, 0, 0, time.UTC)
	var syncedSnapshots []Snapshot

	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/api/v1/game/player/binding":
			writeEnvelope(t, w, map[string]any{
				"list": []any{map[string]any{
					"appCode":    "arknights",
					"defaultUid": "uid-b",
					"bindingList": []any{
						map[string]any{"uid": "uid-a", "channelName": "官服", "nickName": "博士甲", "isOfficial": true},
						map[string]any{"uid": "uid-b", "channelName": "B服", "nickName": "博士乙", "isOfficial": false, "isDefault": true},
					},
				}},
			})
		case "/api/v1/game/cultivate/player":
			writeEnvelope(t, w, map[string]any{
				"characters": []any{
					map[string]any{
						"id": "char_002_amiya", "evolvePhase": 2, "level": 80,
						"subSkills": []any{map[string]any{"id": "skchr_amiya_2", "specializeLevel": 3}},
						"equips":    []any{map[string]any{"id": "uniequip_002_amiya", "level": 2}},
					},
				},
				"items": []any{
					map[string]any{"id": "30013", "count": "42"},
					map[string]any{"id": "4001", "count": 123456},
				},
			})
		case "/api/v1/game/player/info":
			uid := r.URL.Query().Get("uid")
			name := "博士乙"
			if uid == "uid-a" {
				name = "博士甲"
			}
			writeEnvelope(t, w, map[string]any{
				"status": map[string]any{
					"uid": uid, "name": name, "level": 120, "resume": "罗德岛待命中",
					"mainStageProgress": "main_14-21",
					"secretary":         map[string]any{"charId": "char_002_amiya", "skinId": "char_002_amiya#2"},
					"avatar":            map[string]any{"type": "ASSISTANT", "id": "char_002_amiya"},
					"ap":                map[string]any{"current": 100, "max": 135, "completeRecoveryTime": time.Now().Add(35 * 6 * time.Minute).Unix()},
				},
				"chars": []any{
					map[string]any{
						"charId": "char_002_amiya", "level": 80, "evolvePhase": 2,
						"potentialRank": 5, "favorPercent": 200, "mainSkillLvl": 7,
						"defaultEquipId": "uniequip_002_amiya",
						"skills":         []any{map[string]any{"id": "skchr_amiya_2", "specializeLevel": 3}},
						"equip":          []any{map[string]any{"id": "uniequip_002_amiya", "level": 3, "locked": false}},
					},
					map[string]any{
						"charId": "char_172_svrash", "level": 90, "evolvePhase": 2,
						"potentialRank": 2, "favorPercent": 200,
						"skills": []any{map[string]any{"id": "skchr_svrash_3", "specializeLevel": 3}},
					},
				},
				"charInfoMap": map[string]any{
					"char_002_amiya":  map[string]any{"id": "char_002_amiya", "name": "阿米娅", "rarity": 4, "profession": "CASTER"},
					"char_172_svrash": map[string]any{"id": "char_172_svrash", "name": "银灰", "rarity": 5, "profession": "WARRIOR"},
				},
				"equipmentInfoMap": map[string]any{
					"uniequip_002_amiya": map[string]any{"id": "uniequip_002_amiya", "name": "黑冕", "typeIcon": "cas-x"},
				},
				"skins": []any{map[string]any{"id": "skin_1"}, map[string]any{"id": "skin_2"}},
				"building": map[string]any{
					"tiredChars": []any{map[string]any{"charId": "char_1"}},
					"labor":      map[string]any{"value": 180, "maxValue": 200},
					"meeting":    map[string]any{"clue": map[string]any{"board": []any{"1", "2", "3"}, "sharing": true}},
					"hire":       map[string]any{"refreshCount": 2},
				},
				"recruit":  []any{map[string]any{"state": 3}, map[string]any{"state": 2, "finishTs": time.Now().Add(time.Hour).Unix()}},
				"campaign": map[string]any{"reward": map[string]any{"current": 1800, "total": 1800}},
				"routine":  map[string]any{"daily": map[string]any{"current": 100, "total": 100}, "weekly": map[string]any{"current": 400, "total": 500}},
			})
		default:
			http.NotFound(w, r)
		}
	}))
	defer server.Close()

	svc := NewService(Options{
		Paths:   config.Paths{DataDir: dir},
		BaseURL: server.URL,
		Now:     func() time.Time { return now },
		OnSync:  func(s Snapshot) { syncedSnapshots = append(syncedSnapshots, s) },
	})

	st, err := svc.SaveCredentials(context.Background(), "cred-1", "token-1", "")
	if err != nil {
		t.Fatalf("save credentials: %v", err)
	}
	if st.UID != "uid-b" || st.Nickname != "博士乙" || len(st.Bindings) != 2 {
		t.Fatalf("expected default binding uid-b with 2 bindings, got %+v", st)
	}

	st, err = svc.Sync(context.Background())
	if err != nil {
		t.Fatalf("sync: %v", err)
	}
	if st.CharacterCount != 2 || st.ItemCount != 2 {
		t.Fatalf("counts = %d / %d", st.CharacterCount, st.ItemCount)
	}
	if st.Profile == nil || st.Profile.Level != 120 || st.Profile.SecretaryCharID != "char_002_amiya" || st.Profile.SkinCount != 2 {
		t.Fatalf("unexpected profile: %+v", st.Profile)
	}
	if st.Campaign == nil || st.Campaign.Current != 1800 || st.Routine == nil || st.Routine.DailyCurrent != 100 {
		t.Fatalf("unexpected campaign/routine: %+v / %+v", st.Campaign, st.Routine)
	}
	if st.Building == nil || st.Building.LaborCurrent != 180 || st.Building.TiredCount != 1 || st.Building.RecruitReady != 1 {
		t.Fatalf("unexpected building: %+v", st.Building)
	}
	if len(syncedSnapshots) != 1 {
		t.Fatalf("expected OnSync called once, got %d", len(syncedSnapshots))
	}
	snap := syncedSnapshots[0]
	if snap.Characters[0].Name != "阿米娅" || snap.Characters[0].Rarity != 5 || snap.Characters[0].PotentialRank != 5 || snap.Characters[0].FavorPercent != 200 {
		t.Fatalf("unexpected merged char[0]: %+v", snap.Characters[0])
	}
	if len(snap.Characters[0].Equips) != 1 || snap.Characters[0].Equips[0].Level != 3 || snap.Characters[0].Equips[0].Name != "黑冕" {
		t.Fatalf("unexpected equips: %+v", snap.Characters[0].Equips)
	}
	if snap.Items[0].ID != "30013" || snap.Items[0].Count != 42 || snap.Items[1].Count != 123456 {
		t.Fatalf("unexpected items: %+v", snap.Items)
	}

	st, err = svc.SwitchBinding(context.Background(), "uid-a")
	if err != nil {
		t.Fatalf("switch binding: %v", err)
	}
	if st.UID != "uid-a" || st.Nickname != "博士甲" || st.Channel != "官服" {
		t.Fatalf("unexpected switched status: %+v", st)
	}
	if len(syncedSnapshots) != 2 || syncedSnapshots[1].UID != "uid-a" {
		t.Fatalf("expected second OnSync for uid-a, got %d", len(syncedSnapshots))
	}
}

func TestMultiAccountBindSwitchRemove(t *testing.T) {
	dir := t.TempDir()
	now := time.Date(2026, 12, 15, 10, 30, 0, 0, time.UTC)
	var syncedUIDs []string

	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		cred := r.Header.Get("cred")
		write := func(data any) {
			w.Header().Set("Content-Type", "application/json")
			_ = json.NewEncoder(w).Encode(map[string]any{"code": 0, "message": "OK", "data": data})
		}
		switch r.URL.Path {
		case "/api/v1/game/player/binding":
			if cred == "cred-a" {
				write(map[string]any{"list": []any{map[string]any{
					"appCode": "arknights",
					"bindingList": []any{
						map[string]any{"uid": "uid-1", "channelName": "官服", "nickName": "博士一号", "isOfficial": true, "isDefault": true},
					},
				}}})
				return
			}
			write(map[string]any{"list": []any{map[string]any{
				"appCode": "arknights",
				"bindingList": []any{
					map[string]any{"uid": "uid-2", "channelName": "B服", "nickName": "博士二号", "isOfficial": false, "isDefault": true},
				},
			}}})
		case "/api/v1/game/cultivate/player":
			write(map[string]any{"characters": []any{}, "items": []any{}})
		case "/api/v1/game/player/info":
			uid := r.URL.Query().Get("uid")
			name := "博士一号"
			ap := 110
			if uid == "uid-2" {
				name = "博士二号"
				ap = 65
			}
			write(map[string]any{
				"status": map[string]any{
					"uid": uid, "name": name, "level": 120,
					"ap": map[string]any{"current": ap, "max": 135},
				},
				"chars":       []any{},
				"charInfoMap": map[string]any{},
			})
		default:
			http.NotFound(w, r)
		}
	}))
	defer server.Close()

	svc := NewService(Options{
		Paths:   config.Paths{DataDir: dir},
		BaseURL: server.URL,
		Now:     func() time.Time { return now },
		OnSync:  func(s Snapshot) { syncedUIDs = append(syncedUIDs, s.UID) },
	})

	st1, err := svc.SaveCredentials(context.Background(), "cred-a", "tok-a", "")
	if err != nil {
		t.Fatalf("bind account 1: %v", err)
	}
	if _, err := svc.Sync(context.Background()); err != nil {
		t.Fatalf("sync account 1: %v", err)
	}
	acc1ID := st1.ActiveAccountID

	st2, err := svc.SaveCredentials(context.Background(), "cred-b", "tok-b", "")
	if err != nil {
		t.Fatalf("bind account 2: %v", err)
	}
	st2, err = svc.Sync(context.Background())
	if err != nil {
		t.Fatalf("sync account 2: %v", err)
	}
	acc2ID := st2.ActiveAccountID
	if acc1ID == acc2ID || len(st2.Accounts) != 2 || st2.UID != "uid-2" {
		t.Fatalf("expected 2 distinct accounts with uid-2 active, got %+v", st2)
	}

	// Switch back to account 1 — uses cached snapshot and replays OnSync immediately.
	switched, err := svc.SwitchAccount(context.Background(), acc1ID)
	if err != nil {
		t.Fatalf("switch to account 1: %v", err)
	}
	if switched.ActiveAccountID != acc1ID || switched.UID != "uid-1" || switched.Sanity == nil || switched.Sanity.Current != 110 {
		t.Fatalf("unexpected switched status: %+v", switched)
	}
	if len(syncedUIDs) == 0 || syncedUIDs[len(syncedUIDs)-1] != "uid-1" {
		t.Fatalf("expected OnSync triggered with uid-1, got %v", syncedUIDs)
	}

	// Remove active account 1 — automatically activates account 2.
	afterRemove, err := svc.RemoveAccount(acc1ID)
	if err != nil {
		t.Fatalf("remove account 1: %v", err)
	}
	if len(afterRemove.Accounts) != 1 || afterRemove.ActiveAccountID != acc2ID || afterRemove.UID != "uid-2" {
		t.Fatalf("expected account 2 active after removing account 1, got %+v", afterRemove)
	}
}

func TestPerUserSklandVaultIsolation(t *testing.T) {
	dir := t.TempDir()
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		cred := r.Header.Get("cred")
		write := func(data any) {
			w.Header().Set("Content-Type", "application/json")
			_ = json.NewEncoder(w).Encode(map[string]any{"code": 0, "message": "OK", "data": data})
		}
		if r.URL.Path == "/api/v1/game/player/binding" {
			uid, name := "uid-admin", "管理员博士"
			if cred == "cred-member" {
				uid, name = "uid-member", "成员博士"
			}
			write(map[string]any{"list": []any{map[string]any{
				"appCode": "arknights",
				"bindingList": []any{
					map[string]any{"uid": uid, "channelName": "官服", "nickName": name, "isOfficial": true, "isDefault": true},
				},
			}}})
			return
		}
		http.NotFound(w, r)
	}))
	defer server.Close()

	svc := NewService(Options{
		Paths:         config.Paths{DataDir: dir},
		BaseURL:       server.URL,
		DefaultUserID: func() string { return "usr_admin" },
	})

	if _, err := svc.SaveAccountCredentialsForUser(context.Background(), "usr_admin", "cred-admin", "tok-1", "", ""); err != nil {
		t.Fatalf("admin bind: %v", err)
	}
	memberBefore, err := svc.StatusForUser("usr_member")
	if err != nil || memberBefore.Configured {
		t.Fatalf("expected member vault isolated and empty, got %+v err=%v", memberBefore, err)
	}
	if _, err := svc.SaveAccountCredentialsForUser(context.Background(), "usr_member", "cred-member", "tok-2", "", ""); err != nil {
		t.Fatalf("member bind: %v", err)
	}
	adminStatus, _ := svc.StatusForUser("usr_admin")
	memberStatus, _ := svc.StatusForUser("usr_member")
	if adminStatus.UID != "uid-admin" || memberStatus.UID != "uid-member" {
		t.Fatalf("unexpected isolated statuses: admin=%+v member=%+v", adminStatus, memberStatus)
	}
}

func TestAutoSyncCoversAllUserScopesAndOnDemandRefreshesStaleFullSanity(t *testing.T) {
	dir := t.TempDir()
	now := time.Date(2026, 12, 18, 6, 0, 0, 0, time.UTC)
	syncDone := make(chan string, 8)
	memberAP := 34

	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		cred := r.Header.Get("cred")
		write := func(data any) {
			w.Header().Set("Content-Type", "application/json")
			_ = json.NewEncoder(w).Encode(map[string]any{"code": 0, "message": "OK", "data": data})
		}
		switch r.URL.Path {
		case "/api/v1/game/player/binding":
			uid, name := "uid-admin", "管理员博士"
			if cred == "cred-member" {
				uid, name = "uid-member", "成员博士"
			}
			write(map[string]any{"list": []any{map[string]any{
				"appCode": "arknights",
				"bindingList": []any{
					map[string]any{"uid": uid, "channelName": "官服", "nickName": name, "isOfficial": true, "isDefault": true},
				},
			}}})
		case "/api/v1/game/cultivate/player":
			write(map[string]any{"characters": []any{}, "items": []any{}})
		case "/api/v1/game/player/info":
			uid := r.URL.Query().Get("uid")
			ap := 120
			if uid == "uid-member" {
				ap = memberAP
			}
			syncDone <- uid
			write(map[string]any{
				"status": map[string]any{
					"uid": uid, "name": uid, "level": 120,
					"ap": map[string]any{
						"current":              ap,
						"max":                  210,
						"completeRecoveryTime": time.Now().Add(time.Duration(210-ap) * 6 * time.Minute).Unix(),
					},
				},
				"chars":       []any{},
				"charInfoMap": map[string]any{},
			})
		default:
			http.NotFound(w, r)
		}
	}))
	defer server.Close()

	clock := now
	svc := NewService(Options{
		Paths:         config.Paths{DataDir: dir},
		BaseURL:       server.URL,
		DefaultUserID: func() string { return "usr_admin" },
		Now:           func() time.Time { return clock },
	})

	if _, err := svc.SaveAccountCredentialsForUser(context.Background(), "usr_admin", "cred-admin", "tok-1", "", ""); err != nil {
		t.Fatalf("admin bind: %v", err)
	}
	if _, err := svc.SaveAccountCredentialsForUser(context.Background(), "usr_member", "cred-member", "tok-2", "", ""); err != nil {
		t.Fatalf("member bind: %v", err)
	}

	// syncIfStale must sync BOTH the default admin scope AND secondary member scopes.
	svc.syncIfStale(context.Background())

	adminSt, err := svc.StatusForUser("usr_admin")
	if err != nil || adminSt.Sanity == nil || adminSt.Sanity.Current != 120 {
		t.Fatalf("expected admin auto-synced to 120, got %+v err=%v", adminSt, err)
	}
	memberSt, err := svc.StatusForUser("usr_member")
	if err != nil || memberSt.Sanity == nil || memberSt.Sanity.Current != 34 {
		t.Fatalf("expected member auto-synced to 34, got %+v err=%v", memberSt, err)
	}
	for len(syncDone) > 0 {
		<-syncDone
	}

	// Simulate cached snapshot whose completeRecoveryTime already passed (>1m old, <2m stale threshold).
	staleSnap, ok, err := svc.SnapshotForUser("usr_member")
	if err != nil || !ok {
		t.Fatalf("load member snapshot: %v %v", ok, err)
	}
	staleSnap.FetchedAt = clock.Add(-75 * time.Second).Format(time.RFC3339Nano)
	staleSnap.Sanity = &Sanity{
		Current:              210,
		Max:                  210,
		ReportAt:             staleSnap.FetchedAt,
		CompleteRecoveryTime: clock.Add(-10 * time.Second).Unix(),
	}
	memberStore := svc.storeFor("usr_member")
	vault, _ := memberStore.LoadVault()
	active, _ := vault.Active()
	if err := memberStore.SaveAccountSnapshot(active.ID, staleSnap); err != nil {
		t.Fatalf("seed stale snapshot: %v", err)
	}

	if !svc.TriggerRefreshIfStaleForUser("usr_member") {
		t.Fatal("expected stale full sanity snapshot to trigger background refresh")
	}
	// Immediate second call must respect cooldown.
	if svc.TriggerRefreshIfStaleForUser("usr_member") {
		t.Fatal("expected cooldown to throttle immediate duplicate refresh")
	}
	select {
	case uid := <-syncDone:
		if uid != "uid-member" {
			t.Fatalf("unexpected refreshed uid %q", uid)
		}
	case <-time.After(3 * time.Second):
		t.Fatal("timed out waiting for background refresh")
	}
	svc.bgWG.Wait()
	refreshedSt, err := svc.StatusForUser("usr_member")
	if err != nil || refreshedSt.Sanity == nil || refreshedSt.Sanity.Current != memberAP {
		t.Fatalf("expected refreshed member sanity %d, got %+v err=%v", memberAP, refreshedSt, err)
	}
}

func TestTrainingExtractsStationedOperatorsAcrossRooms(t *testing.T) {
	dir := t.TempDir()
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/api/v1/game/player/binding":
			writeEnvelope(t, w, map[string]any{
				"list": []any{map[string]any{
					"appCode":    "arknights",
					"defaultUid": "uid-base",
					"bindingList": []any{
						map[string]any{"uid": "uid-base", "channelName": "官服", "nickName": "基建测试", "isOfficial": true, "isDefault": true},
					},
				}},
			})
		case "/api/v1/game/player/info":
			writeEnvelope(t, w, map[string]any{
				"status": map[string]any{"uid": "uid-base", "name": "基建测试"},
				"building": map[string]any{
					"control": map[string]any{
						"slotId": "slot_13",
						"chars":  []any{map[string]any{"charId": "char_ctrl"}},
					},
					"manufactures": []any{map[string]any{
						"slotId": "slot_14",
						"chars":  []any{map[string]any{"charId": "char_mfg"}},
					}},
					"tradings": []any{map[string]any{
						"slotId": "slot_15",
						"chars":  []any{map[string]any{"charId": "char_trd"}},
					}},
					"powers": []any{map[string]any{
						"slotId": "slot_16",
						"chars":  []any{map[string]any{"charId": "char_pwr"}},
					}},
					"dormitories": []any{map[string]any{
						"slotId": "slot_20",
						"chars":  []any{map[string]any{"charId": "char_dorm"}},
					}},
					"meeting": map[string]any{
						"slotId": "slot_36",
						"chars":  []any{map[string]any{"charId": "char_meet"}},
					},
					"hire": map[string]any{
						"slotId": "slot_34",
						"chars":  []any{map[string]any{"charId": "char_hire"}},
					},
					"training": map[string]any{
						"trainee":    map[string]any{"charId": "char_trainee", "targetSkill": 2},
						"trainer":    map[string]any{"charId": "char_trainer"},
						"remainSecs": 1200,
						"slotState":  1,
					},
				},
			})
		default:
			t.Fatalf("unexpected path: %s", r.URL.Path)
		}
	}))
	defer server.Close()

	svc := NewService(Options{
		Paths:   config.Paths{DataDir: dir},
		BaseURL: server.URL,
	})
	if _, err := svc.SaveCredentials(context.Background(), "cred-b", "tok-b", ""); err != nil {
		t.Fatalf("save credentials: %v", err)
	}
	st, ok, err := svc.Training(context.Background())
	if err != nil || !ok {
		t.Fatalf("training: ok=%v err=%v", ok, err)
	}
	if !st.StationedKnown {
		t.Fatal("expected StationedKnown=true")
	}
	want := map[string]string{
		"char_ctrl":    "控制中枢",
		"char_mfg":     "制造站",
		"char_trd":     "贸易站",
		"char_pwr":     "发电站",
		"char_dorm":    "宿舍",
		"char_meet":    "会客室",
		"char_hire":    "办公室",
		"char_trainer": "训练室协助",
	}
	for id, label := range want {
		if got := st.StationedOperators[id]; got != label {
			t.Fatalf("stationed[%s] = %q, want %q", id, got, label)
		}
	}
	if _, exists := st.StationedOperators["char_trainee"]; exists {
		t.Fatalf("training room trainee must NOT be marked as base-stationed: %+v", st.StationedOperators)
	}
}
