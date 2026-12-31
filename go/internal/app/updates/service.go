package updates

import (
	"context"
	"fmt"
	"log/slog"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"time"

	configapp "github.com/mps233/la-pluma/go/internal/app/config"
	"github.com/mps233/la-pluma/go/internal/config"
	"github.com/mps233/la-pluma/go/internal/infra/maacore"
	"github.com/mps233/la-pluma/go/internal/infra/maaupdate"
	apperrors "github.com/mps233/la-pluma/go/internal/util/errors"
	"github.com/mps233/la-pluma/go/internal/util/jsonstore"
	"github.com/mps233/la-pluma/go/internal/util/jsval"
	"github.com/mps233/la-pluma/go/internal/util/timefmt"
)

const (
	DryRunMessage            = "Dry run only"
	HotUpdateSuccessMessage  = "资源文件更新成功"
	coreUpdateDefaultMessage = "MaaCore 和资源已更新"
	StaleResourceDays        = 14
	ResourceStatusUnknown    = "unknown"
	ResourceStatusStale      = "stale"
	ResourceStatusCurrent    = "current"
)

type Options struct {
	Paths              config.Paths
	Logger             *slog.Logger
	Installer          *maaupdate.Installer
	CoreVersion        func(ctx context.Context) (string, error)
	Now                func() time.Time
	OnCoreUpdated      func(ctx context.Context)
	OnResourcesUpdated func()

	// Optional overrides for tests or custom mirrors.
	GOOS            string
	GOARCH          string
	GitHubAPIBase   string
	MirrorChyanBase string
	ResourceArchive string
	ActivityURL     string
	DisableGitCLI   bool
}

type UpdateProgress struct {
	Active          bool   `json:"active"`
	Kind            string `json:"kind,omitempty"`
	Phase           string `json:"phase,omitempty"`
	BytesDownloaded int64  `json:"bytesDownloaded,omitempty"`
	TotalBytes      int64  `json:"totalBytes,omitempty"`
	Percent         int    `json:"percent,omitempty"`
	Message         string `json:"message,omitempty"`
}

type Service struct {
	paths           config.Paths
	logger          *slog.Logger
	installer       *maaupdate.Installer
	coreVersion     func(ctx context.Context) (string, error)
	now             func() time.Time
	onCoreUpdated   func(ctx context.Context)
	onResUpdated    func()
	goos            string
	goarch          string
	githubAPIBase   string
	mirrorChyanBase string
	resourceArchive string
	activityURL     string
	disableGitCLI   bool

	updateMu     sync.Mutex
	activeUpdate *resourceUpdateCall
	opActive     bool
	opKind       string

	progressMu    sync.RWMutex
	progress      UpdateProgress
	progressToken uint64
	activeCancel  context.CancelFunc
}

type resourceUpdateCall struct {
	done   chan struct{}
	result ResourceUpdateResult
	err    error
}

func NewWithOptions(o Options) *Service {
	if o.Logger == nil {
		o.Logger = slog.Default()
	}
	if o.Installer == nil {
		o.Installer = maaupdate.NewInstaller(nil)
	}
	if o.Now == nil {
		o.Now = time.Now
	}
	return &Service{
		paths:           o.Paths,
		logger:          o.Logger,
		installer:       o.Installer,
		coreVersion:     o.CoreVersion,
		now:             o.Now,
		onCoreUpdated:   o.OnCoreUpdated,
		onResUpdated:    o.OnResourcesUpdated,
		goos:            o.GOOS,
		goarch:          o.GOARCH,
		githubAPIBase:   o.GitHubAPIBase,
		mirrorChyanBase: o.MirrorChyanBase,
		resourceArchive: o.ResourceArchive,
		activityURL:     o.ActivityURL,
		disableGitCLI:   o.DisableGitCLI,
	}
}

type ActionOutcome struct {
	Data    any
	Message string
	DryRun  bool
}

type MaaVersionInfo struct {
	Raw      string           `json:"raw"`
	Core     string           `json:"core"`
	Resource *MaaResourceInfo `json:"resource,omitempty"`
}

type MaaResourceInfo struct {
	LastUpdated *string `json:"lastUpdated"`
	ModifiedAt  *string `json:"modifiedAt"`
	AgeDays     *int    `json:"ageDays"`
	Status      string  `json:"status"`
	Message     string  `json:"message"`
	Activity    any     `json:"activity"`
	Gacha       any     `json:"gacha"`
}

type HotUpdatePlan struct {
	Action string `json:"action"`
	Source string `json:"source"`
}

