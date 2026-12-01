package maa

import (
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
)

// copilotURIPattern matches a single PRTS copilot URI. Set URIs (prts://s<id>)
// are excluded on purpose: their member ids are only known after fetching the
// set, so the caller invalidates those explicitly.
var copilotURIPattern = regexp.MustCompile(`(?i)^prts://([1-9][0-9]*)$`)

// CopilotIDsFromArgs extracts numeric PRTS copilot ids from `maa copilot`
// arguments. Unknown keys and set URIs are ignored.
func CopilotIDsFromArgs(args []string) []int {
	ids := make([]int, 0, len(args))
	seen := make(map[int]struct{}, len(args))
	for _, arg := range args {
		match := copilotURIPattern.FindStringSubmatch(strings.TrimSpace(arg))
		if match == nil {
			continue
		}
		id, err := strconv.Atoi(match[1])
		if err != nil || id <= 0 {
			continue
		}
		if _, exists := seen[id]; exists {
			continue
		}
		seen[id] = struct{}{}
		ids = append(ids, id)
	}
	return ids
}

// InvalidateCopilotCache removes maa-cli's downloaded copies of the given
// copilot ids. maa-cli replays <cache>/copilot/<id>.json without checking the
// remote content, so a copilot that was edited on PRTS would otherwise run its
// old formation. Missing files and an empty cache directory are no-ops.
func InvalidateCopilotCache(cacheDir string, ids []int) int {
	cacheDir = strings.TrimSpace(cacheDir)
	if cacheDir == "" || len(ids) == 0 {
		return 0
	}
	removed := 0
	seen := make(map[int]struct{}, len(ids))
	for _, id := range ids {
		if id <= 0 {
			continue
		}
		if _, exists := seen[id]; exists {
			continue
		}
		seen[id] = struct{}{}
		path := filepath.Join(cacheDir, "copilot", fmt.Sprintf("%d.json", id))
		if err := os.Remove(path); err == nil {
			removed++
		}
	}
	return removed
}
