package scheduler

import (
	"encoding/json"
	"fmt"
	"maps"
	"math"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
	_ "time/tzdata"

	"github.com/mps233/la-pluma/go/internal/config"
	domainrun "github.com/mps233/la-pluma/go/internal/domain/agentrun"
	apperrors "github.com/mps233/la-pluma/go/internal/util/errors"
	"github.com/mps233/la-pluma/go/internal/util/jsonstore"
	"github.com/mps233/la-pluma/go/internal/util/jsval"
	"github.com/mps233/la-pluma/go/internal/util/timefmt"
)

var (
	gameZones = map[string]GameZone{
		"official": {8, "Asia/Shanghai"}, "bilibili": {8, "Asia/Shanghai"}, "txwy": {8, "Asia/Shanghai"},
		"yostaren": {-7, "Etc/GMT+7"}, "yostarjp": {9, "Asia/Tokyo"}, "yostarkr": {9, "Asia/Seoul"},
	}
	locationCache           sync.Map
	clockPattern            = regexp.MustCompile(`^(?:[01]\d|2[0-3]):[0-5]\d$`)
	dropTargetPattern       = regexp.MustCompile(`^([A-Za-z0-9_-]+)\s*=\s*(\d+)$`)
	commaSeparatedArrayKeys = map[string]bool{"buy_first": true, "blacklist": true, "first_tags": true, "preserve_tags": true, "fiammetta_targets": true, "themes": true}
	taskTypeByCommandID     = map[string]string{"infrast": "Infrast", "recruit": "Recruit", "mall": "Mall", "award": "Award", "depot": "Depot", "switchtheme": "SwitchTheme"}

	fightSummaryPattern      = regexp.MustCompile(`(?i)Fight\s+([A-Za-z0-9-]+)\s+(\d+)\s+times?`)
	totalDropsPattern        = regexp.MustCompile(`(?i)total drops:\s*(.+?)(?:\n|$)`)
	dropItemPattern          = regexp.MustCompile(`(?:"([^"]+)"|([^\s,×]+))\s*×\s*(\d+)`)
	medicineUsedPattern      = regexp.MustCompile(`(?i)used\s+(\d+)\s+medicine`)
	medicineLabelPattern     = regexp.MustCompile(`(?i)medicine[:\s]+(\d+)`)
	stoneUsedPattern         = regexp.MustCompile(`(?i)used\s+(\d+)\s+stone`)
	stoneLabelPattern        = regexp.MustCompile(`(?i)stone[:\s]+(\d+)`)
	fightDurationPattern     = regexp.MustCompile(`\[Fight\]\s+([\d:]+)\s+-\s+([\d:]+)\s+\(([^)]+)\)`)
	recruitLinePattern       = regexp.MustCompile(`(?m)^\s*\d+\.\s*(★+)\s*(.*?)(?:,\s*(Recruited|Refreshed))?\s*$`)
	recruitSummaryPattern    = regexp.MustCompile(`(?i)Recruit[:\s]+\[([^\]]+)\]\s*->\s*(\d+)\*`)
	recruitedCountPattern    = regexp.MustCompile(`(?i)Recruited\s+(\d+)\s+times`)
	refreshedCountPattern    = regexp.MustCompile(`(?i)Refreshed\s+(\d+)\s+times`)
	infrastLinePattern       = regexp.MustCompile(`^(Control|Mfg|Trade|Power|Office|Reception|Dorm|Processing|Training|Unknown)\b`)
	infrastFallbackPattern   = regexp.MustCompile(`(?i)Infrast[:\s]+([^\n]+)`)
	completedFightPattern    = regexp.MustCompile(`(?i)Fight\s+\S+\s+[1-9]\d*\s+times?`)
	fightZeroTimesPattern    = regexp.MustCompile(`(?i)Fight\s+(?:[a-z0-9-]+\s+)?0\s+times?`)
	penguinFailurePattern    = regexp.MustCompile(`(?i)FailedToReportToPenguinStats`)
	yituliuFailurePattern    = regexp.MustCompile(`(?i)FailedToReportToYituliu`)
	stageNotOpenPattern      = regexp.MustCompile(`(?i)stage not open|关卡未开放|AsstAppendTask\(Fight\) returned 0`)
	unresolvedHDStagePattern = regexp.MustCompile(`(?i)^HD-\d+$`)
	annihilationPattern      = regexp.MustCompile(`(?i)annihilation|剿灭`)
)