type ResourceUpdateResult struct {
	Output   string          `json:"output"`
	Resource MaaResourceInfo `json:"resource"`
	Plan     HotUpdatePlan   `json:"plan"`
	Skipped  bool            `json:"skipped,omitempty"`
	Message  string          `json:"-"`
}

type CoreUpdateStep struct {
	Action        string `json:"action"`
	TargetChannel string `json:"targetChannel"`
}

type UpdateCorePlan struct {
	Action            string           `json:"action"`
	Steps             []CoreUpdateStep `json:"steps"`
	ResourcesIncluded bool             `json:"resourcesIncluded"`
}

type RuntimeInfo struct {
	Raw      string `json:"raw"`
	Core     string `json:"core"`
	Resource any    `json:"resource"`
}

type UpdateCoreResult struct {
	Plan             UpdateCorePlan `json:"plan"`
	Channel          *string        `json:"channel"`
	ChannelPersisted bool           `json:"channelPersisted"`
	Steps            map[string]any `json:"steps"`
	Runtime          RuntimeInfo    `json:"runtime"`
	Message          string         `json:"-"`
}

type AutoUpdateConfig struct {
	Enabled         bool
	Time            string
	UpdateCore      bool
	UpdateResources bool
}

func PlanHotUpdateResources() HotUpdatePlan {
	return HotUpdatePlan{Action: "hot-update-resources", Source: "native"}
}

func PlanUpdateCore(version string) UpdateCorePlan {
	ch := "current"
	if version == "beta" || version == "stable" || version == "alpha" {
		ch = version
	}
	return UpdateCorePlan{
		Action:            "update-core-and-resources",
		Steps:             []CoreUpdateStep{{Action: "update-core", TargetChannel: ch}},
		ResourcesIncluded: true,
	}
}

func (s *Service) GetUpdateProgress() UpdateProgress {
	s.progressMu.RLock()
	defer s.progressMu.RUnlock()
	return s.progress
}

func (s *Service) CancelUpdate() bool {
	s.progressMu.Lock()
	cancel := s.activeCancel
	s.progressMu.Unlock()
	if cancel != nil {
		cancel()
		return true
	}
	return false
}

func (s *Service) beginProgress(ctx context.Context, kind string) (context.Context, uint64, func()) {
	opCtx, cancel := context.WithCancel(ctx)
	s.progressMu.Lock()
	s.progressToken++
	token := s.progressToken
	s.activeCancel = cancel
	s.progress = UpdateProgress{Active: true, Kind: kind, Phase: "starting"}
	s.progressMu.Unlock()
	done := func() {
		cancel()
		s.progressMu.Lock()
		if s.progressToken == token {
			s.activeCancel = nil
			s.progress.Active = false
		}
		s.progressMu.Unlock()
	}
	return opCtx, token, done
}

func (s *Service) reportProgressFor(token uint64, keepActive bool) func(maaupdate.Progress) {
	return func(p maaupdate.Progress) {
		s.progressMu.Lock()
		if s.progressToken == token {
			s.progress = UpdateProgress{
				Active:          keepActive || p.Phase != "done",
				Kind:            p.Kind,
				Phase:           p.Phase,
				BytesDownloaded: p.BytesDownloaded,
				TotalBytes:      p.TotalBytes,
				Percent:         p.Percent,
				Message:         p.Message,
			}
		}
		s.progressMu.Unlock()
	}
}

