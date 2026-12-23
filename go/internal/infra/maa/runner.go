package maa

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode"

	"github.com/mps233/la-pluma/go/internal/infra/process"
	apperrors "github.com/mps233/la-pluma/go/internal/util/errors"
)

const (
	defaultGrace       = 3 * time.Second
	maxStdoutBytes     = 5 * 1024 * 1024
	maxStderrBytes     = 1024 * 1024
	maxLineChars       = 4000
	maxFailureLogBytes = 512 * 1024
	failedOperMarker   = "parse_groups | Failed to parse oper"
)

var (
	copilotURIPattern       = regexp.MustCompile(`(?i)^prts://([1-9][0-9]*)$`)
	operEliteFailurePattern = regexp.MustCompile(`(?i)parse_oper_usage\s*\|\s*Oper (.+?)\s+has higher elite requirement:\s*(\d+)\s*,\s*but elite requirement is set to\s*(\d+)`)
)

type Runner struct {
	mu      sync.Mutex
	path    string
	logPath string
	current *Task
}
type ExecOptions struct {
	TaskName string
	Wait     bool
	Dir      string
	Env      []string
	OnLine   func(stream, line string)
}
type Result struct {
	ExitCode int
	Stdout   string
	Stderr   string
	Stopped  bool
	Err      error
	Duration time.Duration
}
type Task struct {
	name        string
	process     *process.Process
	logOffset   int64
	startedAt   time.Time
	done        chan struct{}
	mu          sync.Mutex
	result      Result
	stopped     bool
	ctxErr      error
	terminating bool
}

func New(path string) *Runner { return &Runner{path: path} }
func (r *Runner) Path() string {
	r.mu.Lock()
	defer r.mu.Unlock()
	return r.path
}
func (r *Runner) SetPath(path string) { r.mu.Lock(); r.path = path; r.mu.Unlock() }
func (r *Runner) SetLogPath(path string) {
	r.mu.Lock()
	r.logPath = strings.TrimSpace(path)
	r.mu.Unlock()
}

func (r *Runner) Exec(ctx context.Context, command string, args []string, opts ExecOptions) (*Task, error) {
	r.mu.Lock()
	exe := r.path
	if strings.TrimSpace(exe) == "" {
		r.mu.Unlock()
		return nil, apperrors.WithStatus("MAA_CLI_NOT_FOUND", "MAA CLI 路径为空", 503, false, nil)
	}
	if r.current != nil && r.current.Running() {
		cur := r.current
		r.mu.Unlock()
		return nil, apperrors.WithStatus("MAA_TASK_BUSY", "MAA 正在执行："+cur.name, 409, true, map[string]any{"taskName": cur.name})
	}
	r.mu.Unlock()

	if err := ctx.Err(); err != nil {
		if errors.Is(err, context.DeadlineExceeded) {
			return nil, taskTimeoutError(opts.TaskName, -1, 0, "", "")
		}
		return nil, err
	}
	stdout, stderr := &boundedBuffer{limit: maxStdoutBytes}, &boundedBuffer{limit: maxStderrBytes}
	stdoutLog, stderrLog := &lineWriter{stream: "stdout", onLine: opts.OnLine}, &lineWriter{stream: "stderr", onLine: opts.OnLine}
	logOffset := r.failureLogOffset()
	env := opts.Env
	if env == nil {
		env = os.Environ()
	}
	child, err := process.Start(exe, append([]string{command}, args...), process.Options{
		Dir: opts.Dir, Env: env, Detached: true,
		Stdout: io.MultiWriter(stdout, stdoutLog), Stderr: io.MultiWriter(stderr, stderrLog),
	})
	if err != nil {
		return nil, apperrors.WithStatus("MAA_CLI_NOT_FOUND", "无法启动 MAA CLI: "+err.Error(), 503, false, map[string]any{"path": exe, "error": err.Error()})
	}
	task := &Task{name: opts.TaskName, process: child, logOffset: logOffset, startedAt: time.Now(), done: make(chan struct{})}
	r.mu.Lock()
	r.current = task
	r.mu.Unlock()

	go func() {
		waitErr := child.Wait()
		stdoutLog.Close()
		stderrLog.Close()
		task.mu.Lock()
		code := child.ExitCode()
		dur := time.Since(task.startedAt)
		ctxErr := task.ctxErr
		stopped := task.stopped
		task.result = Result{ExitCode: code, Stdout: stdout.String(), Stderr: stderr.String(), Duration: dur, Stopped: stopped}
		switch {
		case errors.Is(ctxErr, context.DeadlineExceeded):
			task.result.Err = taskTimeoutError(task.name, code, dur, task.result.Stdout, task.result.Stderr)
		case errors.Is(ctxErr, context.Canceled):
			task.result.Err = context.Canceled
		case waitErr != nil && code < 0 && !stopped:
			task.result.Err = apperrors.WithStatus("MAA_PROCESS_EXITED", "MAA 进程异常退出", 503, true, map[string]any{"error": waitErr.Error()})
		case code != 0 && !stopped:
			f := classifyMAAFailure(code, task.result.Stderr, r.readFailureLog(task.logOffset))
			details := map[string]any{"exitCode": code, "stdout": task.result.Stdout, "stderr": task.result.Stderr}
			if f.Kind != "" {
				details["failureKind"] = f.Kind
			}
			for k, v := range f.Details {
				details[k] = v
			}
			if lp := r.failureLogPath(); lp != "" {
				details["logPath"] = lp
			}
			task.result.Err = apperrors.WithStatus("MAA_COMMAND_FAILED", f.Message, 500, f.Retryable, details)
		}
		task.mu.Unlock()
		r.mu.Lock()
		if r.current == task {
			r.current = nil
		}
		r.mu.Unlock()
		close(task.done)
	}()
	go func() {
		select {
		case <-ctx.Done():
			task.stopForContext(ctx.Err())
		case <-task.done:
		}
	}()
	if opts.Wait {
		res := task.Wait(ctx)
		return task, res.Err
	}
	return task, nil
}

