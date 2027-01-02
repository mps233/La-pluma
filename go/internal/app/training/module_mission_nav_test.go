package training

import (
	"path/filepath"
	"testing"

	"github.com/mps233/la-pluma/go/internal/util/jsonstore"
	"github.com/mps233/la-pluma/go/internal/util/jsval"
)

func TestParseModuleMissionStageNavMainlineAndSideStory(t *testing.T) {
	resDir := t.TempDir()
	mustWriteJSON(t, filepath.Join(resDir, "tasks", "Stages", "CW.json"), map[string]any{
		"CWChapterToCW": map[string]any{"text": []string{"未来将至"}},
	})

	cases := []struct {
		stage   string
		kind    string
		episode string
		title   string
		chapter string
	}{
		{"", "mainline", "Episode1", "", ""},
		{"4-7", "mainline", "Episode4", "", ""},
		{"S3-1", "mainline", "Episode3", "", ""},
		{"JT8-3", "mainline", "Episode8", "", ""},
		{"14-12", "mainline", "Episode14", "", ""},
		{"CB-3", "sidestory", "", "喧闹法则", ""},
		{"BI-7", "sidestory", "", "风雪过境", ""},
		{"CW-3", "sidestory", "", "孤星", "CWChapterToCW"},
	}
	for _, tc := range cases {
		got := ParseModuleMissionStageNav(tc.stage, resDir)
		if got.Kind != tc.kind || got.EpisodeTask != tc.episode || got.SideStoryTitle != tc.title || got.ChapterTask != tc.chapter {
			t.Fatalf("ParseModuleMissionStageNav(%q) = %+v, want kind=%q ep=%q title=%q ch=%q", tc.stage, got, tc.kind, tc.episode, tc.title, tc.chapter)
		}
	}
}

func TestPrepareModuleMissionNavigationWritesUserTasksAndBuildsCopilotList(t *testing.T) {
	resDir := t.TempDir()
	userResDir := t.TempDir()

	navTasks, nav, err := PrepareModuleMissionNavigationTasks("CB-3", resDir, userResDir, "Official")
	if err != nil {
		t.Fatal(err)
	}
	if nav.Kind != "sidestory" || nav.SideStoryTitle != "喧闹法则" {
		t.Fatalf("unexpected nav: %+v", nav)
	}
	if len(navTasks) != 5 {
		t.Fatalf("expected 5 nav tasks, got %d", len(navTasks))
	}

	rawUser, err := jsonstore.Read(filepath.Join(userResDir, "resource", "tasks", "tasks.json"), map[string]any{})
	if err != nil {
		t.Fatal(err)
	}
	rec := jsval.Record(rawUser)
	if rec["LaPlumaEnsureHome"] == nil || rec["LaPlumaModuleSideStoryNav"] == nil || rec["LaPlumaModuleSideStoryFind"] == nil {
		t.Fatalf("missing injected navigation tasks: %+v", rec)
	}

	cfg := BuildModuleMissionCopilotTaskConfig(navTasks, []string{"/tmp/p1.json", "/tmp/p2.json"}, "CB-3", "模组任务(德克萨斯)", "Official", "127.0.0.1:16384")
	tasks := jsval.Array(cfg["tasks"])
	if len(tasks) != 6 {
		t.Fatalf("expected 6 tasks total, got %d", len(tasks))
	}
	cop := jsval.Record(tasks[5])
	if cop["type"] != "Copilot" {
		t.Fatalf("last task = %+v", cop)
	}
	list := jsval.Array(jsval.Record(cop["params"])["copilot_list"])
	if len(list) != 2 || jsval.Record(list[0])["stage_name"] != "CB-3" || jsval.Record(list[0])["nav_name_override"] != "CB-3" {
		t.Fatalf("copilot_list = %+v", list)
	}
}