// EnsureBundledCore unpacks an offline bundled MaaCore archive from <resourcesDir>/maa/maa-bundle.zip
// when no local MaaCore library or game resource has been installed yet.
func (s *Service) EnsureBundledCore(ctx context.Context, resourcesDir string) (bool, error) {
	resRoot := strings.TrimSpace(resourcesDir)
	if resRoot == "" {
		return false, nil
	}
	bundlePath := filepath.Join(resRoot, "maa", "maa-bundle.zip")
	if info, err := os.Stat(bundlePath); err != nil || info.IsDir() {
		return false, nil
	}
	hasCore := false
	if _, err := maacore.FindLibraryForOS(s.paths.MaaCoreDir(), s.goos); err == nil {
		hasCore = true
	}
	hasRes := false
	if info, err := os.Stat(filepath.Join(s.paths.MaaResourceDir(), "version.json")); err == nil && !info.IsDir() {
		hasRes = true
	}
	if hasCore && hasRes {
		return false, nil
	}

	s.updateMu.Lock()
	if s.opActive {
		s.updateMu.Unlock()
		return false, nil
	}
	s.opActive = true
	s.opKind = "core"
	s.updateMu.Unlock()
	defer func() {
		s.updateMu.Lock()
		s.opActive = false
		s.opKind = ""
		s.updateMu.Unlock()
	}()

	var meta maaupdate.CoreMeta
	metaPath := filepath.Join(resRoot, "maa", "maa-bundle.json")
	if raw, err := jsonstore.Read(metaPath, nil); err == nil {
		rec := jsval.Record(raw)
		meta.Version = jsval.Text(rec["version"])
		meta.Channel = jsval.Text(rec["channel"])
		meta.Asset = jsval.Text(rec["asset"])
	}
	if meta.Channel == "" {
		meta.Channel = "Stable"
	}

	opCtx, token, done := s.beginProgress(ctx, "core")
	defer done()

	targetResDir := ""
	if !hasRes {
		targetResDir = s.paths.MaaResourceDir()
	}
	if _, err := s.installer.InstallCoreFromArchive(opCtx, maaupdate.CoreUpdateOptions{
		CoreDir:     s.paths.MaaCoreDir(),
		ResourceDir: targetResDir,
		CacheDir:    s.paths.CacheDir,
		Channel:     meta.Channel,
		GOOS:        s.goos,
		GOARCH:      s.goarch,
		OnProgress:  s.reportProgressFor(token, false),
	}, bundlePath, meta); err != nil {
		return false, err
	}
	if s.onCoreUpdated != nil {
		s.onCoreUpdated(ctx)
	}
	if targetResDir != "" && s.onResUpdated != nil {
		s.onResUpdated()
	}
	return true, nil
}

func (s *Service) UpdateCoreAction(ctx context.Context, version string, dryRun bool) (ActionOutcome, error) {
	if dryRun {
		return ActionOutcome{Data: map[string]any{"plan": PlanUpdateCore(version)}, Message: DryRunMessage, DryRun: true}, nil
	}
	res, err := s.UpdateCore(ctx, version)
	return ActionOutcome{Data: res, Message: res.Message}, err
}

func (s *Service) HotUpdateResourcesAction(ctx context.Context, dryRun bool) (ActionOutcome, error) {
	if dryRun {
		return ActionOutcome{Data: map[string]any{"plan": PlanHotUpdateResources()}, Message: DryRunMessage, DryRun: true}, nil
	}
	res, err := s.HotUpdateResources(ctx)
	return ActionOutcome{Data: res, Message: res.Message}, err
}

func (s *Service) GetVersion(ctx context.Context) (MaaVersionInfo, error) {
	var coreVer string
	if s.coreVersion != nil {
		if v, err := s.coreVersion(ctx); err == nil && strings.TrimSpace(v) != "" {
			coreVer = strings.TrimSpace(v)
		}
	}
	if coreVer == "" {
		if meta, ok := maaupdate.ReadCoreMeta(s.paths.MaaCoreDir()); ok {
			coreVer = strings.TrimSpace(meta.Version)
		}
	}
	var resPtr *MaaResourceInfo
	if res, err := s.GetResourceInfo(ctx); err == nil {
		resCopy := res
		resPtr = &resCopy
	}
	if coreVer == "" && resPtr == nil {
		return MaaVersionInfo{}, apperrors.WithStatus("MAA_CORE_NOT_FOUND", "MaaCore 尚未安装，请在设置中点击更新 MaaCore", 503, false, nil)
	}
	raw := ""
	if coreVer != "" {
		raw = "MaaCore " + coreVer
	}
	return MaaVersionInfo{Raw: raw, Core: coreVer, Resource: resPtr}, nil
}

func BuildResourceInfo(versionData any, modifiedAt *time.Time, now time.Time) MaaResourceInfo {
	src := jsval.Record(versionData)
	var lastUpdated *string
	if t, ok := jsval.TextOK(src["last_updated"]); ok {
		lastUpdated = &t
	}
	var ageDays *int
	status, msg := ResourceStatusUnknown, "无法读取资源版本，请重新同步资源"
	if lastUpdated != nil {
		if parsed, ok := parseResourceTimestamp(*lastUpdated); ok {
			days := int(now.Sub(parsed) / (24 * time.Hour))
			if days < 0 {
				days = 0
			}
			ageDays = &days
			if days > StaleResourceDays {
				status, msg = ResourceStatusStale, fmt.Sprintf("资源已 %d 天未更新，建议立即同步", days)
			} else {
				status, msg = ResourceStatusCurrent, "资源版本正常"
			}
		}
	}
	var modified *string
	if modifiedAt != nil {
		f := modifiedAt.UTC().Format(timefmt.OffsetMillisLayout)
		modified = &f
	}
	return MaaResourceInfo{
		LastUpdated: lastUpdated, ModifiedAt: modified, AgeDays: ageDays, Status: status, Message: msg,
		Activity: coalesceValue(src["activity"]), Gacha: coalesceValue(src["gacha"]),
	}
}

