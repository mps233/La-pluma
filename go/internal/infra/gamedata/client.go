package gamedata

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"path/filepath"
	"strings"
	"time"

	"github.com/mps233/la-pluma/go/internal/infra/httpclient"
	apperrors "github.com/mps233/la-pluma/go/internal/util/errors"
	"github.com/mps233/la-pluma/go/internal/util/jsonstore"
	"github.com/mps233/la-pluma/go/internal/util/jsval"
)

const (
	DefaultSourceURL          = "https://raw.githubusercontent.com/Kengxxiao/ArknightsGameData/master/zh_CN/gamedata"
	DefaultFastlyCDNSourceURL = "https://fastly.jsdelivr.net/gh/Kengxxiao/ArknightsGameData@master/zh_CN/gamedata"
	DefaultJSDelivrSourceURL  = "https://cdn.jsdelivr.net/gh/Kengxxiao/ArknightsGameData@master/zh_CN/gamedata"
	SourceAttribution         = "Kengxxiao/ArknightsGameData"
	StageThumbnailBaseURL     = "https://web.hycdn.cn/arknights/game/assets/stage_pic"
	StagesFileName            = "stages.json"
	ParadoxOperatorsFileName  = "paradox-operators.json"
	MaterialsFileName         = "materials.json"
	MaterialFormulasFileName  = "material-formulas.json"
	OperatorMaterialsFileName = "operator-materials.json"
	OperatorMasteryFileName   = "operator-mastery.json"
	OperatorModulesFileName   = "operator-modules.json"
	defaultTimeout            = 60 * time.Second
)

type HTTPClient interface {
	Do(req *http.Request) (*http.Response, error)
}

type ClientOptions struct {
	HTTPClient HTTPClient
	BaseURL    string
	Timeout    time.Duration
	Now        func() time.Time
}

type Client struct {
	httpClient    HTTPClient
	baseURL       string
	customBaseURL bool
	timeout       time.Duration
	now           func() time.Time
}

func NewClient(o ClientOptions) *Client {
	baseURL := strings.TrimRight(strings.TrimSpace(o.BaseURL), "/")
	customBase := baseURL != ""
	if baseURL == "" {
		baseURL = DefaultSourceURL
	}
	timeout := o.Timeout
	if timeout <= 0 {
		timeout = defaultTimeout
	}
	httpClient := o.HTTPClient
	if httpClient == nil {
		httpClient = httpclient.New(timeout)
	}
	now := o.Now
	if now == nil {
		now = time.Now
	}
	return &Client{httpClient: httpClient, baseURL: baseURL, customBaseURL: customBase, timeout: timeout, now: now}
}

func (c *Client) Now() time.Time { return c.now() }

func (c *Client) candidateURLs(pathOrURL string) []string {
	raw := strings.TrimSpace(pathOrURL)
	if strings.HasPrefix(raw, "http://") || strings.HasPrefix(raw, "https://") {
		if c.customBaseURL {
			return []string{raw}
		}
		return httpclient.GitHubCandidateURLs(raw)
	}
	rel := strings.TrimLeft(raw, "/")
	if c.customBaseURL {
		return []string{c.baseURL + "/" + rel}
	}
	out := make([]string, 0, 6)
	seen := map[string]bool{}
	add := func(u string) {
		if u != "" && !seen[u] {
			seen[u] = true
			out = append(out, u)
		}
	}
	// Prefer domestic-friendly jsDelivr CDN mirrors before raw GitHub and GitHub mirrors.
	add(DefaultFastlyCDNSourceURL + "/" + rel)
	add(DefaultJSDelivrSourceURL + "/" + rel)
	for _, cand := range httpclient.GitHubCandidateURLs(c.baseURL + "/" + rel) {
		add(cand)
	}
	return out
}

func (c *Client) FetchJSON(ctx context.Context, pathOrURL string) (any, error) {
	candidates := c.candidateURLs(pathOrURL)
	var lastErr error
	for _, targetURL := range candidates {
		val, err := c.fetchSingleJSON(ctx, targetURL)
		if err == nil {
			return val, nil
		}
		lastErr = err
		if ctx.Err() != nil {
			return nil, err
		}
	}
	return nil, lastErr
}

func (c *Client) fetchSingleJSON(ctx context.Context, url string) (any, error) {
	reqCtx, cancel := context.WithTimeout(ctx, c.timeout)
	defer cancel()
	req, err := http.NewRequestWithContext(reqCtx, http.MethodGet, url, nil)
	if err != nil {
		return nil, apperrors.WithStatus("GAMEDATA_REQUEST_INVALID", "游戏数据请求无效", http.StatusInternalServerError, false, map[string]any{"url": url, "cause": err.Error()})
	}
	req.Header.Set("Accept", "application/json")
	resp, err := c.httpClient.Do(req)
	if err != nil {
		return nil, apperrors.WithStatus("GAMEDATA_FETCH_FAILED", "获取游戏数据失败", http.StatusBadGateway, true, map[string]any{"url": url, "cause": err.Error()})
	}
	defer resp.Body.Close()
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		_, _ = io.Copy(io.Discard, resp.Body)
		retryable := resp.StatusCode == http.StatusRequestTimeout || resp.StatusCode == http.StatusTooManyRequests || resp.StatusCode >= 500
		return nil, apperrors.WithStatus("GAMEDATA_HTTP_ERROR", fmt.Sprintf("获取游戏数据失败: HTTP %d", resp.StatusCode), http.StatusBadGateway, retryable, map[string]any{"url": url, "status": resp.StatusCode})
	}
	dec := json.NewDecoder(resp.Body)
	dec.UseNumber()
	var value any
	if err := dec.Decode(&value); err != nil {
		return nil, apperrors.WithStatus("GAMEDATA_INVALID_JSON", "游戏数据不是有效 JSON", http.StatusBadGateway, true, map[string]any{"url": url, "cause": err.Error()})
	}
	return value, nil
}

