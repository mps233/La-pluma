package customtools

import (
	"context"
	"errors"
	"math"
	"net/http"
	"os"
	"path/filepath"
	"reflect"
	"strconv"
	"strings"

	"github.com/mps233/la-pluma/go/internal/config"
	domainrun "github.com/mps233/la-pluma/go/internal/domain/agentrun"
	apperrors "github.com/mps233/la-pluma/go/internal/util/errors"
	"github.com/mps233/la-pluma/go/internal/util/jsonstore"
	"github.com/mps233/la-pluma/go/internal/util/jsval"
)

type Definition struct {
	ID          string   `json:"id"`
	Name        string   `json:"name"`
	Description string   `json:"description"`
	TaskNames   []string `json:"taskNames"`
	ParamsKey   string   `json:"paramsKey,omitempty"`
	Sequential  bool     `json:"sequential,omitempty"`
}
type Tool struct {
	ID             string  `json:"id"`
	Name           string  `json:"name"`
	Description    string  `json:"description"`
	RequiresParams bool    `json:"requiresParams"`
	ParamsKey      *string `json:"paramsKey"`
}
type Executor interface {
	RunTask(ctx context.Context, taskConfig map[string]any, wait bool) (domainrun.DTO, error)
}

type IdempotentExecutor interface {
	RunTaskWithOptions(ctx context.Context, taskConfig map[string]any, wait bool, idempotencyKey *string, operationID, address string) (domainrun.DTO, bool, error)
}

type RunOptions struct {
	IdempotencyKey *string
	Address        string
}
type Options struct {
	Paths    config.Paths
	Executor Executor
}
type Service struct {
	paths    config.Paths
	executor Executor
}

func New(paths config.Paths, executor Executor) *Service {
	return &Service{paths: paths, executor: executor}
}
func NewWithOptions(o Options) *Service { return &Service{paths: o.Paths, executor: o.Executor} }

func builtinDefinitions() []Definition {
	return []Definition{
		{ID: "pixel-paint", Name: "像素画填色", Description: "按 24×24 点阵和色板序号自动填色。", TaskNames: []string{"MiniGame@PixelPaint@Begin"}, ParamsKey: "pixel_paint"},
		{ID: "auto-raise-potential", Name: "自动提升潜能", Description: "从干员列表自动提升带提示标记的干员潜能。", TaskNames: []string{"MiniGame@AutoRaisePotential@Begin"}, ParamsKey: "auto_raise_potential"},
		{ID: "material-synthesis", Name: "缺口材料合成", Description: "从缺少材料的弹窗进入加工站，递归合成下级材料。", TaskNames: []string{"MiniGame@MaterialSynthesis@Begin"}},
		{ID: "cursed-relic", Name: "刷傀影维多利亚皇冠", Description: "反复开始傀影肉鸽探索，刷到维多利亚王冠后停止。", TaskNames: []string{"MiniGame@CursedRelic@Begin"}},
		{ID: "event-shop-blacklist", Name: "活动商店兑换", Description: "自动购买活动商店商品，可配置不购买的商品名。", TaskNames: []string{"SS@Store@Begin"}, ParamsKey: "event_shop"},
		{ID: "green-ticket-store", Name: "绿票商店兑换", Description: "自动购买凭证交易所绿票商店（资质凭证区）商品。", TaskNames: []string{"GreenTicket@Store@Begin"}},
		{ID: "yellow-ticket-store", Name: "黄票商店兑换", Description: "自动兑换高级凭证区寻访凭证与模组数据块（可独立勾选，支持顺序连购）。", TaskNames: []string{"YellowTicket@Store@Begin"}, ParamsKey: "yellow_ticket_store"},
		{ID: "red-ticket-store", Name: "红票商店兑换", Description: "自动兑换采购凭证区模组数据块（需 MaaCore v6.24.0+）。", TaskNames: []string{"RedTicket@Store@Begin"}},
		{ID: "stronghold-protocol", Name: "卫戍协议", Description: "自动刷取卫戍协议第 3 期「规程」等级分或金色/彩色策略角标。", TaskNames: []string{"StrongholdProtocol"}, ParamsKey: "stronghold_protocol"},
	}
}