func (r *Runner) Current() (*Task, bool) {
	r.mu.Lock()
	defer r.mu.Unlock()
	return r.current, r.current != nil
}

func (r *Runner) Stop(ctx context.Context, grace time.Duration) error {
	task, ok := r.Current()
	if !ok {
		return nil
	}
	return task.Stop(ctx, grace)
}

func (t *Task) Name() string { return t.name }
func (t *Task) PID() int {
	if t == nil || t.process == nil {
		return 0
	}
	return t.process.PID()
}
func (t *Task) Running() bool {
	if t == nil {
		return false
	}
	select {
	case <-t.done:
		return false
	default:
		return true
	}
}
func (t *Task) Wait(ctx context.Context) Result {
	if t == nil {
		return Result{}
	}
	select {
	case <-t.done:
	case <-ctx.Done():
		t.stopForContext(ctx.Err())
	}
	t.mu.Lock()
	defer t.mu.Unlock()
	return t.result
}

func (t *Task) stopForContext(cause error) {
	if t == nil {
		return
	}
	t.mu.Lock()
	if !t.stopped && t.ctxErr == nil {
		t.ctxErr = cause
	}
	t.stopped = true
	shouldTerminate := !t.terminating
	t.terminating = true
	t.mu.Unlock()
	if shouldTerminate && t.Running() {
		_ = t.process.Terminate(defaultGrace)
	}
	<-t.done
}

func taskTimeoutError(taskName string, exitCode int, dur time.Duration, stdout, stderr string) error {
	details := map[string]any{
		"exitCode":   exitCode,
		"durationMs": dur.Milliseconds(),
		"timeout":    true,
		"stdout":     stdout,
		"stderr":     stderr,
	}
	if taskName != "" {
		details["taskName"] = taskName
	}
	return apperrors.WithStatus("MAA_TASK_TIMEOUT", fmt.Sprintf("MAA 任务执行超时（已运行 %s）", dur.Round(time.Second)), 504, true, details)
}
func (t *Task) Stop(ctx context.Context, grace time.Duration) error {
	if t == nil || !t.Running() {
		return nil
	}
	t.mu.Lock()
	t.stopped = true
	t.mu.Unlock()
	err := t.process.Terminate(grace)
	select {
	case <-t.done:
		return err
	case <-ctx.Done():
		return ctx.Err()
	}
}

type boundedBuffer struct {
	mu    sync.Mutex
	buf   bytes.Buffer
	limit int
}

