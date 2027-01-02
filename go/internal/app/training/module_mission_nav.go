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
	mainlineStageNavPattern   = regexp.MustCompile(`^(?:S|H|JT|M|R)?(\d+)-\d+$`)
	sideStoryPrefixPattern    = regexp.MustCompile(`^([A-Z]{2,4})-`)
	sideStoryExtraZonePattern = regexp.MustCompile(`^[A-Z]{2,4}-(?:EX|HX|S|MO)-\d+$`)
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
	ChapterTask     string // optional built-in hub-to-map task e.g. "GAChapterToGA" (normal zone only)
	IsExtraZone     bool   // true for *-EX-*, *-HX-*, *-S-*, *-MO-*
	ZoneName        string // CN zone name from stages.json e.g. "狱中生活" for MB-EX-3
}

// ParseModuleMissionStageNav resolves the navigation target for a stage code.
func ParseModuleMissionStageNav(stageCode, maaResourceDir string) ModuleMissionStageNav {
	return ParseModuleMissionStageNavWithDataDir(stageCode, maaResourceDir, "")
}

// ParseModuleMissionStageNavWithDataDir resolves the navigation target for a stage code,
// also reading stages.json from dataDir (or inferred from maaResourceDir) to determine SideStory zone names.
func ParseModuleMissionStageNavWithDataDir(stageCode, maaResourceDir, dataDir string) ModuleMissionStageNav {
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
		isExtra := sideStoryExtraZonePattern.MatchString(code)
		zoneName := findStageZoneName(code, dataDir, maaResourceDir)
		chapterTask := ""
		// Built-in MAA ChapterTask (e.g. GAChapterToGA) targets the normal stage zone;
		// skip it for EX/HX/S/MO stages so we enter the extra zone via ZoneName OCR instead.
		if !isExtra {
			chapterTask = findSideStoryChapterTask(pref, maaResourceDir)
		}
		if title != "" {
			return ModuleMissionStageNav{
				StageCode:       code,
				Kind:            "sidestory",
				SideStoryPrefix: pref,
				SideStoryTitle:  title,
				ChapterTask:     chapterTask,
				IsExtraZone:     isExtra,
				ZoneName:        zoneName,
			}
		}
	}
	return ModuleMissionStageNav{StageCode: code, Kind: "unknown"}
}

func findStageZoneName(stageCode, dataDir, maaResourceDir string) string {
	code := strings.ToUpper(strings.TrimSpace(stageCode))
	if code == "" {
		return ""
	}
	candidates := make([]string, 0, 2)
	if d := strings.TrimSpace(dataDir); d != "" {
		candidates = append(candidates, filepath.Join(d, "stages.json"))
	}
	if r := strings.TrimSpace(maaResourceDir); r != "" {
		// Typical layout: <DataDir>/maa/resource -> <DataDir>/stages.json
		inferred := filepath.Join(filepath.Dir(filepath.Dir(r)), "stages.json")
		if len(candidates) == 0 || candidates[0] != inferred {
			candidates = append(candidates, inferred)
		}
	}
	for _, path := range candidates {
		if !jsonstore.Exists(path) {
			continue
		}
		val, err := jsonstore.Read(path, nil)
		if err != nil || val == nil {
			continue
		}
		if rec := jsval.Record(val); rec != nil {
			if raw, ok := rec[code]; ok {
				if name := strings.TrimSpace(jsval.Text(jsval.Record(raw)["zoneName"])); name != "" {
					return name
				}
			}
			for k, raw := range rec {
				if strings.EqualFold(strings.TrimSpace(k), code) {
					if name := strings.TrimSpace(jsval.Text(jsval.Record(raw)["zoneName"])); name != "" {
						return name
					}
				}
			}
		}
		if arr := jsval.Array(val); arr != nil {
			for _, item := range arr {
				r := jsval.Record(item)
				if r == nil {
					continue
				}
				if strings.EqualFold(strings.TrimSpace(jsval.Text(r["code"])), code) {
					if name := strings.TrimSpace(jsval.Text(r["zoneName"])); name != "" {
						return name
					}
				}
			}
		}
	}
	return ""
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
	return PrepareModuleMissionNavigationTasksWithDataDir(stageCode, maaResourceDir, userResDir, "", clientType)
}