// --- Calendar & ConfigSource ---

func ResolveGameZone(clientType string) GameZone {
	if z, ok := gameZones[strings.ToLower(strings.TrimSpace(clientType))]; ok {
		return z
	}
	return gameZones["official"]
}

func gameLocation(clientType string) *time.Location {
	zone := ResolveGameZone(clientType)
	if cached, ok := locationCache.Load(zone.TimeZone); ok {
		return cached.(*time.Location)
	}
	loc, err := time.LoadLocation(zone.TimeZone)
	if err != nil {
		loc = time.FixedZone(zone.TimeZone, zone.UTCOffsetHours*3600)
	}
	locationCache.Store(zone.TimeZone, loc)
	return loc
}

func ParseClock(value string) (int, int, bool) {
	s := strings.TrimSpace(value)
	if !clockPattern.MatchString(s) {
		return 0, 0, false
	}
	return int(s[0]-'0')*10 + int(s[1]-'0'), int(s[3]-'0')*10 + int(s[4]-'0'), true
}

func NormalizeScheduleTimes(values []string) []string {
	out, seen := make([]string, 0, len(values)), make(map[string]bool, len(values))
	for _, v := range values {
		s := strings.TrimSpace(v)
		if clockPattern.MatchString(s) && !seen[s] {
			seen[s] = true
			out = append(out, s)
		}
	}
	return out
}

func nextDailyOccurrence(after time.Time, loc *time.Location, hour, minute int) time.Time {
	local := after.In(loc)
	next := time.Date(local.Year(), local.Month(), local.Day(), hour, minute, 0, 0, loc)
	if !next.After(local) {
		next = next.AddDate(0, 0, 1)
	}
	return next
}

type FileConfigSource struct{ paths config.Paths }

func NewFileConfigSource(paths config.Paths) *FileConfigSource {
	return &FileConfigSource{paths: paths}
}

func (s *FileConfigSource) Load(configType string) (map[string]any, error) {
	if configType != "automation-tasks" && configType != "auto-update" {
		return nil, apperrors.Validation("SCHEDULER_CONFIG_TYPE_INVALID", "定时任务无法读取该配置", map[string]any{"configType": configType})
	}
	val, err := jsonstore.Read(s.paths.UserConfigPath(configType+".json"), nil)
	if err != nil {
		return nil, apperrors.WithStatus("SCHEDULER_CONFIG_LOAD_FAILED", "读取配置失败", 500, true, map[string]any{"configType": configType})
	}
	if val == nil {
		return nil, nil
	}
	rec, ok := val.(map[string]any)
	if !ok {
		return nil, apperrors.WithStatus("SCHEDULER_CONFIG_LOAD_FAILED", "配置格式无效", 500, false, map[string]any{"configType": configType})
	}
	return rec, nil
}

// --- Validation, Planning & Command Building ---

func ValidateScheduledTaskFlow(taskFlow any) ValidationResult {
	if !taskFlowIsArray(taskFlow) {
		return ValidationResult{Message: "任务流程格式无效"}
	}
	if raw, ok := taskFlow.([]any); ok {
		for i, item := range raw {
			if _, ok := item.(map[string]any); !ok {
				return ValidationResult{Message: "任务流程中的每一项都必须是对象", Details: map[string]any{"index": i}}
			}
		}
	}
	tasks, _ := taskFlowSlice(taskFlow)
	for i, task := range tasks {
		if task == nil {
			return ValidationResult{Message: "任务流程中的每一项都必须是对象", Details: map[string]any{"index": i}}
		}
	}
	for _, task := range tasks {
		if isFalse(task["enabled"]) {
			continue
		}
		if stringField(task, "taskType") == "Infrast" {
			params := taskParams(task)
			if mode, _ := numberField(params, "mode"); mode == 10000 && strings.TrimSpace(stringField(params, "filename")) == "" {
				return ValidationResult{Message: "自定义换班需要填写排班文件路径"}
			}
		}
	}
	for _, task := range tasks {
		if isFalse(task["enabled"]) || taskCommandID(task) != "fight" {
			continue
		}
		if _, ok := parseDropTargetEntries(taskParams(task)["drops"]); !ok {
			return ValidationResult{Message: "掉落目标格式应为物品 ID=数量，多个目标用逗号分隔"}
		}
	}
	return ValidationResult{Success: true}
}