func (b *boundedBuffer) Write(p []byte) (int, error) {
	b.mu.Lock()
	defer b.mu.Unlock()
	_, _ = b.buf.Write(p)
	if b.limit > 0 && b.buf.Len() > b.limit {
		keep := append([]byte(nil), b.buf.Bytes()[b.buf.Len()-b.limit:]...)
		b.buf.Reset()
		_, _ = b.buf.Write(keep)
	}
	return len(p), nil
}
func (b *boundedBuffer) String() string { b.mu.Lock(); defer b.mu.Unlock(); return b.buf.String() }

type lineWriter struct {
	mu      sync.Mutex
	stream  string
	onLine  func(stream, line string)
	pending []byte
}

func (w *lineWriter) Write(p []byte) (int, error) {
	w.mu.Lock()
	defer w.mu.Unlock()
	w.pending = append(w.pending, p...)
	for {
		i := bytes.IndexByte(w.pending, '\n')
		if i < 0 {
			if len(w.pending) > maxLineChars {
				w.emit(string(w.pending[:maxLineChars]))
				w.pending = w.pending[maxLineChars:]
			}
			break
		}
		w.emit(string(w.pending[:i]))
		w.pending = w.pending[i+1:]
	}
	return len(p), nil
}
func (w *lineWriter) Close() {
	w.mu.Lock()
	defer w.mu.Unlock()
	if len(w.pending) > 0 {
		w.emit(string(w.pending))
		w.pending = nil
	}
}
func (w *lineWriter) emit(line string) {
	if line = strings.TrimSuffix(line, "\r"); w.onLine != nil && line != "" {
		w.onLine(w.stream, line)
	}
}

// --- Copilot cache invalidation ---

func CopilotIDsFromArgs(args []string) []int {
	ids, seen := make([]int, 0, len(args)), map[int]struct{}{}
	for _, arg := range args {
		if m := copilotURIPattern.FindStringSubmatch(strings.TrimSpace(arg)); m != nil {
			if id, err := strconv.Atoi(m[1]); err == nil && id > 0 {
				if _, dup := seen[id]; !dup {
					seen[id] = struct{}{}
					ids = append(ids, id)
				}
			}
		}
	}
	return ids
}

func InvalidateCopilotCache(cacheDir string, ids []int) int {
	if cacheDir = strings.TrimSpace(cacheDir); cacheDir == "" || len(ids) == 0 {
		return 0
	}
	removed, seen := 0, map[int]struct{}{}
	for _, id := range ids {
		if id <= 0 {
			continue
		}
		if _, dup := seen[id]; dup {
			continue
		}
		seen[id] = struct{}{}
		if os.Remove(filepath.Join(cacheDir, "copilot", fmt.Sprintf("%d.json", id))) == nil {
			removed++
		}
	}
	return removed
}

// --- Failure classification ---

type maaFailure struct {
	Message   string
	Retryable bool
	Kind      string
	Details   map[string]any
}

type failedOperEntry struct {
	Name         string `json:"name"`
	Requirements struct {
		Elite      *int `json:"elite"`
		Level      *int `json:"level"`
		Module     *int `json:"module"`
		SkillLevel *int `json:"skill_level"`
	} `json:"requirements"`
	Skill *int `json:"skill"`
}

func classifyMAAFailure(exitCode int, stderr, logText string) maaFailure {
	if f, ok := classifyCopilotOperFailure(logText); ok {
		return f
	}
	if strings.Contains(logText, "CopilotConfig parse failed") {
		return maaFailure{Message: "作业文件中的干员或关卡要求不合法，作业配置错误；请更换作业或反馈作业作者。", Kind: "copilot_config_invalid"}
	}
	ls, ll := strings.ToLower(stderr), strings.ToLower(logText)
	switch {
	case strings.Contains(ls, "toml parse error"):
		return maaFailure{
			Message: "MAA 配置文件解析失败，请检查连接与加速配置后重新保存",
			Kind:    "config_parse_error",
			Details: map[string]any{"stderr": sanitizeLogValue(stderr, 240)},
		}
	case strings.Contains(ls, "unrecognized subcommand") || strings.Contains(ls, "unexpected argument"):
		return maaFailure{Message: "maa-cli 不接受该任务命令，请检查任务配置或更新 maa-cli", Kind: "invalid_command"}
	case strings.Contains(ls, "invalid params") || strings.Contains(ll, "invalid params"):
		return maaFailure{Message: "MAA 拒绝了任务参数，请先热更新 MAA 资源或检查作业配置", Kind: "invalid_params"}
	case strings.Contains(ls, "network error") || strings.Contains(ls, "unexpected end of file"):
		return maaFailure{Message: "MAA 检查资源更新时网络失败，请稍后重试", Retryable: true, Kind: "network"}
	default:
		return maaFailure{Message: fmt.Sprintf("MAA 退出码 %d", exitCode), Retryable: true, Kind: "exit_code"}
	}
}

