package app

import (
	"context"
	"path/filepath"

	"github.com/mps233/la-pluma/go/internal/app/copilot"
	"github.com/mps233/la-pluma/go/internal/config"
	"github.com/mps233/la-pluma/go/internal/infra/maa/logtail"
)

// battleLogTailLimit bounds each read. MaaCore appends many trace lines per
// second, but the latest battle counter and the current stage-load event are
// near the end of the file.
const battleLogTailLimit = 1024 * 1024

// copilotBattleSampler reads MaaCore's own battle counter OCR from asst.log.
// The checkpoint is the log size at task start, so a previous stage's final
// counter cannot leak into the next one.
type copilotBattleSampler struct {
	path string
}

func newCopilotBattleSampler(paths config.Paths) copilotBattleSampler {
	return copilotBattleSampler{path: filepath.Join(paths.MaaStateDir, "debug", "asst.log")}
}

func (s copilotBattleSampler) Checkpoint(context.Context) string {
	return logtail.Checkpoint(s.path)
}

func (s copilotBattleSampler) ReadLogSince(_ context.Context, checkpoint string) string {
	text, err := logtail.ReadTailSince(s.path, checkpoint, battleLogTailLimit)
	if err != nil {
		return ""
	}
	return text
}

func (s copilotBattleSampler) SampleBattleProgress(ctx context.Context, checkpoint string, expectedTotal *int) (*copilot.BattleProgress, error) {
	text := s.ReadLogSince(ctx, checkpoint)
	battle := copilot.ParseBattleProgress(text)
	if battle == nil {
		return nil, nil
	}
	if expectedTotal != nil && battle.Total != *expectedTotal {
		return nil, nil
	}
	return battle, nil
}