func BuildScheduledTaskFlowPlan(taskFlow any, defaults ConnectionDefaults) PlanResult {
	if v := ValidateScheduledTaskFlow(taskFlow); !v.Success {
		return PlanResult{Message: v.Message, Details: v.Details}
	}
	tasks, _ := taskFlowSlice(taskFlow)
	steps := make([]PlanStep, 0, len(tasks))
	for _, task := range tasks {
		if !jsval.Truthy(task["enabled"]) {
			continue
		}
		spec, err := BuildScheduledTaskCommand(task, defaults)
		if err != nil {
			return PlanResult{Message: err.Error()}
		}
		name := firstNonEmptyString(task["name"], task["commandId"], taskID(task))
		step := PlanStep{
			Index: len(steps) + 1, ID: taskID(task), Name: name, Command: spec.Command,
			Args: spec.Args, DynamicTask: spec.TaskConfig != nil, TaskConfig: spec.TaskConfig,
		}
		if spec.Command == "closedown" {
			params := taskParams(task)
			if boolField(params, "recognizeDepotBeforeClose") {
				step.PreActions = append(step.PreActions, PlanPreAction{Action: "depot-recognition"})
			}
			if boolField(params, "recognizeOperBoxBeforeClose") {
				step.PreActions = append(step.PreActions, PlanPreAction{Action: "operbox-recognition"})
			}
		}
		steps = append(steps, step)
	}
	return PlanResult{Success: true, TotalSteps: len(steps), Steps: steps}
}

func BuildScheduledTaskCommand(task map[string]any, defaults ConnectionDefaults) (CommandSpec, error) {
	taskType := stringField(task, "taskType")
	if taskType == "" {
		taskType = taskTypeByCommandID[strings.ToLower(taskCommandID(task))]
	}
	if taskType != "" {
		params := copyMap(taskParams(task))
		clientType := firstNonEmptyString(params["clientType"], params["client_type"], defaults.ClientType, DefaultClientType)
		delete(params, "clientType")
		delete(params, "client_type")
		if taskType == "Recruit" {
			if _, ok := params["preserve_tags"]; !ok && boolField(params, "skip_robot") {
				params["preserve_tags"] = []string{"支援机械"}
			}
			if rt := mapField(params, "recruitment_time"); rt != nil {
				conv := make(map[string]any, len(rt))
				for lvl, mins := range rt {
					if n, ok := configuredNumber(mins); ok {
						conv[lvl] = n
					}
				}
				params["recruitment_time"] = conv
			}
			delete(params, "skip_robot")
		}
		if taskType == "Infrast" {
			if mode, _ := numberField(params, "mode"); mode == 10000 {
				if strings.TrimSpace(stringField(params, "filename")) == "" {
					return CommandSpec{}, fmt.Errorf("自定义换班需要填写排班文件路径")
				}
				if _, ok := params["plan_index"]; !ok {
					params["plan_index"] = 0
				}
			}
		}
		cfg := map[string]any{"type": taskType, "client_type": clientType, "params": normalizeTaskParams(params, taskType)}
		if name := stringField(task, "name"); name != "" {
			cfg["name"] = name
		}
		if cond, ok := task["condition"]; ok && jsval.Truthy(cond) {
			cfg["condition"] = cond
		}
		if variants, ok := task["variants"].([]any); ok {
			cfg["variants"] = variants
		}
		args := []string{}
		if tid := firstNonEmptyString(task["commandId"], jsval.StringOrNullish(task["id"])); tid != "" {
			args = append(args, tid)
		}
		return CommandSpec{Command: "run", Args: args, TaskConfig: cfg}, nil
	}

	commandID, params := taskCommandID(task), taskParams(task)
	if commandID == "startup" && isFalse(params["startGameEnabled"]) {
		clientType := firstNonEmptyString(params["clientType"], defaults.ClientType, DefaultClientType)
		cp := map[string]any{"start_game_enabled": false}
		if acc := strings.TrimSpace(stringField(params, "accountName")); acc != "" {
			cp["account_name"] = acc
		}
		name := firstNonEmptyString(task["name"], "启动游戏")
		return CommandSpec{Command: "run", Args: []string{"startup"}, TaskConfig: map[string]any{"name": name, "type": "StartUp", "client_type": clientType, "params": cp}}, nil
	}
	if dyn, err := buildDynamicFightTaskConfig(task, defaults); err != nil {
		return CommandSpec{}, err
	} else if dyn != nil {
		return CommandSpec{Command: "run", Args: []string{commandID}, TaskConfig: dyn}, nil
	}

	args := make([]string, 0, 10)
	switch commandID {
	case "startup", "closedown":
		if defaults.Address != "" {
			args = append(args, "-a", defaults.Address)
		}
		if commandID == "startup" {
			if acc := stringField(params, "accountName"); acc != "" {
				args = append(args, "--account-name", acc)
			}
		}
		args = append(args, firstNonEmptyString(params["clientType"], DefaultClientType))
	case "fight":
		if stages := fightStageList(task); stages != "" {
			args = append(args, stages)
		}
		for _, pair := range [][2]string{{"medicine", "-m"}, {"expiringMedicine", "--expiring-medicine"}, {"stone", "--stone"}} {
			if v := params[pair[0]]; v != nil && jsval.StringOrNullish(v) != "" {
				if pair[0] == "expiringMedicine" {
					if n, ok := configuredNumber(v); ok && n <= 0 {
						continue
					}
				}
				args = append(args, pair[1], jsval.StringOrNullish(v))
			}
		}
		if v := params["series"]; v != nil && jsval.StringOrNullish(v) != "" {
			if txt, isStr := v.(string); !isStr || txt != "1" {
				args = append(args, "--series="+jsval.StringOrNullish(v))
			}
		}
		dropTargets, ok := parseDropTargetEntries(params["drops"])
		if !ok {
			return CommandSpec{}, fmt.Errorf("掉落目标格式应为物品 ID=数量，多个目标用逗号分隔")
		}
		for _, t := range dropTargets {
			args = append(args, "-D"+t)
		}
		if ct := stringField(params, "clientType"); ct != "" {
			args = append(args, "--client-type", ct)
		}
		if jsval.Truthy(params["DrGrandet"]) {
			args = append(args, "--dr-grandet")
		}
		for _, r := range [][3]string{{"report_to_penguin", "--report-to-penguin", "penguin_id"}, {"report_to_yituliu", "--report-to-yituliu", "yituliu_id"}} {
			if jsval.Truthy(params[r[0]]) {
				args = append(args, r[1])
				if id := strings.TrimSpace(stringField(params, r[2])); id != "" {
					args = append(args, "--"+strings.ReplaceAll(r[2], "_", "-"), id)
				}
			}
		}
	}
	return CommandSpec{Command: commandID, Args: args}, nil
}

