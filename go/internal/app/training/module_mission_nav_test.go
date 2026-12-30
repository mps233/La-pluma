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