// PrepareModuleMissionNavigationTasksWithDataDir ensures user-resource custom navigation tasks
// (including SideStory normal and EX/HX/S/MO zone entry, plus modal-safe Home recovery) are written
// and returns the ordered pre-navigation tasks to prepend before a Copilot (copilot_list) task.
func PrepareModuleMissionNavigationTasksWithDataDir(stageCode, maaResourceDir, userResDir, dataDir, clientType string) ([]map[string]any, ModuleMissionStageNav, error) {
	nav := ParseModuleMissionStageNavWithDataDir(stageCode, maaResourceDir, dataDir)
	if nav.Kind == "unknown" {
		return nil, nav, fmt.Errorf("暂不支持自动导航至关卡 %s", nav.StageCode)
	}
	if nav.Kind == "sidestory" && nav.IsExtraZone && nav.ZoneName == "" {
		return nil, nav, fmt.Errorf("暂无法解析别传高难关卡 %s 所属分区（缺少 stages.json 分区信息）", nav.StageCode)
	}
	if strings.TrimSpace(clientType) == "" {
		clientType = "Official"
	}

	userTasks := map[string]any{
		"LaPlumaEnsureHome": map[string]any{
			"algorithm": "JustReturn",
			"next":      []string{"Home", "ReturnButtons", "LaPlumaDismissModal", "Stop"},
		},
		"LaPlumaDismissModal": map[string]any{
			"algorithm":    "JustReturn",
			"action":       "ClickRect",
			"specificRect": []int{80, 280, 120, 160},
			"postDelay":    700,
			"maxTimes":     3,
			"next":         []string{"Home", "ReturnButtons", "#self"},
			"exceededNext": []string{"Stop"},
		},
	}

	var mapNavTaskName string
	switch nav.Kind {
	case "mainline":
		mapNavTaskName = nav.EpisodeTask
	case "sidestory":
		mapNavTaskName = "LaPlumaModuleSideStoryNav"
		sub := []string{"ToChapterNew@StageTheme", "LaPlumaModuleSideStoryLocate", "LaPlumaModuleSideStoryEnter"}
		if nav.ZoneName != "" {
			userTasks["LaPlumaModuleSideStoryZone"] = map[string]any{
				"algorithm": "OcrDetect",
				"action":    "ClickSelf",
				"text":      []string{nav.ZoneName},
				"roi":       []int{0, 80, 1280, 640},
				"postDelay": 2500,
				"next":      []string{"Stop"},
			}
		}
		if nav.IsExtraZone {
			// EX/HX/S/MO stages require entering the specific extra zone from the SideStory hub.
			sub = append(sub, "LaPlumaModuleSideStoryZone")
		} else {
			chapterNext := make([]string, 0, 3)
			if nav.ChapterTask != "" {
				chapterNext = append(chapterNext, nav.ChapterTask)
			}
			if nav.ZoneName != "" {
				chapterNext = append(chapterNext, "LaPlumaModuleSideStoryZone")
			}
			if len(chapterNext) > 0 {
				chapterNext = append(chapterNext, "Stop")
				userTasks["LaPlumaModuleSideStoryChapterOpt"] = map[string]any{
					"algorithm":   "JustReturn",
					"next":        chapterNext,
					"onErrorNext": []string{"Stop"},
				}
				sub = append(sub, "LaPlumaModuleSideStoryChapterOpt")
			}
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
			"specificRect":  []int{1180, 560, 20, 20},
			"rectMove":      []int{1180, 260, 20, 20},
			"specialParams": []int{1000, 0, 3, 0},
			"next":          []string{"LaPlumaModuleSideStoryFind", "#self"},
			"maxTimes":      25,
			"exceededNext":  []string{"LaPlumaModuleSideStorySwipeDown"},
		}
		userTasks["LaPlumaModuleSideStorySwipeDown"] = map[string]any{
			"baseTask":      "SlowlySwipeToTheDown",
			"specificRect":  []int{1180, 260, 20, 20},
			"rectMove":      []int{1180, 560, 20, 20},
			"specialParams": []int{1000, 0, 3, 0},
			"next":          []string{"LaPlumaModuleSideStoryFind", "#self"},
			"maxTimes":      25,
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

// BuildModuleMissionRecoverHomeTaskConfig builds a lightweight MaaCore Custom task config
// that dismisses any blocking modal (e.g. sanity refill dialog) and returns to the Home screen.
func BuildModuleMissionRecoverHomeTaskConfig(clientType, address string) map[string]any {
	cfg := map[string]any{
		"name": "模组任务异常恢复（返回主界面）",
		"tasks": []any{
			map[string]any{
				"name":   "关闭弹窗并返回主界面",
				"type":   "Custom",
				"params": map[string]any{"task_names": []string{"LaPlumaEnsureHome"}},
			},
		},
	}
	if ct := strings.TrimSpace(clientType); ct != "" {
		cfg["client_type"] = ct
	}
	if addr := strings.TrimSpace(address); addr != "" {
		cfg["address"] = addr
	}
	return cfg
}

// BuildModuleMissionNavigationTaskConfig wraps only the pre-navigation tasks so a
// navigation failure aborts immediately instead of falling through into Copilot's ~20min retry loop.
func BuildModuleMissionNavigationTaskConfig(navTasks []map[string]any, stageCode, displayName, clientType, address string) map[string]any {
	tasks := make([]any, 0, len(navTasks))
	for _, t := range navTasks {
		tasks = append(tasks, t)
	}
	name := strings.TrimSpace(displayName)
	if name == "" {
		name = "模组关卡导航"
	} else if strings.TrimSpace(stageCode) != "" {
		name = fmt.Sprintf("%s · 导航至 %s", name, strings.TrimSpace(stageCode))
	}
	cfg := map[string]any{
		"name":  name,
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

// BuildModuleMissionCopilotOnlyTaskConfig builds only the Copilot (copilot_list) task
// to run after BuildModuleMissionNavigationTaskConfig has already entered the target chapter/zone.
func BuildModuleMissionCopilotOnlyTaskConfig(localFiles []string, stageCode, displayName, clientType, address string) map[string]any {
	return BuildModuleMissionCopilotTaskConfig(nil, localFiles, stageCode, displayName, clientType, address)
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