func (s *Service) definitions() ([]Definition, error) {
	merged := builtinDefinitions()
	custom, err := loadCustomDefinitions(s.paths.DataDir)
	if err != nil {
		return nil, err
	}
	pos := make(map[string]int, len(merged))
	for i := range merged {
		pos[merged[i].ID] = i
	}
	for _, d := range custom {
		if i, ok := pos[d.ID]; ok {
			merged[i] = d
		} else {
			pos[d.ID] = len(merged)
			merged = append(merged, d)
		}
	}
	return merged, nil
}

const customToolsDir = "custom-tools"

func loadCustomDefinitions(dataDir string) ([]Definition, error) {
	dir := filepath.Join(dataDir, customToolsDir)
	entries, err := os.ReadDir(dir)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return nil, nil
		}
		return nil, apperrors.WithStatus("AGENT_CUSTOM_TOOL_DEFINITIONS_FAILED", "自定义工具目录读取失败", http.StatusInternalServerError, true, map[string]any{"path": dir, "error": err.Error()})
	}
	var defs []Definition
	for _, e := range entries {
		name := e.Name()
		if e.IsDir() || strings.HasPrefix(name, ".") || !strings.EqualFold(filepath.Ext(name), ".json") {
			continue
		}
		val, err := jsonstore.Read(filepath.Join(dir, name), nil)
		if err != nil {
			return nil, defErr(name, "JSON 解析失败: "+err.Error())
		}
		parsed, reason := parseDefinitionDocument(val, strings.TrimSuffix(name, filepath.Ext(name)))
		if reason != "" {
			return nil, defErr(name, reason)
		}
		defs = append(defs, parsed...)
	}
	return defs, nil
}

func defErr(file, reason string) *apperrors.Error {
	return apperrors.WithStatus("AGENT_CUSTOM_TOOL_DEFINITION_INVALID", "自定义工具定义不合法: "+reason, http.StatusInternalServerError, false, map[string]any{"file": file, "reason": reason})
}

func parseDefinitionDocument(val any, fallbackID string) ([]Definition, string) {
	switch t := val.(type) {
	case []any:
		return parseDefinitionList(t, "")
	case map[string]any:
		if rawTools, ok := t["tools"]; ok {
			items, ok := toSlice(rawTools)
			if !ok {
				return nil, "tools 必须是数组"
			}
			return parseDefinitionList(items, "")
		}
		d, reason := parseDefinition(t, fallbackID)
		if reason != "" {
			return nil, reason
		}
		return []Definition{d}, ""
	default:
		return nil, "定义必须是对象或数组"
	}
}

func parseDefinitionList(items []any, fallbackID string) ([]Definition, string) {
	defs := make([]Definition, 0, len(items))
	for i, item := range items {
		rec, ok := toRecord(item)
		if !ok {
			return nil, "第 " + strconv.Itoa(i+1) + " 个定义必须是对象"
		}
		d, reason := parseDefinition(rec, fallbackID)
		if reason != "" {
			return nil, "第 " + strconv.Itoa(i+1) + " 个定义: " + reason
		}
		defs = append(defs, d)
	}
	if len(defs) == 0 {
		return nil, "至少需要一个定义"
	}
	return defs, ""
}

func parseDefinition(rec map[string]any, fallbackID string) (Definition, string) {
	d := Definition{
		ID:          strings.TrimSpace(jsval.Text(rec["id"])),
		Name:        strings.TrimSpace(jsval.Text(rec["name"])),
		Description: strings.TrimSpace(jsval.Text(rec["description"])),
	}
	if d.ID == "" {
		d.ID = fallbackID
	}
	if d.ID == "" {
		return d, "缺少 id"
	}
	if d.Name == "" {
		d.Name = d.ID
	}
	rawNames, ok := firstKey(rec, "taskNames", "task_names")
	items, sliceOK := toSlice(rawNames)
	if !ok || !sliceOK || len(items) == 0 {
		return d, "taskNames 必须是非空字符串数组"
	}
	for _, it := range items {
		s, ok := it.(string)
		if s = strings.TrimSpace(s); !ok || s == "" {
			return d, "taskNames 必须是非空字符串数组"
		}
		d.TaskNames = append(d.TaskNames, s)
	}
	if rawPK, ok := firstKey(rec, "paramsKey", "params_key"); ok && rawPK != nil {
		s, ok := rawPK.(string)
		if !ok {
			return d, "paramsKey 必须是字符串"
		}
		d.ParamsKey = strings.TrimSpace(s)
	}
	if rawSeq, ok := firstKey(rec, "sequential"); ok && rawSeq != nil {
		d.Sequential = jsval.Truthy(rawSeq)
	}
	return d, ""
}