func (s *Service) GetResourceInfo(_ context.Context) (MaaResourceInfo, error) {
	dir := s.paths.MaaResourceDir()
	if strings.TrimSpace(dir) == "" {
		return MaaResourceInfo{}, fmt.Errorf("无法读取 MAA 资源目录")
	}
	path := filepath.Join(dir, "version.json")
	info, err := os.Stat(path)
	if err != nil {
		return MaaResourceInfo{}, fmt.Errorf("读取资源版本失败: %w", err)
	}
	type sentinel struct{}
	data, err := jsonstore.Read(path, sentinel{})
	if err != nil {
		return MaaResourceInfo{}, fmt.Errorf("解析资源版本失败: %w", err)
	}
	if _, missing := data.(sentinel); missing {
		return MaaResourceInfo{}, fmt.Errorf("读取资源版本失败: 文件为空")
	}
	mtime := info.ModTime()
	return BuildResourceInfo(data, &mtime, s.now()), nil
}

func (s *Service) runtimeConfig() *configapp.RuntimeConfig {
	return configapp.NewRuntimeConfig(s.paths.UserConfigDir())
}

func (s *Service) resolveTargetChannel(version string) string {
	v := strings.ToLower(strings.TrimSpace(version))
	if v == "beta" || v == "stable" || v == "alpha" {
		return v
	}
	if ch, err := s.runtimeConfig().GetCoreChannel(); err == nil && strings.TrimSpace(ch) != "" {
		return strings.ToLower(ch)
	}
	return "stable"
}

func (s *Service) UpdateCore(ctx context.Context, version string) (UpdateCoreResult, error) {
	plan := PlanUpdateCore(version)
	targetChannel := s.resolveTargetChannel(version)

	s.updateMu.Lock()
	if s.opActive {
		kind := s.opKind
		s.updateMu.Unlock()
		return UpdateCoreResult{}, apperrors.WithStatus("AGENT_MAA_UPDATE_BUSY", "已有更新任务正在进行，请稍候", 409, true, map[string]any{"activeKind": kind})
	}
	s.opActive = true
	s.opKind = "core"
	s.updateMu.Unlock()
	defer func() {
		s.updateMu.Lock()
		s.opActive = false
		s.opKind = ""
		s.updateMu.Unlock()
	}()

	opCtx, token, done := s.beginProgress(ctx, "core")
	defer done()

	coreRes, err := s.installer.InstallOrUpdateCore(opCtx, maaupdate.CoreUpdateOptions{
		CoreDir:       s.paths.MaaCoreDir(),
		ResourceDir:   s.paths.MaaResourceDir(),
		CacheDir:      s.paths.CacheDir,
		Channel:       targetChannel,
		GOOS:          s.goos,
		GOARCH:        s.goarch,
		GitHubAPIBase: s.githubAPIBase,
		ActivityURL:   s.activityURL,
		OnProgress:    s.reportProgressFor(token, true),
	})
	if err != nil {
		details := map[string]any{"failedStep": "core", "coreUpdated": false}
		if version != "" {
			details["version"] = version
		}
		if opCtx.Err() == context.Canceled && ctx.Err() == nil {
			return UpdateCoreResult{}, apperrors.WithStatus("AGENT_MAA_UPDATE_CANCELED", "MaaCore 更新已取消", 499, true, details)
		}
		return UpdateCoreResult{}, apperrors.WithStatus("AGENT_MAA_UPDATE_CORE_FAILED", "MaaCore 更新失败: "+errorMessage(err), 500, true, details)
	}

	channel, persisted := s.persistChannel(version)

	// Always sync latest MaaResource after updating MaaCore (release zips bundle an older snapshot).
	if _, resErr := s.syncResources(opCtx, true, s.reportProgressFor(token, true)); resErr != nil {
		if s.onCoreUpdated != nil {
			s.onCoreUpdated(ctx)
		}
		if s.onResUpdated != nil {
			s.onResUpdated()
		}
		return UpdateCoreResult{}, s.resourceSyncError(ctx, version, resErr)
	}
	if s.onCoreUpdated != nil {
		s.onCoreUpdated(ctx)
	}
	if s.onResUpdated != nil {
		s.onResUpdated()
	}

	resource, err := s.GetResourceInfo(ctx)
	if err != nil {
		return UpdateCoreResult{}, s.resourceSyncError(ctx, version, err)
	}

	verInfo, err := s.GetVersion(ctx)
	if err != nil {
		verInfo = MaaVersionInfo{Raw: "MaaCore " + coreRes.Version, Core: coreRes.Version}
	}
	msg := coreUpdateDefaultMessage
	if version != "" && version != "current" {
		msg = fmt.Sprintf("已切换到 %s 渠道并同步最新资源", version)
	}
	return UpdateCoreResult{
		Plan: plan, Channel: channel, ChannelPersisted: persisted,
		Steps:   map[string]any{"core": map[string]any{"success": true, "output": coreRes.Output}, "resources": map[string]any{"success": true, "resource": resource}},
		Runtime: RuntimeInfo{Raw: verInfo.Raw, Core: verInfo.Core, Resource: resource},
		Message: msg,
	}, nil
}

