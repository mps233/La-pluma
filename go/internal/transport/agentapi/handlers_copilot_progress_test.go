package agentapi

import (
	"encoding/json"
	"testing"

	runapp "github.com/mps233/la-pluma/go/internal/app/agentrun"
	"github.com/mps233/la-pluma/go/internal/app/copilot"
	domainrun "github.com/mps233/la-pluma/go/internal/domain/agentrun"
)

func runJSON(t *testing.T, application interface {
	Get(runID string) (domainrun.DTO, bool)
}, runID string) map[string]any {
	t.Helper()
	run, ok := application.Get(runID)
	if !ok {
		t.Fatalf("run %s missing", runID)
	}
	raw, err := json.Marshal(run)
	if err != nil {
		t.Fatal(err)
	}
	decoded := map[string]any{}
	if err := json.Unmarshal(raw, &decoded); err != nil {
		t.Fatal(err)
	}
	return decoded
}

func TestManualWaitingProgressIsProjectedOnRun(t *testing.T) {
	application, httpHandler := newTestHandler(t)
	handler, ok := httpHandler.(*Handler)
	if !ok {
		t.Fatalf("unexpected handler type %T", httpHandler)
	}

	scope, _, err := application.Runs.Open(runapp.Request{OperationID: "run_copilot_set_manual"})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := scope.Start(); err != nil {
		t.Fatal(err)
	}
	next := 1
	result := &copilot.ManualStepResult{
		RunID:               scope.RunID(),
		State:               copilot.ManualStateWaiting,
		SetID:               "56593",
		WaitingForNext:      true,
		NextItemIndex:       &next,
		SelectedItemIndexes: []int{0, 1, 2},
		TaskResults:         []any{map[string]any{"itemIndex": 0, "status": "success"}},
	}
	if err := scope.Settle(runapp.Outcome{Result: result}, nil); err != nil {
		t.Fatal(err)
	}

	handler.writeManualWaitingProgress(scope, result)

	run, ok := application.Runs.Get(scope.RunID())
	if !ok || run.State != domainrun.StatusWaiting {
		t.Fatalf("run = %+v", run)
	}
	decoded := runJSON(t, application.Runs, scope.RunID())
	progress, ok := decoded["progress"].(map[string]any)
	if !ok {
		t.Fatalf("progress = %#v", decoded["progress"])
	}
	if progress["setId"] != "56593" {
		t.Fatalf("setId = %#v", progress["setId"])
	}
	if progress["nextItemIndex"] != float64(1) {
		t.Fatalf("nextItemIndex = %#v", progress["nextItemIndex"])
	}
	indexes, ok := progress["selectedIndexes"].([]any)
	if !ok || len(indexes) != 3 {
		t.Fatalf("selectedIndexes = %#v", progress["selectedIndexes"])
	}
	taskResults, ok := decoded["taskResults"].([]any)
	if !ok || len(taskResults) != 1 {
		t.Fatalf("taskResults = %#v", decoded["taskResults"])
	}
}

func TestManualWaitingProgressIgnoresFinishedResult(t *testing.T) {
	application, httpHandler := newTestHandler(t)
	handler := httpHandler.(*Handler)

	scope, _, err := application.Runs.Open(runapp.Request{OperationID: "run_copilot_set_manual"})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := scope.Start(); err != nil {
		t.Fatal(err)
	}
	result := &copilot.ManualStepResult{
		RunID:          scope.RunID(),
		State:          copilot.ManualStateSucceeded,
		SetID:          "56593",
		WaitingForNext: false,
		Finished:       true,
		TaskResults:    []any{},
	}
	if err := scope.Settle(runapp.Outcome{Result: result, Finished: true}, nil); err != nil {
		t.Fatal(err)
	}

	handler.writeManualWaitingProgress(scope, result)

	run, _ := application.Runs.Get(scope.RunID())
	if run.Progress != nil {
		t.Fatalf("progress = %#v", run.Progress)
	}
}