func TestParseAndPrepareSideStoryExtraZoneNavigation(t *testing.T) {
	dataDir := t.TempDir()
	resDir := filepath.Join(dataDir, "maa", "resource")
	userResDir := filepath.Join(dataDir, "maa", "user-resource")
	mustWriteJSON(t, filepath.Join(resDir, "tasks", "Stages", "GA.json"), map[string]any{
		"GAChapterToGA": map[string]any{"text": []string{"万国峰会"}},
	})
	mustWriteJSON(t, filepath.Join(dataDir, "stages.json"), map[string]any{
		"MB-EX-3": map[string]any{"code": "MB-EX-3", "zoneName": "狱中生活"},
		"MB-5":    map[string]any{"code": "MB-5", "zoneName": "越狱计划"},
		"GA-EX-5": map[string]any{"code": "GA-EX-5", "zoneName": "圣殿之路"},
		"GA-5":    map[string]any{"code": "GA-5", "zoneName": "万国峰会"},
		"GT-HX-3": map[string]any{"code": "GT-HX-3", "zoneName": "宝藏之路"},
	})

	// GA-EX-5 must NOT use GAChapterToGA (which enters the normal zone) and must resolve its EX zoneName.
	gaEX := ParseModuleMissionStageNavWithDataDir("GA-EX-5", resDir, dataDir)
	if !gaEX.IsExtraZone || gaEX.ZoneName != "圣殿之路" || gaEX.ChapterTask != "" {
		t.Fatalf("unexpected GA-EX-5 nav: %+v", gaEX)
	}

	// GA-5 (normal) keeps GAChapterToGA AND resolves ZoneName as fallback.
	gaNormal := ParseModuleMissionStageNavWithDataDir("GA-5", resDir, dataDir)
	if gaNormal.IsExtraZone || gaNormal.ZoneName != "万国峰会" || gaNormal.ChapterTask != "GAChapterToGA" {
		t.Fatalf("unexpected GA-5 nav: %+v", gaNormal)
	}

	// Inferred dataDir from <dataDir>/maa/resource also resolves MB-EX-3 and GT-HX-3.
	mbEX := ParseModuleMissionStageNav("MB-EX-3", resDir)
	if !mbEX.IsExtraZone || mbEX.SideStoryTitle != "孤岛风云" || mbEX.ZoneName != "狱中生活" {
		t.Fatalf("unexpected MB-EX-3 nav: %+v", mbEX)
	}
	gtHX := ParseModuleMissionStageNav("GT-HX-3", resDir)
	if !gtHX.IsExtraZone || gtHX.SideStoryTitle != "骑兵与猎人" || gtHX.ZoneName != "宝藏之路" {
		t.Fatalf("unexpected GT-HX-3 nav: %+v", gtHX)
	}

	// Prepare MB-EX-3 navigation writes LaPlumaModuleSideStoryZone directly into sub and includes modal-safe Home recovery.
	_, nav, err := PrepareModuleMissionNavigationTasksWithDataDir("MB-EX-3", resDir, userResDir, dataDir, "Official")
	if err != nil {
		t.Fatal(err)
	}
	if nav.ZoneName != "狱中生活" || !nav.IsExtraZone {
		t.Fatalf("unexpected prepared nav: %+v", nav)
	}
	rawUser, err := jsonstore.Read(filepath.Join(userResDir, "resource", "tasks", "tasks.json"), map[string]any{})
	if err != nil {
		t.Fatal(err)
	}
	rec := jsval.Record(rawUser)
	zoneTask := jsval.Record(rec["LaPlumaModuleSideStoryZone"])
	if zoneTask == nil {
		t.Fatalf("expected LaPlumaModuleSideStoryZone task, got %+v", rec)
	}
	texts := jsval.Array(zoneTask["text"])
	if len(texts) != 1 || texts[0] != "狱中生活" {
		t.Fatalf("unexpected zone OCR text: %+v", texts)
	}
	navTask := jsval.Record(rec["LaPlumaModuleSideStoryNav"])
	sub := jsval.Array(navTask["sub"])
	if len(sub) != 4 || sub[3] != "LaPlumaModuleSideStoryZone" {
		t.Fatalf("expected LaPlumaModuleSideStoryZone in EX sub, got %+v", sub)
	}
	if rec["LaPlumaDismissModal"] == nil {
		t.Fatalf("expected LaPlumaDismissModal task in user tasks")
	}

	// Normal stage without MAA ChapterTask (MB-5) uses optional LaPlumaModuleSideStoryChapterOpt -> LaPlumaModuleSideStoryZone.
	_, _, err = PrepareModuleMissionNavigationTasksWithDataDir("MB-5", resDir, userResDir, dataDir, "Official")
	if err != nil {
		t.Fatal(err)
	}
	rawUser, _ = jsonstore.Read(filepath.Join(userResDir, "resource", "tasks", "tasks.json"), map[string]any{})
	rec = jsval.Record(rawUser)
	opt := jsval.Record(rec["LaPlumaModuleSideStoryChapterOpt"])
	if opt == nil {
		t.Fatalf("expected LaPlumaModuleSideStoryChapterOpt for MB-5")
	}
	optNext := jsval.Array(opt["next"])
	if len(optNext) != 2 || optNext[0] != "LaPlumaModuleSideStoryZone" || optNext[1] != "Stop" {
		t.Fatalf("unexpected MB-5 chapter opt next: %+v", optNext)
	}

	// Extra zone without stages.json returns a clear error rather than silently entering the normal zone.
	if _, _, err := PrepareModuleMissionNavigationTasksWithDataDir("MB-EX-3", t.TempDir(), userResDir, t.TempDir(), "Official"); err == nil {
		t.Fatalf("expected error when EX stage zoneName cannot be resolved")
	}

	// Recovery home task config wraps LaPlumaEnsureHome cleanly.
	recoverCfg := BuildModuleMissionRecoverHomeTaskConfig("Official", "127.0.0.1:16384")
	recoverTasks := jsval.Array(recoverCfg["tasks"])
	if len(recoverTasks) != 1 || jsval.Record(recoverTasks[0])["type"] != "Custom" {
		t.Fatalf("unexpected recover task config: %+v", recoverCfg)
	}
}