func (s *Service) persistChannel(version string) (*string, bool) {
	cfg := s.runtimeConfig()
	var (
		ch  string
		err error
	)
	if version == "beta" || version == "stable" || version == "alpha" {
		ch, err = cfg.SetCoreChannel(version)
	} else {
		ch, err = cfg.GetCoreChannel()
	}
	if err != nil {
		s.logger.Warn("持久化 MaaCore 更新渠道失败", "error", errorMessage(err), "version", version)
		return nil, false
	}
	return &ch, true
}

func (s *Service) resourceSyncError(ctx context.Context, version string, cause error) error {
	details := map[string]any{"failedStep": "resources", "coreUpdated": true}
	if version != "" {
		details["version"] = version
	}
	var rt any
	if ver, err := s.GetVersion(ctx); err == nil {
		var resVal any
		if res, err := s.GetResourceInfo(ctx); err == nil {
			resVal = res
		}
		rt = RuntimeInfo{Raw: ver.Raw, Core: ver.Core, Resource: resVal}
	}
	details["runtime"] = rt
	return apperrors.WithStatus("AGENT_MAA_UPDATE_RESOURCE_FAILED", "MaaCore 已更新，但资源同步失败: "+errorMessage(cause), 500, true, details)
}

func (s *Service) HotUpdateResources(ctx context.Context) (ResourceUpdateResult, error) {
	s.updateMu.Lock()
	if active := s.activeUpdate; active != nil {
		s.updateMu.Unlock()
		select {
		case <-active.done:
			return active.result, active.err
		case <-ctx.Done():
			return ResourceUpdateResult{}, ctx.Err()
		}
	}
	if s.opActive {
		kind := s.opKind
		s.updateMu.Unlock()
		return ResourceUpdateResult{}, apperrors.WithStatus("AGENT_MAA_UPDATE_BUSY", "已有更新任务正在进行，请稍候", 409, true, map[string]any{"activeKind": kind})
	}
	call := &resourceUpdateCall{done: make(chan struct{})}
	s.activeUpdate = call
	s.opActive = true
	s.opKind = "resources"
	s.updateMu.Unlock()

	call.result, call.err = s.executeHotUpdate(ctx, true)
	s.updateMu.Lock()
	if s.activeUpdate == call {
		s.activeUpdate = nil
	}
	s.opActive = false
	s.opKind = ""
	s.updateMu.Unlock()
	close(call.done)
	return call.result, call.err
}

func (s *Service) syncResources(ctx context.Context, force bool, onProgress func(maaupdate.Progress)) (maaupdate.ResourceUpdateResult, error) {
	rawSrc, _ := s.runtimeConfig().GetRawResourceSource()
	channel := s.resolveTargetChannel("current")
	return s.installer.UpdateResources(ctx, maaupdate.ResourceUpdateOptions{
		ResourceDir:     s.paths.MaaResourceDir(),
		CacheDir:        s.paths.CacheDir,
		SourceType:      rawSrc.Type,
		CDK:             rawSrc.CDK,
		CheckInterval:   rawSrc.CheckInterval,
		Force:           force,
		GitURL:          rawSrc.GitURL,
		GitBranch:       rawSrc.GitBranch,
		MirrorChyanBase: s.mirrorChyanBase,
		ResourceArchive: s.resourceArchive,
		ActivityURL:     s.activityURL,
		GOOS:            s.goos,
		GOARCH:          s.goarch,
		Channel:         channel,
		DisableGitCLI:   s.disableGitCLI,
		OnProgress:      onProgress,
	})
}