func (s *Service) ListTools() ([]Tool, error) {
	defs, err := s.definitions()
	if err != nil {
		return nil, err
	}
	tools := make([]Tool, len(defs))
	for i, d := range defs {
		tools[i] = Tool{ID: d.ID, Name: d.Name, Description: d.Description, RequiresParams: d.ParamsKey != ""}
		if d.ParamsKey != "" {
			k := d.ParamsKey
			tools[i].ParamsKey = &k
		}
	}
	return tools, nil
}

func (s *Service) BuildTaskConfig(toolID string, input any) (map[string]any, error) {
	defs, err := s.definitions()
	if err != nil {
		return nil, err
	}
	trimmed := strings.TrimSpace(toolID)
	var def *Definition
	allowed := make([]string, len(defs))
	for i := range defs {
		allowed[i] = defs[i].ID
		if def == nil && defs[i].ID == trimmed {
			def = &defs[i]
		}
	}
	if def == nil {
		return nil, apperrors.WithStatus("AGENT_CUSTOM_TOOL_NOT_FOUND", "未找到自定义工具: "+toolID, http.StatusNotFound, false, map[string]any{"toolId": toolID, "allowed": allowed})
	}
	src, _ := toRecord(input)
	if src == nil {
		src = map[string]any{}
	}
	if def.ID == "stronghold-protocol" {
		norm, err := normalizeStrongholdProtocol(src)
		if err != nil {
			return nil, err
		}
		return map[string]any{"name": def.Name, "type": "StrongholdProtocol", "params": norm}, nil
	}
	params := map[string]any{"task_names": append([]string(nil), def.TaskNames...)}
	if def.Sequential || jsval.Truthy(src["sequential"]) {
		params["sequential"] = true
	}
	switch def.ID {
	case "pixel-paint":
		norm, err := normalizePixelPaint(src)
		if err != nil {
			return nil, err
		}
		params["pixel_paint"] = norm
	case "auto-raise-potential":
		params["auto_raise_potential"] = map[string]any{"use_normal_token": jsval.Truthy(src["use_normal_token"])}
	case "event-shop-blacklist":
		norm, err := normalizeBlacklist(src)
		if err != nil {
			return nil, err
		}
		params["event_shop"] = norm
	case "yellow-ticket-store":
		taskNames, sequential, err := normalizeYellowTicketStore(src)
		if err != nil {
			return nil, err
		}
		params["task_names"] = taskNames
		if sequential {
			params["sequential"] = true
		}
	default:
		if def.ParamsKey != "" {
			params[def.ParamsKey] = cloneRecord(src)
		}
	}
	return map[string]any{"name": def.Name, "type": "Custom", "params": params}, nil
}

func (s *Service) Plan(toolID string, params any) (map[string]any, error) {
	cfg, err := s.BuildTaskConfig(toolID, params)
	if err != nil {
		return nil, err
	}
	return map[string]any{"action": "run-custom-tool", "toolId": toolID, "taskConfig": cfg}, nil
}

func (s *Service) Run(ctx context.Context, toolID string, params any, wait bool) (domainrun.DTO, error) {
	run, _, err := s.RunWithOptions(ctx, toolID, params, wait, RunOptions{})
	return run, err
}