func buildDynamicFightTaskConfig(task map[string]any, defaults ConnectionDefaults) (map[string]any, error) {
	if taskCommandID(task) != "fight" || stringField(task, "taskType") != "" {
		return nil, nil
	}
	params := taskParams(task)
	medExpire, _ := numberField(params, "medicineExpireDays")
	if medExpire == 0 {
		medExpire, _ = numberField(params, "medicine_expire_days")
	}
	server := strings.TrimSpace(jsval.StringOrNullish(params["server"]))
	series, hasSeries := configuredNumber(params["series"])
	if !hasSeries {
		series = 1
	}
	if !(medExpire > 0) && server == "" && !(series > 6) {
		return nil, nil
	}
	stages := normalizeFightStageEntries(task)
	if len(stages) == 0 {
		return nil, nil
	}
	dropEntries, ok := parseDropTargetEntries(params["drops"])
	if !ok {
		return nil, fmt.Errorf("掉落目标格式应为物品 ID=数量，多个目标用逗号分隔")
	}
	cp := map[string]any{}
	setNum := func(srcKey, dstKey string) {
		if v := params[srcKey]; v != nil && jsval.StringOrNullish(v) != "" {
			if n, ok := configuredNumber(v); ok {
				cp[dstKey] = n
			}
		}
	}
	setNum("medicine", "medicine")
	if !(medExpire > 0) {
		if n, ok := configuredNumber(params["expiringMedicine"]); ok && n > 0 {
			cp["expiring_medicine"] = n
		}
	} else {
		cp["medicine_expire_days"] = medExpire
	}
	setNum("stone", "stone")
	setNum("series", "series")
	if drops := dropTargetMap(dropEntries); drops != nil {
		cp["drops"] = drops
	}
	if server != "" {
		cp["server"] = server
	}
	for _, k := range []string{"DrGrandet", "report_to_penguin", "report_to_yituliu"} {
		if b, ok := params[k].(bool); ok {
			cp[k] = b
		}
	}
	for _, k := range []string{"penguin_id", "yituliu_id"} {
		if id := strings.TrimSpace(stringField(params, k)); id != "" {
			cp[k] = id
		}
	}
	fightName := firstNonEmptyString(task["name"], "理智作战")
	tasks := make([]any, 0, len(stages))
	for _, st := range stages {
		sp := copyMap(cp)
		sp["stage"] = st.Stage
		if st.Times != "" {
			if n, ok := configuredNumber(st.Times); ok {
				sp["times"] = n
				if seriesVal, ok := sp["series"].(float64); ok && seriesVal > 0 && n >= 1 && seriesVal > n {
					sp["series"] = n
				}
			}
		}
		tasks = append(tasks, map[string]any{"name": fmt.Sprintf("%s (%s)", fightName, st.Stage), "type": "Fight", "params": sp})
	}
	return map[string]any{
		"name": fightName, "type": "Fight",
		"client_type": firstNonEmptyString(params["clientType"], params["client_type"], defaults.ClientType, DefaultClientType),
		"tasks":       tasks,
	}, nil
}