func (c *Client) fetchExcelJSON(ctx context.Context, name string) (any, error) {
	return c.FetchJSON(ctx, "excel/"+strings.TrimLeft(name, "/"))
}

func (c *Client) fetchTables(ctx context.Context, names ...string) (map[string]any, error) {
	tables := make(map[string]any, len(names))
	for _, name := range names {
		v, err := c.fetchExcelJSON(ctx, name)
		if err != nil {
			return nil, err
		}
		tables[name] = v
	}
	return tables, nil
}

type SeedResult struct {
	Paths                  []string
	StageCount             int
	ParadoxOperatorCount   int
	OperatorMaterialsCount int
	MasteryOperatorCount   int
	MasterySkillCount      int
	ModuleOperatorCount    int
	ModuleCount            int
}

func Seed(ctx context.Context, client *Client, outDir string) (SeedResult, error) {
	if client == nil {
		client = NewClient(ClientOptions{})
	}
	if strings.TrimSpace(outDir) == "" {
		return SeedResult{}, apperrors.WithStatus("GAMEDATA_OUTPUT_REQUIRED", "必须指定输出目录", http.StatusBadRequest, false, nil)
	}
	tables, err := client.fetchTables(ctx, "stage_table.json", "zone_table.json", "handbook_info_table.json", "character_table.json", "item_table.json", "skill_table.json", "uniequip_table.json")
	if err != nil {
		return SeedResult{}, err
	}
	chars, items, now := tables["character_table.json"], tables["item_table.json"], client.Now()
	stages := ParseStageData(tables["stage_table.json"])
	zoneNames := ParseZoneNames(tables["zone_table.json"])
	for code, stage := range stages {
		if zid := strings.TrimSpace(jsval.StringJSON(stage.ZoneID)); zid != "" {
			stage.ZoneName = zoneNames[zid]
			stages[code] = stage
		}
	}
	paradox := ParseParadoxOperators(tables["handbook_info_table.json"], chars)
	opMats := BuildOperatorMaterialsFile(chars, items, now)
	mastery := BuildMasteryFile(chars, tables["skill_table.json"], items, now)
	modules := BuildModuleFile(chars, tables["uniequip_table.json"], items, tables["stage_table.json"], now)

	paths := []string{
		filepath.Join(outDir, StagesFileName),
		filepath.Join(outDir, ParadoxOperatorsFileName),
		filepath.Join(outDir, OperatorMaterialsFileName),
		filepath.Join(outDir, OperatorMasteryFileName),
		filepath.Join(outDir, OperatorModulesFileName),
	}
	for i, val := range []any{stages, paradox, opMats, mastery, modules} {
		if err := writeGenerated(paths[i], val); err != nil {
			return SeedResult{}, err
		}
	}
	return SeedResult{
		Paths: paths, StageCount: len(stages), ParadoxOperatorCount: len(paradox),
		OperatorMaterialsCount: len(opMats.Operators), MasteryOperatorCount: len(mastery.Operators), MasterySkillCount: mastery.Metadata.TotalSkills,
		ModuleOperatorCount: len(modules.Operators), ModuleCount: modules.Metadata.TotalModules,
	}, nil
}

type MaterialsRefreshResult struct {
	MaterialsPath string
	FormulasPath  string
	MaterialCount int
	RecipeCount   int
	MergedCount   int
}

func RefreshMaterials(ctx context.Context, client *Client, outDir string) (MaterialsRefreshResult, error) {
	if client == nil {
		client = NewClient(ClientOptions{})
	}
	matPath, formPath := filepath.Join(outDir, MaterialsFileName), filepath.Join(outDir, MaterialFormulasFileName)
	bundle, err := client.FetchMaterialsBundle(ctx, ReadMaterialsFile(matPath))
	if err != nil {
		return MaterialsRefreshResult{}, err
	}
	if err := writeGenerated(matPath, bundle.Materials); err != nil {
		return MaterialsRefreshResult{}, err
	}
	if err := writeGenerated(formPath, bundle.Formulas); err != nil {
		return MaterialsRefreshResult{}, err
	}
	merged, err := MergeFormulas(bundle.Materials, bundle.Formulas)
	if err != nil {
		return MaterialsRefreshResult{}, err
	}
	if err := writeGenerated(matPath, merged); err != nil {
		return MaterialsRefreshResult{}, err
	}
	return MaterialsRefreshResult{
		MaterialsPath: matPath, FormulasPath: formPath,
		MaterialCount: len(bundle.Materials.Materials), RecipeCount: len(bundle.Formulas), MergedCount: len(jsval.Record(merged["recipes"])),
	}, nil
}

func (c *Client) FetchMaterialsBundle(ctx context.Context, existing any) (MaterialsBundle, error) {
	tables, err := c.fetchTables(ctx, "item_table.json", "building_data.json")
	if err != nil {
		return MaterialsBundle{}, err
	}
	items := tables["item_table.json"]
	return MaterialsBundle{
		Materials: BuildMaterialsFile(existing, ParseMaterials(items)),
		Formulas:  BuildFormulas(tables["building_data.json"], items),
	}, nil
}

func ReadMaterialsFile(path string) any {
	v, err := jsonstore.Read(path, nil)
	if err != nil {
		return nil
	}
	return v
}

func writeGenerated(path string, value any) error {
	if err := jsonstore.Write(path, value, true); err != nil {
		return apperrors.WithStatus("GAMEDATA_WRITE_FAILED", "写入游戏数据失败", http.StatusInternalServerError, false, map[string]any{"path": path, "cause": err.Error()})
	}
	return nil
}
