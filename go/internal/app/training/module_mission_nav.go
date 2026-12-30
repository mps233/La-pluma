package training

import (
	"fmt"
	"maps"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"

	"github.com/mps233/la-pluma/go/internal/util/jsonstore"
	"github.com/mps233/la-pluma/go/internal/util/jsval"
)

var (
	// Matches mainline stages like 1-7, 4-7, S3-1, H5-1, JT8-3, M8-6, R8-8, 14-12.
	mainlineStageNavPattern = regexp.MustCompile(`^(?:S|H|JT|M|R)?(\d+)-\d+$`)
	sideStoryPrefixPattern  = regexp.MustCompile(`^([A-Z]{2,4})-`)
)

// permanentSideStoryTitles maps Arknights permanent SideStory / Intermezzi stage prefixes
// to their official CN event titles displayed in Terminal -> 乐章收录.
var permanentSideStoryTitles = map[string]string{
	"AS": "太阳甩在身后",
	"AT": "众生行记",
	"BB": "巴别塔",
	"BI": "风雪过境",
	"BP": "揭幕者们",
	"CB": "喧闹法则",
	"CW": "孤星",
	"DH": "多索雷斯假日",
	"DM": "生于黑夜",
	"DV": "绿野幻梦",
	"EA": "出苍白海",
	"EP": "挽歌燃烧殆尽",
	"FC": "照我以火",
	"GA": "吾导先路",
	"GO": "追迹日落以西",
	"GT": "骑兵与猎人",
	"HS": "怀黍离",
	"IC": "理想城",
	"IS": "叙拉古人",
	"IW": "将进酒",
	"LE": "尘影余音",
	"MB": "孤岛风云",
	"MN": "玛莉娅",
	"MT": "墟",
	"NL": "长夜临光",
	"OF": "火蓝之心",
	"OR": "相见欢",
	"RI": "密林悍将归来",
	"RS": "银心湖列车",
	"SL": "火山旅梦",
	"SN": "愚人号",
	"SV": "覆潮之下",
	"TW": "沃伦姆德的薄暮",
	"WB": "登临意",
	"WD": "遗尘漫步",
	"WR": "画中人",
	"ZT": "崔林特尔梅之金",
}

// ModuleMissionStageNav describes how MaaCore should navigate from the game Home screen
// into the chapter/event map containing a module unlock mission's target stage.
type ModuleMissionStageNav struct {
	StageCode       string
	Kind            string // "mainline" | "sidestory" | "unknown"
	EpisodeTask     string // e.g. "Episode4"
	SideStoryPrefix string // e.g. "CB"
	SideStoryTitle  string // e.g. "喧闹法则"
	ChapterTask     string // optional built-in hub-to-map task e.g. "GAChapterToGA"
}

// ParseModuleMissionStageNav resolves the navigation target for a stage code.
func ParseModuleMissionStageNav(stageCode, maaResourceDir string) ModuleMissionStageNav {
	code := strings.ToUpper(strings.TrimSpace(stageCode))
	if code == "" {
		return ModuleMissionStageNav{StageCode: "1-7", Kind: "mainline", EpisodeTask: "Episode1"}
	}
	if m := mainlineStageNavPattern.FindStringSubmatch(code); m != nil {
		if ep, err := strconv.Atoi(m[1]); err == nil && ep >= 0 && ep <= 20 {
			return ModuleMissionStageNav{
				StageCode:   code,
				Kind:        "mainline",
				EpisodeTask: fmt.Sprintf("Episode%d", ep),
			}
		}
	}
	if m := sideStoryPrefixPattern.FindStringSubmatch(code); m != nil {
		pref := m[1]
		title := permanentSideStoryTitles[pref]
		chapterTask := findSideStoryChapterTask(pref, maaResourceDir)
		if title != "" {
			return ModuleMissionStageNav{
				StageCode:       code,
				Kind:            "sidestory",
				SideStoryPrefix: pref,
				SideStoryTitle:  title,
				ChapterTask:     chapterTask,
			}
		}
	}
	return ModuleMissionStageNav{StageCode: code, Kind: "unknown"}
}

func findSideStoryChapterTask(prefix, maaResourceDir string) string {
	if strings.TrimSpace(maaResourceDir) == "" || prefix == "" {
		return ""
	}
	path := filepath.Join(maaResourceDir, "tasks", "Stages", prefix+".json")
	if !jsonstore.Exists(path) {
		return ""
	}
	val, err := jsonstore.Read(path, map[string]any{})
	if err != nil {
		return ""
	}
	rec := jsval.Record(val)
	for _, cand := range []string{
		prefix + "ChapterTo" + prefix,
		"EnterChapter" + prefix,
	} {
		if rec[cand] != nil {
			return cand
		}
	}
	return ""
}