func normalizeFightStageEntries(task map[string]any) []NormalizedFightStage {
	params := taskParams(task)
	var configured []any
	switch s := params["stages"].(type) {
	case []any:
		configured = s
	case []string:
		for _, v := range s {
			configured = append(configured, v)
		}
	default:
		configured = []any{map[string]any{"stage": params["stage"], "times": params["times"]}}
	}
	out := make([]NormalizedFightStage, 0, len(configured))
	for _, v := range configured {
		var stage, times string
		var timesRaw any
		switch t := v.(type) {
		case string:
			stage = strings.TrimSpace(t)
		case map[string]any:
			sv, ok := t["stage"].(string)
			if !ok {
				continue
			}
			stage, timesRaw = strings.TrimSpace(sv), t["times"]
			if timesRaw != nil && jsval.StringOrNullish(timesRaw) != "" {
				times = strings.TrimSpace(jsval.StringOrNullish(timesRaw))
			}
		default:
			continue
		}
		if stage != "" {
			out = append(out, NormalizedFightStage{Stage: stage, Times: times, TimesRaw: timesRaw})
		}
	}
	return out
}

func fightStageList(task map[string]any) string {
	stages := normalizeFightStageEntries(task)
	parts := make([]string, 0, len(stages))
	for _, s := range stages {
		if jsval.Truthy(s.TimesRaw) {
			parts = append(parts, s.Stage+":"+jsval.StringOrNullish(s.TimesRaw))
		} else {
			parts = append(parts, s.Stage)
		}
	}
	return strings.Join(parts, ",")
}

func normalizeTaskParams(params map[string]any, taskType string) map[string]any {
	out := make(map[string]any, len(params))
	for k, v := range params {
		if v == nil {
			continue
		}
		if s, ok := v.(string); ok && s == "" {
			continue
		}
		if k == "calculationOnly" {
			if b, ok := v.(bool); ok && b && taskType == "Recruit" {
				out["times"], out["confirm"], out["set_time"] = float64(0), []any{}, false
			}
			continue
		}
		switch t := v.(type) {
		case bool:
			out[k] = t
		case []any:
			if len(t) > 0 {
				out[k] = t
			}
		case []string:
			if len(t) > 0 {
				out[k] = t
			}
		case string:
			tr := strings.TrimSpace(t)
			if strings.HasPrefix(tr, "[") && strings.HasSuffix(tr, "]") {
				out[k] = tr
			} else if commaSeparatedArrayKeys[k] || (strings.Contains(t, ",") && !strings.Contains(t, "[")) {
				parts := make([]string, 0, 4)
				for _, p := range strings.Split(strings.ReplaceAll(t, "，", ","), ",") {
					if tp := strings.TrimSpace(p); tp != "" {
						parts = append(parts, tp)
					}
				}
				out[k] = parts
			} else if n, err := strconv.ParseFloat(tr, 64); err == nil && tr != "" {
				out[k] = n
			} else {
				out[k] = t
			}
		default:
			if n, ok := jsval.Numeric(v); ok {
				out[k] = n
			} else if jsval.Truthy(v) {
				out[k] = v
			}
		}
	}
	if taskType == "SwitchTheme" {
		if _, ok := out["enable"]; !ok {
			out["enable"] = true
		}
		if _, ok := out["themes"]; !ok {
			out["themes"] = []string{}
		}
	}
	return out
}