func (s *Service) RunWithOptions(ctx context.Context, toolID string, params any, wait bool, opts RunOptions) (domainrun.DTO, bool, error) {
	cfg, err := s.BuildTaskConfig(toolID, params)
	if err != nil {
		return domainrun.DTO{}, false, err
	}
	if s.executor == nil {
		return domainrun.DTO{}, false, apperrors.WithStatus("AGENT_CUSTOM_TOOL_EXECUTOR_UNAVAILABLE", "自定义工具执行器不可用", http.StatusServiceUnavailable, true, map[string]any{"toolId": strings.TrimSpace(toolID)})
	}
	if ie, ok := s.executor.(IdempotentExecutor); ok {
		return ie.RunTaskWithOptions(ctx, cfg, wait, opts.IdempotencyKey, "run_custom_tool", opts.Address)
	}
	run, err := s.executor.RunTask(ctx, cfg, wait)
	return run, false, err
}

func invalidParamsError(toolID, reason string) *apperrors.Error {
	return apperrors.WithStatus("AGENT_CUSTOM_TOOL_PARAMS_INVALID", "工具参数不合法: "+reason, http.StatusBadRequest, false, map[string]any{"toolId": toolID, "reason": reason})
}

func normalizePixelPaint(src map[string]any) (map[string]any, error) {
	const id = "pixel-paint"
	groups, ok := toSlice(src["groups"])
	if !ok || len(groups) == 0 {
		return nil, invalidParamsError(id, "pixel_paint.groups 必须是非空数组")
	}
	normGroups := make([]any, 0, len(groups))
	for i, rg := range groups {
		g, _ := toRecord(rg)
		color, cok := integerValue(g["color"])
		if _, has := g["color"]; !has || !cok || color < 0 || color > 39 {
			return nil, invalidParamsError(id, "第 "+strconv.Itoa(i+1)+" 组的 color 必须是 0-39 的整数")
		}
		pts, pok := toSlice(g["points"])
		if !pok || len(pts) == 0 {
			return nil, invalidParamsError(id, "第 "+strconv.Itoa(i+1)+" 组的 points 必须是非空数组")
		}
		normPts := make([]any, 0, len(pts))
		for _, rp := range pts {
			vals, ok := toSlice(rp)
			if !ok || len(vals) != 2 {
				return nil, invalidParamsError(id, "points 的每一项必须是 [x, y]")
			}
			x, xok := integerValue(vals[0])
			y, yok := integerValue(vals[1])
			if !xok || !yok || x < 0 || x > 23 || y < 0 || y > 23 {
				return nil, invalidParamsError(id, "points 坐标必须是 0-23 的整数")
			}
			normPts = append(normPts, []any{x, y})
		}
		normGroups = append(normGroups, map[string]any{"color": color, "points": normPts})
	}
	res := map[string]any{"groups": normGroups}
	if swipe, ok := src["swipe"]; ok {
		res["swipe"] = jsval.Truthy(swipe)
	}
	if rawDelay, ok := src["grid_delay"]; ok {
		delay, dok := integerValue(rawDelay)
		if !dok || delay < 0 || delay > 1000 {
			return nil, invalidParamsError(id, "grid_delay 必须是 0-1000 的整数")
		}
		res["grid_delay"] = delay
	}
	return res, nil
}

func normalizeBlacklist(src map[string]any) (map[string]any, error) {
	raw, ok := src["blacklist"]
	if !ok {
		raw = []any{}
	}
	items, ok := toSlice(raw)
	if !ok {
		return nil, invalidParamsError("event-shop-blacklist", "event_shop.blacklist 必须是字符串数组")
	}
	seen, list := map[string]struct{}{}, make([]string, 0, len(items))
	for _, it := range items {
		name, ok := it.(string)
		if !ok {
			return nil, invalidParamsError("event-shop-blacklist", "event_shop.blacklist 必须是字符串数组")
		}
		if name = strings.TrimSpace(name); name == "" {
			continue
		}
		if _, dup := seen[name]; !dup {
			seen[name] = struct{}{}
			list = append(list, name)
			if len(list) == 100 {
				break
			}
		}
	}
	return map[string]any{"blacklist": list}, nil
}

