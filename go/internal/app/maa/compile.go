package maa

import (
	"encoding/json"
	"strconv"
	"strings"

	"github.com/mps233/la-pluma/go/internal/infra/maacore"
	apperrors "github.com/mps233/la-pluma/go/internal/util/errors"
)

type compiledBatch struct {
	Tasks            []maacore.TaskSpec
	Address          string
	ClientType       string
	LoadUserResource bool
}

func compileTaskFile(content map[string]any, fallbackAddress string, userResource bool) (compiledBatch, error) {
	rawTasks, ok := asAnyArray(content["tasks"])
	if !ok || len(rawTasks) == 0 {
		return compiledBatch{}, apperrors.Validation("AGENT_VALIDATION_TASK_CONFIG_INVALID", "taskConfig.tasks 不能为空", nil)
	}
	clientType, _ := content["client_type"].(string)
	clientType = strings.TrimSpace(clientType)

	specs := make([]maacore.TaskSpec, 0, len(rawTasks))
	for _, item := range rawTasks {
		rec, ok := item.(map[string]any)
		if !ok {
			return compiledBatch{}, apperrors.Validation("AGENT_VALIDATION_TASK_CONFIG_INVALID", "任务配置必须是对象", nil)
		}
		typ, _ := rec["type"].(string)
		typ = strings.TrimSpace(typ)
		if typ == "" {
			return compiledBatch{}, apperrors.Validation("AGENT_VALIDATION_TASK_CONFIG_INVALID", "任务 type 不能为空", nil)
		}
		if strings.EqualFold(typ, "ReclamationAlgorithm") {
			typ = "Reclamation"
		}
		params := map[string]any{}
		if rawParams, ok := rec["params"].(map[string]any); ok {
			for k, v := range rawParams {
				params[k] = v
			}
		}
		if ct, ok := params["client_type"].(string); ok && strings.TrimSpace(ct) != "" && clientType == "" {
			clientType = strings.TrimSpace(ct)
		}
		if clientType != "" {
			if typ == "StartUp" || typ == "CloseDown" || typ == "Fight" {
				if _, exists := params["client_type"]; !exists {
					params["client_type"] = clientType
				}
			}
		}
		// Normalize custom task params (`task_names` -> MaaCore `Custom` params).
		encoded, err := json.Marshal(params)
		if err != nil {
			return compiledBatch{}, apperrors.Validation("AGENT_VALIDATION_TASK_CONFIG_INVALID", "任务参数序列化失败: "+err.Error(), nil)
		}
		specs = append(specs, maacore.TaskSpec{Type: typ, Params: encoded})
	}
	return compiledBatch{
		Tasks:            specs,
		Address:          strings.TrimSpace(fallbackAddress),
		ClientType:       clientType,
		LoadUserResource: userResource,
	}, nil
}