// PrepareModuleMissionNavigationTasks ensures user-resource custom navigation tasks are written
// and returns the ordered pre-navigation tasks to prepend before a Copilot (copilot_list) task.
func PrepareModuleMissionNavigationTasks(stageCode, maaResourceDir, userResDir, clientType string) ([]map[string]any, ModuleMissionStageNav, error) {
	nav := ParseModuleMissionStageNav(stageCode, maaResourceDir)
	if nav.Kind == "unknown" {
		return nil, nav, fmt.Errorf("暂不支持自动导航至关卡 %s", nav.StageCode)
	}
	if strings.TrimSpace(clientType) == "" {
		clientType = "Official"
	}

	userTasks := map[string]any{
		"LaPlumaEnsureHome": map[string]any{
			"algorithm": "JustReturn",
			"next":      []string{"SwitchTheme@ToggleSettingsMenu", "ReturnButtons", "Stop"},
		},
	}

	var mapNavTaskName string
	switch nav.Kind {
	case "mainline":
		mapNavTaskName = nav.EpisodeTask
	case "sidestory":
		mapNavTaskName = "LaPlumaModuleSideStoryNav"
		sub := []string{"ToChapterNew@StageTheme", "LaPlumaModuleSideStoryLocate", "LaPlumaModuleSideStoryEnter"}
		if nav.ChapterTask != "" {
			userTasks["LaPlumaModuleSideStoryChapterOpt"] = map[string]any{
				"algorithm":   "JustReturn",
				"next":        []string{nav.ChapterTask, "Stop"},
				"onErrorNext": []string{"Stop"},
			}
			sub = append(sub, "LaPlumaModuleSideStoryChapterOpt")
		}
		userTasks["LaPlumaModuleSideStoryNav"] = map[string]any{
			"algorithm": "JustReturn",
			"sub":       sub,
		}
		userTasks["LaPlumaModuleSideStoryLocate"] = map[string]any{
			"algorithm": "JustReturn",
			"next":      []string{"LaPlumaModuleSideStoryFind", "LaPlumaModuleSideStorySwipe"},
		}
		userTasks["LaPlumaModuleSideStoryFind"] = map[string]any{
			"algorithm": "OcrDetect",
			"action":    "ClickSelf",
			"text":      []string{nav.SideStoryTitle},
			"roi":       []int{58, 83, 1142, 628},
			"postDelay": 1000,
		}
		userTasks["LaPlumaModuleSideStorySwipe"] = map[string]any{
			"baseTask":      "SlowlySwipeToTheUp",
			"specificRect":  []int{1250, 580, 20, 20},
			"rectMove":      []int{1250, 110, 20, 20},
			"specialParams": []int{1000, 0, 3, 0},
			"next":          []string{"LaPlumaModuleSideStoryFind", "#self"},
			"maxTimes":      35,
			"exceededNext":  []string{"Stop"},
		}
		userTasks["LaPlumaModuleSideStoryEnter"] = map[string]any{
			"algorithm": "OcrDetect",
			"action":    "ClickSelf",
			"text":      []string{"进入活动", "前往章节", "进入", "活动"},
			"roi":       []int{1000, 550, 250, 120},
			"postDelay": 2500,
			"next":      []string{"#self", "Stop"},
		}
	}

	if strings.TrimSpace(userResDir) != "" {
		userPath := filepath.Join(userResDir, "resource", "tasks", "tasks.json")
		existing, _ := jsonstore.Read(userPath, map[string]any{})
		merged := map[string]any{}
		if rec := jsval.Record(existing); rec != nil {
			maps.Copy(merged, rec)
		}
		maps.Copy(merged, userTasks)
		if err := jsonstore.Write(userPath, merged, true); err != nil {
			return nil, nav, fmt.Errorf("写入模组关卡导航任务失败: %w", err)
		}
	}

	tasks := []map[string]any{
		{
			"name":   "启动游戏",
			"type":   "StartUp",
			"params": map[string]any{"client_type": clientType, "start_game_enabled": true},
		},
		{
			"name":   "返回主界面",
			"type":   "Custom",
			"params": map[string]any{"task_names": []string{"LaPlumaEnsureHome"}},
		},
		{
			"name":   "进入终端",
			"type":   "Custom",
			"params": map[string]any{"task_names": []string{"Terminal-Entry"}},
		},
		{
			"name":   "等待终端加载",
			"type":   "Custom",
			"params": map[string]any{"task_names": []string{"SleepThenStop"}},
		},
		{
			"name":   "导航至 " + nav.StageCode,
			"type":   "Custom",
			"params": map[string]any{"task_names": []string{mapNavTaskName}},
		},
	}
	return tasks, nav, nil
}

// BuildModuleMissionCopilotTaskConfig builds a complete MaaCore taskConfig combining
// automatic stage navigation and a Copilot (copilot_list) task so MaaCore navigates to the
// exact stage node, confirms stage name, auto-forms the squad, and loops the mission runs.
func BuildModuleMissionCopilotTaskConfig(navTasks []map[string]any, localFiles []string, stageCode, displayName, clientType, address string) map[string]any {
	copilotList := make([]any, 0, len(localFiles))
	for i, fn := range localFiles {
		copilotList = append(copilotList, map[string]any{
			"id":                i,
			"filename":          fn,
			"stage_name":        stageCode,
			"nav_name_override": stageCode,
			"is_raid":           false,
		})
	}
	tasks := make([]any, 0, len(navTasks)+1)
	for _, t := range navTasks {
		tasks = append(tasks, t)
	}
	tasks = append(tasks, map[string]any{
		"name": displayName,
		"type": "Copilot",
		"params": map[string]any{
			"copilot_list":        copilotList,
			"formation":           true,
			"ignore_requirements": true,
			"use_sanity_potion":   false,
			"add_trust":           false,
		},
	})
	cfg := map[string]any{
		"name":  displayName,
		"tasks": tasks,
	}
	if ct := strings.TrimSpace(clientType); ct != "" {
		cfg["client_type"] = ct
	}
	if addr := strings.TrimSpace(address); addr != "" {
		cfg["address"] = addr
	}
	return cfg
}
