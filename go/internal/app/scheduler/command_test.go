package scheduler

import "testing"

func TestBuildScheduledTaskCommandInfersTaskTypeFromCommandID(t *testing.T) {
	cases := []struct {
		commandID string
		taskType  string
	}{
		{"infrast", "Infrast"},
		{"recruit", "Recruit"},
		{"mall", "Mall"},
		{"award", "Award"},
		{"depot", "Depot"},
	}

	for _, tc := range cases {
		t.Run(tc.commandID, func(t *testing.T) {
			task := map[string]any{
				"id":        tc.commandID + "-1",
				"commandId": tc.commandID,
				"name":      tc.commandID,
				"enabled":   true,
				"params":    map[string]any{"clientType": "Official"},
			}
			spec, err := BuildScheduledTaskCommand(task, ConnectionDefaults{})
			if err != nil {
				t.Fatalf("build: %v", err)
			}
			// Without a task type this used to become "maa infrast", which
			// maa-cli rejects with a usage error (exit code 2).
			if spec.Command != "run" || spec.TaskConfig == nil {
				t.Fatalf("spec = %+v", spec)
			}
			if spec.TaskConfig["type"] != tc.taskType {
				t.Fatalf("task type = %+v, want %s", spec.TaskConfig["type"], tc.taskType)
			}
		})
	}
}

func TestBuildScheduledTaskCommandInfersTaskTypeFromTaskID(t *testing.T) {
	task := map[string]any{
		"id":      "recruit-1794107218042",
		"enabled": true,
		"params":  map[string]any{},
	}
	spec, err := BuildScheduledTaskCommand(task, ConnectionDefaults{})
	if err != nil {
		t.Fatalf("build: %v", err)
	}
	if spec.Command != "run" || spec.TaskConfig == nil || spec.TaskConfig["type"] != "Recruit" {
		t.Fatalf("spec = %+v", spec)
	}
}

func TestBuildScheduledTaskCommandPrefersExplicitTaskType(t *testing.T) {
	task := map[string]any{
		"id":        "custom-1",
		"commandId": "infrast",
		"taskType":  "Custom",
		"enabled":   true,
		"params":    map[string]any{},
	}
	spec, err := BuildScheduledTaskCommand(task, ConnectionDefaults{})
	if err != nil {
		t.Fatalf("build: %v", err)
	}
	if spec.TaskConfig == nil || spec.TaskConfig["type"] != "Custom" {
		t.Fatalf("spec = %+v", spec)
	}
}

func TestBuildScheduledTaskCommandSwitchTheme(t *testing.T) {
	task := map[string]any{
		"id":        "switchtheme-1",
		"commandId": "switchtheme",
		"name":      "切换主题",
		"enabled":   true,
		"params":    map[string]any{"themes": "日间，夜间, 银凇"},
	}
	spec, err := BuildScheduledTaskCommand(task, ConnectionDefaults{})
	if err != nil {
		t.Fatalf("build: %v", err)
	}
	if spec.Command != "run" || spec.TaskConfig == nil || spec.TaskConfig["type"] != "SwitchTheme" {
		t.Fatalf("spec = %+v", spec)
	}
	params, ok := spec.TaskConfig["params"].(map[string]any)
	if !ok {
		t.Fatalf("params = %#v", spec.TaskConfig["params"])
	}
	if params["enable"] != true {
		t.Fatalf("enable = %#v, want true", params["enable"])
	}
	themes, ok := params["themes"].([]string)
	if !ok || len(themes) != 3 || themes[0] != "日间" || themes[1] != "夜间" || themes[2] != "银凇" {
		t.Fatalf("themes = %#v", params["themes"])
	}
}