// compileCommandRequest translates semantic commands (startup, closedown, fight,
// recruit, infrast, mall, award, depot, operbox, roguelike, reclamation, copilot, etc.)
// directly into native MaaCore TaskSpecs without invoking maa-cli.
func compileCommandRequest(command string, args []string) (compiledBatch, error) {
	cmd := strings.ToLower(strings.TrimSpace(command))
	if cmd == "" {
		return compiledBatch{}, apperrors.Validation("MAA_COMMAND_REQUIRED", "MAA 命令不能为空", nil)
	}

	var (
		addr         string
		clientType   string
		userResource bool
		positional   []string
		params       = map[string]any{}
	)

	nextVal := func(i *int, inline string) string {
		if inline != "" {
			return inline
		}
		if *i+1 < len(args) {
			*i++
			return args[*i]
		}
		return ""
	}
	splitOpt := func(arg string) (string, string) {
		if idx := strings.IndexByte(arg, '='); idx > 0 {
			return arg[:idx], arg[idx+1:]
		}
		return arg, ""
	}

	for i := 0; i < len(args); i++ {
		raw := args[i]
		if strings.HasPrefix(raw, "-D") && len(raw) > 2 {
			spec := raw[2:]
			if eq := strings.IndexByte(spec, '='); eq > 0 {
				itemID := strings.TrimSpace(spec[:eq])
				if cnt, err := strconv.Atoi(strings.TrimSpace(spec[eq+1:])); err == nil && itemID != "" {
					drops, _ := params["drops"].(map[string]any)
					if drops == nil {
						drops = map[string]any{}
						params["drops"] = drops
					}
					drops[itemID] = cnt
				}
			}
			continue
		}
		flag, inline := splitOpt(raw)
		switch flag {
		case "-a", "--addr":
			addr = strings.TrimSpace(nextVal(&i, inline))
		case "--client-type":
			clientType = strings.TrimSpace(nextVal(&i, inline))
		case "--user-resource":
			userResource = true
		case "--account-name":
			if v := strings.TrimSpace(nextVal(&i, inline)); v != "" {
				params["account_name"] = v
			}
		case "--times":
			if n, err := strconv.Atoi(strings.TrimSpace(nextVal(&i, inline))); err == nil {
				params["times"] = n
			}
		case "-m", "--medicine":
			if n, err := strconv.Atoi(strings.TrimSpace(nextVal(&i, inline))); err == nil {
				params["medicine"] = n
			}
		case "--expiring-medicine":
			if n, err := strconv.Atoi(strings.TrimSpace(nextVal(&i, inline))); err == nil {
				params["expiring_medicine"] = n
			}
		case "--stone":
			if n, err := strconv.Atoi(strings.TrimSpace(nextVal(&i, inline))); err == nil {
				params["stone"] = n
			}
		case "--series":
			if n, err := strconv.Atoi(strings.TrimSpace(nextVal(&i, inline))); err == nil {
				params["series"] = n
			}
		case "--dr-grandet":
			params["DrGrandet"] = true
		case "--report-to-penguin":
			params["report_to_penguin"] = true
		case "--penguin-id":
			if v := strings.TrimSpace(nextVal(&i, inline)); v != "" {
				params["penguin_id"] = v
			}
		case "--report-to-yituliu":
			params["report_to_yituliu"] = true
		case "--yituliu-id":
			if v := strings.TrimSpace(nextVal(&i, inline)); v != "" {
				params["yituliu_id"] = v
			}
		case "--raid":
			v := strings.ToLower(strings.TrimSpace(nextVal(&i, inline)))
			switch v {
			case "raid", "both", "normal":
				params["_raid_mode"] = v
			default:
				params["_raid_mode"] = "normal"
			}
		case "--loop-times":
			if n, err := strconv.Atoi(strings.TrimSpace(nextVal(&i, inline))); err == nil && n > 0 {
				params["loop_times"] = n
			}
		case "--formation":
			params["formation"] = true
		case "--no-formation":
			params["formation"] = false
		case "--formation-index":
			if n, err := strconv.Atoi(strings.TrimSpace(nextVal(&i, inline))); err == nil {
				params["formation_index"] = n
			}
		case "--add-trust":
			params["add_trust"] = true
		case "--ignore-requirements":
			params["ignore_requirements"] = true
		case "--use-sanity-potion":
			params["use_sanity_potion"] = true
		case "--support-unit-usage":
			if n, err := strconv.Atoi(strings.TrimSpace(nextVal(&i, inline))); err == nil {
				params["support_unit_usage"] = n
			}
		case "--support-unit-name":
			if v := strings.TrimSpace(nextVal(&i, inline)); v != "" {
				params["support_unit_name"] = v
			}
		case "-p", "--profile", "--batch":
			// Ignored in native MaaCore mode.
			_ = nextVal(&i, inline)
		default:
			if !strings.HasPrefix(raw, "-") {
				positional = append(positional, raw)
			}
		}
	}

	var taskType string
	switch cmd {
	case "startup":
		taskType = "StartUp"
		if clientType == "" && len(positional) > 0 {
			clientType = positional[0]
		}
		if clientType != "" {
			params["client_type"] = clientType
		}
		if _, ok := params["start_game_enabled"]; !ok {
			params["start_game_enabled"] = true
		}
	case "closedown":
		taskType = "CloseDown"
		if clientType == "" && len(positional) > 0 {
			clientType = positional[0]
		}
		if clientType != "" {
			params["client_type"] = clientType
		}
	case "fight":
		taskType = "Fight"
		if len(positional) > 0 {
			params["stage"] = positional[0]
		}
		if clientType != "" {
			params["client_type"] = clientType
		}
	case "recruit":
		taskType = "Recruit"
	case "infrast":
		taskType = "Infrast"
	case "mall":
		taskType = "Mall"
	case "award":
		taskType = "Award"
	case "depot":
		taskType = "Depot"
	case "operbox":
		taskType = "OperBox"
	case "roguelike":
		taskType = "Roguelike"
	case "reclamation", "reclamationalgorithm":
		taskType = "Reclamation"
	case "copilot", "ssscopilot", "paradoxcopilot":
		switch cmd {
		case "copilot":
			taskType = "Copilot"
		case "ssscopilot":
			taskType = "SSSCopilot"
		case "paradoxcopilot":
			taskType = "ParadoxCopilot"
		}
		targets := positional
		if len(targets) == 0 {
			targets = []string{""}
		}
		raidMode, _ := params["_raid_mode"].(string)
		delete(params, "_raid_mode")
		modes := []string{raidMode}
		if cmd == "copilot" && raidMode == "both" {
			modes = []string{"normal", "raid"}
		}
		specs := make([]maacore.TaskSpec, 0, len(targets)*len(modes))
		for _, target := range targets {
			for _, m := range modes {
				p := map[string]any{}
				for k, v := range params {
					p[k] = v
				}
				if target != "" {
					p["filename"] = target
				}
				if m != "" {
					p["_raid_mode"] = m
				}
				raw, err := json.Marshal(p)
				if err != nil {
					return compiledBatch{}, err
				}
				specs = append(specs, maacore.TaskSpec{Type: taskType, Params: raw})
			}
		}
		return compiledBatch{
			Tasks:            specs,
			Address:          addr,
			ClientType:       clientType,
			LoadUserResource: userResource,
		}, nil
	default:
		return compiledBatch{}, apperrors.Validation("MAA_COMMAND_UNSUPPORTED", "不支持的 MAA 任务命令: "+command, map[string]any{"command": command})
	}

	rawParams, err := json.Marshal(params)
	if err != nil {
		return compiledBatch{}, err
	}
	return compiledBatch{
		Tasks:            []maacore.TaskSpec{{Type: taskType, Params: rawParams}},
		Address:          addr,
		ClientType:       clientType,
		LoadUserResource: userResource,
	}, nil
}