// --- Summary & Fight Action Parsing ---

func ParseTaskSummary(taskName, output string) *TaskSummary {
	s := &TaskSummary{Task: taskName}
	if m := fightSummaryPattern.FindStringSubmatch(output); m != nil {
		s.Stage, s.Times = m[1], m[2]
	}
	if m := totalDropsPattern.FindStringSubmatch(output); m != nil {
		var drops []string
		var items []FightDropItem
		for _, im := range dropItemPattern.FindAllStringSubmatch(strings.TrimSpace(m[1]), -1) {
			name := firstNonEmptyString(im[1], im[2])
			if cnt, err := strconv.ParseFloat(im[3], 64); err == nil {
				drops = append(drops, name+" × "+strconv.FormatFloat(cnt, 'f', -1, 64))
				items = append(items, FightDropItem{Name: name, Count: cnt})
			}
		}
		if len(drops) > 0 {
			s.Drops, s.DropItems = strings.Join(drops, ", "), items
		}
	}
	if m := firstMatch(output, medicineUsedPattern, medicineLabelPattern); m != nil {
		s.Medicine = m[1]
	}
	if m := firstMatch(output, stoneUsedPattern, stoneLabelPattern); m != nil {
		s.Stone = m[1]
	}
	if m := fightDurationPattern.FindStringSubmatch(output); m != nil {
		s.Duration = m[3]
	}
	if strings.Contains(output, "Detected tags") {
		for _, m := range recruitLinePattern.FindAllStringSubmatch(output, -1) {
			tags := []string{}
			for _, t := range strings.Split(m[2], ",") {
				if tr := strings.TrimSpace(t); tr != "" {
					tags = append(tags, tr)
				}
			}
			var state any
			if m[3] != "" {
				state = m[3]
			}
			s.Recruits = append(s.Recruits, RecruitSummary{Stars: float64(len([]rune(m[1]))), Tags: tags, State: state})
		}
		if m := recruitedCountPattern.FindStringSubmatch(output); m != nil {
			if c, err := strconv.Atoi(m[1]); err == nil {
				s.RecruitCount = &c
			}
		}
		if m := refreshedCountPattern.FindStringSubmatch(output); m != nil {
			if c, err := strconv.Atoi(m[1]); err == nil {
				s.RefreshCount = &c
			}
		}
	} else if strings.Contains(output, "Recruit") {
		for _, m := range recruitSummaryPattern.FindAllStringSubmatch(output, -1) {
			s.Recruits = append(s.Recruits, RecruitSummary{Tags: m[1], Stars: m[2]})
		}
	}
	var infrastLines []string
	for _, line := range strings.Split(output, "\n") {
		if tr := strings.TrimSpace(line); tr != "" && infrastLinePattern.MatchString(tr) {
			infrastLines = append(infrastLines, tr)
		}
	}
	if len(infrastLines) > 0 {
		s.Infrast = strings.Join(infrastLines, "\n")
	} else if strings.Contains(output, "Infrast") {
		if m := infrastFallbackPattern.FindStringSubmatch(output); m != nil {
			s.Infrast = strings.TrimSpace(m[1])
		}
	}
	if !summaryHasContent(s) {
		return nil
	}
	return s
}

func summaryHasContent(s *TaskSummary) bool {
	return s.Stage != "" || s.Times != "" || s.Drops != "" || len(s.DropItems) > 0 || s.Medicine != "" ||
		s.Stone != "" || s.Duration != "" || len(s.Recruits) > 0 || s.RecruitCount != nil ||
		s.RefreshCount != nil || s.Infrast != "" || s.Sanity != 0
}

func IsFightSanityDepleted(output, stage string) bool {
	if output == "" {
		return false
	}
	low, lowStage := strings.ToLower(output), strings.ToLower(stage)
	for _, p := range []string{"sanity is not enough", "理智不足", "理智已耗尽", "not enough sanity", "insufficient sanity", "no sanity", "sanity depleted"} {
		if strings.Contains(low, p) {
			return true
		}
	}
	if fightZeroTimesPattern.MatchString(output) {
		return true
	}
	return strings.Contains(output, "Summary") && strings.Contains(output, "[Fight]") && strings.Contains(output, "Completed") &&
		!completedFightPattern.MatchString(output) && !strings.Contains(lowStage, "annihilation") && !strings.Contains(lowStage, "剿灭")
}

