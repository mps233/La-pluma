package app

import (
	"context"
	"path/filepath"

	"github.com/mps233/la-pluma/go/internal/config"
)

// taskCallbacks reads the MaaCore callback window one recruit, infrast or mall
// task produced. maa-cli only prints a coarse completion line for those tasks,
// so the scheduler takes their counts from these callbacks.
type taskCallbacks struct {
	logPath string
}

func newTaskCallbacks(paths config.Paths) taskCallbacks {
	return taskCallbacks{logPath: filepath.Join(paths.MaaStateDir, "debug", "asst.log")}
}

func (c taskCallbacks) Checkpoint(ctx context.Context) string {
	return activityNavigationLog{path: c.logPath}.Checkpoint(ctx)
}

// Log returns the callback text written since checkpoint. The shared
// navigation reader caps one read at 4 MiB, which covers a long visit loop.
func (c taskCallbacks) Log(ctx context.Context, checkpoint string) string {
	return activityNavigationLog{path: c.logPath}.ReadSince(ctx, checkpoint)
}