func classifyCopilotOperFailure(logText string) (maaFailure, bool) {
	matches := operEliteFailurePattern.FindAllStringSubmatch(logText, -1)
	if len(matches) == 0 {
		return maaFailure{}, false
	}
	m := matches[len(matches)-1]
	name := sanitizeLogValue(m[1], 80)
	req, _ := strconv.Atoi(m[2])
	decl, _ := strconv.Atoi(m[3])
	details := map[string]any{"oper": name, "requiredElite": req, "declaredElite": decl}
	cause := ""
	if entry, ok := parseFailedOperEntry(logText); ok {
		if entry.Name != "" {
			name = sanitizeLogValue(entry.Name, 80)
			details["oper"] = name
		}
		mod, sl, sk := 0, 0, 1
		if entry.Requirements.Module != nil {
			mod = *entry.Requirements.Module
			details["module"] = mod
		}
		if entry.Requirements.SkillLevel != nil {
			sl = *entry.Requirements.SkillLevel
			details["skillLevel"] = sl
		}
		if entry.Skill != nil {
			sk = *entry.Skill
			details["skill"] = sk
		}
		switch {
		case mod > 0 && decl < 2:
			cause = "配置了模组却只写精一（模组需要精二）"
		case sl > 7 && decl < 2:
			cause = "技能专精要求精二，却只写精一"
		case sl > 4 && decl < 1:
			cause = "技能等级要求精一，却只写精零"
		case sk > 2 && decl < 2:
			cause = "三技能要求精二，却只写精一"
		case sk == 2 && decl < 1:
			cause = "二技能要求精一，却只写精零"
		}
	}
	eliteLbl := func(v int) string {
		if labels := []string{"零", "一", "二"}; v >= 0 && v < len(labels) {
			return labels[v]
		}
		return strconv.Itoa(v)
	}
	msg := fmt.Sprintf("「%s」需要精%s，但作业只写了精%s，作业配置错误；请更换作业或反馈作业作者。", name, eliteLbl(req), eliteLbl(decl))
	if cause != "" {
		msg = fmt.Sprintf("「%s」%s，作业配置错误；请更换作业或反馈作业作者。", name, cause)
	}
	return maaFailure{Message: msg, Kind: "copilot_oper_requirement", Details: details}, true
}

func parseFailedOperEntry(logText string) (failedOperEntry, bool) {
	i := strings.LastIndex(logText, failedOperMarker)
	if i < 0 {
		return failedOperEntry{}, false
	}
	payload := logText[i+len(failedOperMarker):]
	if len(payload) > 16*1024 {
		payload = payload[:16*1024]
	}
	var entry failedOperEntry
	err := json.NewDecoder(strings.NewReader(payload)).Decode(&entry)
	return entry, err == nil
}

func sanitizeLogValue(v string, limit int) string {
	v = strings.Map(func(r rune) rune {
		if unicode.IsControl(r) {
			return ' '
		}
		return r
	}, strings.TrimSpace(v))
	if runes := []rune(v); limit > 0 && len(runes) > limit {
		return string(runes[:limit]) + "…"
	}
	return v
}

func (r *Runner) failureLogPath() string { r.mu.Lock(); defer r.mu.Unlock(); return r.logPath }

func (r *Runner) failureLogOffset() int64 {
	if p := r.failureLogPath(); p != "" {
		if info, err := os.Stat(p); err == nil {
			return info.Size()
		}
	}
	return 0
}

func (r *Runner) readFailureLog(offset int64) string {
	p := r.failureLogPath()
	if p == "" {
		return ""
	}
	f, err := os.Open(p)
	if err != nil {
		return ""
	}
	defer f.Close()
	info, err := f.Stat()
	if err != nil {
		return ""
	}
	size, start := info.Size(), offset
	if start < 0 || start > size {
		start = 0
	}
	if size-start > maxFailureLogBytes {
		start = size - maxFailureLogBytes
	}
	if _, err := f.Seek(start, io.SeekStart); err != nil {
		return ""
	}
	data, _ := io.ReadAll(io.LimitReader(f, maxFailureLogBytes))
	return string(data)
}