func GetFightReportResults(task map[string]any, stage, stdout, stderr string) []FightReportResult {
	if !completedFightPattern.MatchString(stdout) {
		return nil
	}
	params := taskParams(task)
	var reports []FightReportResult
	for _, cfg := range []struct {
		provider, key, okMsg, failMsg string
		pat                           *regexp.Regexp
	}{
		{"penguin", "report_to_penguin", "已汇报至企鹅物流", "企鹅物流汇报失败", penguinFailurePattern},
		{"yituliu", "report_to_yituliu", "已汇报至一图流", "一图流汇报失败", yituliuFailurePattern},
	} {
		if !jsval.Truthy(params[cfg.key]) {
			continue
		}
		status, msg := "success", cfg.okMsg
		if cfg.pat.MatchString(stderr) {
			status, msg = "failed", cfg.failMsg
		}
		reports = append(reports, FightReportResult{Provider: cfg.provider, Stage: stage, Status: status, Message: msg})
	}
	return reports
}

func buildFightAction(taskName, requestedStage string, summary *TaskSummary, output string, err error, skipReason string) TaskActionResult {
	var stage, drops, duration string
	var times, medicine, stone, sanity float64
	var dropCount int
	if summary != nil {
		stage, dropCount, drops, duration, sanity = summary.Stage, len(summary.DropItems), summary.Drops, summary.Duration, math.Max(0, summary.Sanity)
		if n, ok := configuredNumber(summary.Times); ok {
			times = math.Max(0, n)
		}
		if n, ok := configuredNumber(summary.Medicine); ok {
			medicine = math.Max(0, n)
		}
		if n, ok := configuredNumber(summary.Stone); ok {
			stone = math.Max(0, n)
		}
	}
	if strings.TrimSpace(stage) == "" {
		stage = strings.TrimSpace(requestedStage)
	}
	errText := ""
	if err != nil {
		errText = err.Error()
	}
	combined := strings.TrimSpace(output + "\n" + errText)
	depleted := IsFightSanityDepleted(combined, stage)
	action := TaskActionResult{
		Task: taskName, Action: "fight", Stage: stage, Times: times, DropCount: dropCount, Drops: drops,
		Medicine: medicine, Stone: stone, Sanity: sanity, Duration: duration, SanityDepleted: depleted,
	}
	label := firstNonEmptyString(stage, "当前关卡")
	switch {
	case skipReason != "":
		action.Status, action.Message = "skipped", label+"已跳过："+skipReason
	case errText != "" && depleted:
		action.Status, action.Message = "skipped", label+"未继续作战：理智已耗尽"
	case errText != "" && stageNotOpenPattern.MatchString(errText):
		action.Status, action.Message = "skipped", label+"已跳过：关卡未开放或不存在"
	case errText != "" && annihilationPattern.MatchString(stage):
		action.Status, action.Message = "skipped", label+"已跳过：奖励可能已领完或未找到入口"
	case errText != "":
		line, _, _ := strings.Cut(errText, "\n")
		action.Status, action.Message = "failed", label+"作战失败："+line
	case times == 0 && depleted:
		action.Status, action.Message = "skipped", label+"未开始作战：理智已耗尽"
	case times == 0 && annihilationPattern.MatchString(stage):
		action.Status, action.Message = "skipped", label+"未执行作战，奖励可能已领完"
	default:
		var details []string
		if times > 0 {
			details = append(details, label+" × "+strconv.FormatFloat(times, 'f', -1, 64))
		} else if stage != "" {
			details = append(details, stage)
		}
		if dropCount > 0 {
			details = append(details, "获得 "+strconv.Itoa(dropCount)+" 种掉落")
		}
		if depleted {
			details = append(details, "理智已耗尽")
		}
		action.Status = "success"
		if len(details) > 0 {
			action.Message = "作战完成：" + strings.Join(details, "；")
		} else {
			action.Message = "理智作战已完成"
		}
	}
	return action
}

// --- Value Helpers ---