func normalizeYellowTicketStore(src map[string]any) ([]string, bool, error) {
	const id = "yellow-ticket-store"
	_, hasHH := src["headhunting_permit"]
	_, hasMod := src["module_data_block"]
	buyHH := true
	buyMod := false
	if hasHH || hasMod {
		buyHH = jsval.Truthy(src["headhunting_permit"])
		buyMod = jsval.Truthy(src["module_data_block"])
	}
	var names []string
	if buyHH {
		names = append(names, "YellowTicket@Store@Begin")
	}
	if buyMod {
		names = append(names, "YellowTicketModuleDataBlock@Store@Begin")
	}
	if len(names) == 0 {
		return nil, false, invalidParamsError(id, "至少选择一项黄票商店兑换项目（寻访凭证或模组数据块）")
	}
	return names, len(names) > 1, nil
}

func normalizeStrongholdProtocol(src map[string]any) (map[string]any, error) {
	const id = "stronghold-protocol"
	mode := strings.ToLower(strings.TrimSpace(jsval.Text(src["mode"])))
	if mode == "" {
		mode = "badge"
	}
	if mode != "score" && mode != "badge" {
		return nil, invalidParamsError(id, "mode 必须是 score（刷分）或 badge（刷角标）")
	}
	res := map[string]any{
		"enable": true,
		"mode":   mode,
	}
	if mode == "badge" {
		theme := strings.TrimSpace(jsval.Text(src["theme"]))
		if theme == "" {
			theme = "Regulation"
		}
		target := 3
		if rawTarget, ok := src["target"]; ok && rawTarget != nil {
			v, vok := integerValue(rawTarget)
			if !vok || (v != 3 && v != 6) {
				return nil, invalidParamsError(id, "target 必须是 3（金色角标）或 6（彩色角标）")
			}
			target = v
		}
		runs := 60
		if rawRuns, ok := src["runs"]; ok && rawRuns != nil {
			v, vok := integerValue(rawRuns)
			if !vok || v < 1 || v > 999 {
				return nil, invalidParamsError(id, "runs 必须是 1-999 的整数")
			}
			runs = v
		}
		attempts := 0
		if rawAttempts, ok := src["attempts"]; ok && rawAttempts != nil {
			v, vok := integerValue(rawAttempts)
			if !vok || v < 0 || v > 999 {
				return nil, invalidParamsError(id, "attempts 必须是 0-999 的整数")
			}
			attempts = v
		}
		res["theme"] = theme
		res["target"] = target
		res["runs"] = runs
		res["attempts"] = attempts
	}
	return res, nil
}

func firstKey(rec map[string]any, keys ...string) (any, bool) {
	for _, k := range keys {
		if v, ok := rec[k]; ok {
			return v, true
		}
	}
	return nil, false
}

func toRecord(v any) (map[string]any, bool) {
	if v == nil {
		return nil, false
	}
	if r, ok := v.(map[string]any); ok {
		return r, true
	}
	rv := reflect.ValueOf(v)
	if rv.Kind() != reflect.Map || rv.Type().Key().Kind() != reflect.String {
		return nil, false
	}
	out := make(map[string]any, rv.Len())
	for iter := rv.MapRange(); iter.Next(); {
		out[iter.Key().String()] = iter.Value().Interface()
	}
	return out, true
}

func toSlice(v any) ([]any, bool) {
	if v == nil {
		return nil, false
	}
	if s, ok := v.([]any); ok {
		return s, true
	}
	rv := reflect.ValueOf(v)
	if rv.Kind() != reflect.Slice && rv.Kind() != reflect.Array {
		return nil, false
	}
	out := make([]any, rv.Len())
	for i := range out {
		out[i] = rv.Index(i).Interface()
	}
	return out, true
}

func integerValue(v any) (int, bool) {
	n, ok := jsval.FiniteNumberOrNull(v)
	return int(n), ok && math.Trunc(n) == n && n >= -1e15 && n <= 1e15
}

func cloneRecord(src map[string]any) map[string]any {
	cp := make(map[string]any, len(src))
	for k, v := range src {
		cp[k] = v
	}
	return cp
}