func TestSplitModuleMissionNavigationAndBidirectionalSwipe(t *testing.T) {
	resDir := t.TempDir()
	userResDir := t.TempDir()

	navTasks, nav, err := PrepareModuleMissionNavigationTasks("WR-4", resDir, userResDir, "Official")
	if err != nil {
		t.Fatal(err)
	}
	if nav.SideStoryTitle != "画中人" {
		t.Fatalf("unexpected nav: %+v", nav)
	}

	rawUser, err := jsonstore.Read(filepath.Join(userResDir, "resource", "tasks", "tasks.json"), map[string]any{})
	if err != nil {
		t.Fatal(err)
	}
	rec := jsval.Record(rawUser)
	swipeUp := jsval.Record(rec["LaPlumaModuleSideStorySwipe"])
	swipeDown := jsval.Record(rec["LaPlumaModuleSideStorySwipeDown"])
	if swipeUp == nil || swipeDown == nil {
		t.Fatalf("expected bidirectional side story swipe tasks, got %+v", rec)
	}
	exceeded := jsval.Array(swipeUp["exceededNext"])
	if len(exceeded) != 1 || exceeded[0] != "LaPlumaModuleSideStorySwipeDown" {
		t.Fatalf("expected swipe up exceededNext to fall back to swipe down, got %+v", exceeded)
	}

	navCfg := BuildModuleMissionNavigationTaskConfig(navTasks, nav.StageCode, "模组解锁任务 (余·X模组)", "Official", "127.0.0.1:16384")
	navOnly := jsval.Array(navCfg["tasks"])
	if len(navOnly) != 5 {
		t.Fatalf("expected 5 navigation-only tasks, got %d", len(navOnly))
	}
	for _, raw := range navOnly {
		if jsval.Record(raw)["type"] == "Copilot" {
			t.Fatalf("navigation-only config must not include Copilot task: %+v", navOnly)
		}
	}

	copilotCfg := BuildModuleMissionCopilotOnlyTaskConfig([]string{"/tmp/p1.json"}, nav.StageCode, "模组解锁任务 (余·X模组)", "Official", "127.0.0.1:16384")
	copilotOnly := jsval.Array(copilotCfg["tasks"])
	if len(copilotOnly) != 1 || jsval.Record(copilotOnly[0])["type"] != "Copilot" {
		t.Fatalf("expected single Copilot task, got %+v", copilotOnly)
	}
}