func (s *Service) executeHotUpdate(ctx context.Context, force bool) (ResourceUpdateResult, error) {
	plan := PlanHotUpdateResources()
	resErr := func(err error) error {
		return apperrors.WithStatus("AGENT_MAA_RESOURCE_UPDATE_FAILED", "资源同步失败: "+errorMessage(err), 500, true, map[string]any{"failedStep": "resources"})
	}

	opCtx, token, done := s.beginProgress(ctx, "resources")
	defer done()

	rawSrc, _ := s.runtimeConfig().GetRawResourceSource()
	plan.Source = rawSrc.Type

	out, err := s.syncResources(opCtx, force, s.reportProgressFor(token, false))
	if err != nil {
		if opCtx.Err() == context.Canceled && ctx.Err() == nil {
			return ResourceUpdateResult{Plan: plan}, apperrors.WithStatus("AGENT_MAA_UPDATE_CANCELED", "资源同步已取消", 499, true, map[string]any{"failedStep": "resources"})
		}
		return ResourceUpdateResult{Plan: plan}, resErr(err)
	}
	if !out.Skipped {
		if s.onCoreUpdated != nil {
			s.onCoreUpdated(ctx)
		}
		if s.onResUpdated != nil {
			s.onResUpdated()
		}
	}
	res, err := s.GetResourceInfo(ctx)
	if err != nil {
		return ResourceUpdateResult{Output: out.Output, Plan: plan, Skipped: out.Skipped}, resErr(err)
	}
	return ResourceUpdateResult{Output: out.Output, Resource: res, Plan: plan, Skipped: out.Skipped, Message: HotUpdateSuccessMessage}, nil
}

func ParseAutoUpdateConfig(cfg map[string]any) AutoUpdateConfig {
	updateCore := jsval.Truthy(cfg["updateCore"])
	updateRes := jsval.Truthy(cfg["updateResources"])
	// Default resource sync on when updateResources wasn't explicitly set and updateCore is off.
	if _, has := cfg["updateResources"]; !has {
		updateRes = updateCore
	}
	return AutoUpdateConfig{
		Enabled:         jsval.Truthy(cfg["enabled"]),
		Time:            jsval.Text(cfg["time"]),
		UpdateCore:      updateCore,
		UpdateResources: updateRes,
	}
}

var autoUpdateTransientRetryDelay = 3 * time.Second

func (s *Service) RunAutoUpdate(ctx context.Context, cfg map[string]any) error {
	parsed := ParseAutoUpdateConfig(cfg)
	if parsed.UpdateCore {
		var err error
		for attempt := 0; attempt < 3; attempt++ {
			if attempt > 0 {
				timer := time.NewTimer(time.Duration(attempt) * autoUpdateTransientRetryDelay)
				select {
				case <-timer.C:
				case <-ctx.Done():
					timer.Stop()
					return err
				}
			}
			_, err = s.UpdateCore(ctx, "current")
			if err == nil || ctx.Err() != nil {
				break
			}
		}
		return err
	}
	if parsed.UpdateResources {
		s.updateMu.Lock()
		if s.opActive {
			s.updateMu.Unlock()
			return nil
		}
		s.opActive = true
		s.opKind = "resources"
		s.updateMu.Unlock()
		defer func() {
			s.updateMu.Lock()
			s.opActive = false
			s.opKind = ""
			s.updateMu.Unlock()
		}()
		_, err := s.executeHotUpdate(ctx, false)
		return err
	}
	return nil
}

func parseResourceTimestamp(value string) (time.Time, bool) {
	if value == "" {
		return time.Time{}, false
	}
	if normalized := strings.Replace(value, " ", "T", 1); normalized != "" {
		if t, err := time.Parse("2006-01-02T15:04:05", normalized); err == nil {
			return t.UTC(), true
		}
		if t, err := time.Parse(time.RFC3339, normalized); err == nil {
			return t.UTC(), true
		}
	}
	if ms, err := strconv.ParseInt(value, 10, 64); err == nil {
		return time.UnixMilli(ms).UTC(), true
	}
	return time.Time{}, false
}

func coalesceValue(v any) any { return v }

func errorMessage(err error) string {
	if err == nil {
		return ""
	}
	if appErr, ok := apperrors.As(err); ok {
		return appErr.Message
	}
	return err.Error()
}