func parseDropTargetEntries(value any) ([]string, bool) {
	if value == nil {
		return []string{}, true
	}
	if s, ok := value.(string); ok && s == "" {
		return []string{}, true
	}
	var raw []string
	if m, ok := value.(map[string]any); ok {
		keys := make([]string, 0, len(m))
		for k := range m {
			keys = append(keys, k)
		}
		sort.Strings(keys)
		for _, k := range keys {
			raw = append(raw, k+"="+jsval.StringOrNullish(m[k]))
		}
	} else {
		for _, e := range strings.Split(jsval.StringOrNullish(value), ",") {
			if e = strings.TrimSpace(e); e != "" {
				raw = append(raw, e)
			}
		}
	}
	out := make([]string, 0, len(raw))
	for _, e := range raw {
		m := dropTargetPattern.FindStringSubmatch(e)
		if m == nil {
			return nil, false
		}
		cnt, err := strconv.ParseInt(m[2], 10, 64)
		if err != nil || cnt <= 0 {
			return nil, false
		}
		out = append(out, fmt.Sprintf("%s=%d", m[1], cnt))
	}
	return out, true
}

func dropTargetMap(entries []string) map[string]any {
	if len(entries) == 0 {
		return nil
	}
	out := make(map[string]any, len(entries))
	for _, e := range entries {
		if k, v, ok := strings.Cut(e, "="); ok {
			if n, err := strconv.ParseFloat(v, 64); err == nil {
				out[k] = n
			}
		}
	}
	return out
}

func firstMatch(s string, patterns ...*regexp.Regexp) []string {
	for _, p := range patterns {
		if m := p.FindStringSubmatch(s); m != nil {
			return m
		}
	}
	return nil
}

func taskFlowSlice(value any) ([]map[string]any, bool) {
	switch t := value.(type) {
	case []map[string]any:
		return t, true
	case []any:
		out := make([]map[string]any, 0, len(t))
		for _, item := range t {
			r, ok := item.(map[string]any)
			if !ok {
				return nil, true
			}
			out = append(out, r)
		}
		return out, true
	default:
		return nil, false
	}
}

func taskFlowIsArray(v any) bool {
	switch v.(type) {
	case []map[string]any, []any:
		return true
	}
	return false
}

func taskID(t map[string]any) string   { return jsval.StringOrNullish(t["id"]) }
func taskName(t map[string]any) string { return firstNonEmptyString(t["name"], taskID(t)) }
func taskCommandID(t map[string]any) string {
	if cid := stringField(t, "commandId"); cid != "" {
		return cid
	}
	id, _, _ := strings.Cut(taskID(t), "-")
	return id
}
func taskParams(t map[string]any) map[string]any { return mapField(t, "params") }
func mapField(s map[string]any, k string) map[string]any {
	if s == nil {
		return nil
	}
	return jsval.Record(s[k])
}
func stringField(s map[string]any, k string) string {
	if s == nil {
		return ""
	}
	return jsval.Text(s[k])
}
func boolField(s map[string]any, k string) bool {
	if s == nil {
		return false
	}
	b, _ := s[k].(bool)
	return b
}
func numberField(s map[string]any, k string) (float64, bool) {
	if s == nil {
		return 0, false
	}
	return configuredNumber(s[k])
}
func configuredNumber(v any) (float64, bool) {
	if s, ok := v.(string); ok && strings.TrimSpace(s) == "" {
		return 0, false
	}
	return jsval.FiniteNumber(v)
}
func isFalse(v any) bool { b, ok := v.(bool); return ok && !b }
func firstNonEmptyString(vals ...any) string {
	for _, v := range vals {
		if s, ok := jsval.TextOK(v); ok && s != "" {
			return s
		}
	}
	return ""
}
func copyMap(s map[string]any) map[string]any {
	if s == nil {
		return map[string]any{}
	}
	return maps.Clone(s)
}
func isoMillis(ms int64) string {
	if ms == 0 {
		return ""
	}
	return timefmt.FormatMillis(time.UnixMilli(ms))
}

func resultOutput(res domainrun.DTO) (string, string) {
	if res.Result == nil {
		return "", ""
	}
	rec, ok := res.Result.(map[string]any)
	if !ok {
		b, err := json.Marshal(res.Result)
		if err != nil || json.Unmarshal(b, &rec) != nil {
			return "", ""
		}
	}
	return stringField(rec, "stdout"), stringField(rec, "stderr")
}

func errorOutput(err error) (string, string) {
	if appErr, ok := apperrors.As(err); ok && appErr.Details != nil {
		return jsval.StringOrNullish(appErr.Details["stdout"]), jsval.StringOrNullish(appErr.Details["stderr"])
	}
	return "", ""
}
