package maa

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"time"

	"github.com/mps233/la-pluma/go/internal/infra/maacore"
	"github.com/mps233/la-pluma/go/internal/infra/maaworker"
	apperrors "github.com/mps233/la-pluma/go/internal/util/errors"
)

// OCRCompatOptions configures an offline AsstEvalOcr compatibility test run.
type OCRCompatOptions struct {
	// GPUOCR overrides the profile's gpu_ocr selector when non-nil (empty string tests CPU).
	GPUOCR     *string
	ClientType string
}

type ocrCompatManifest struct {
	Version int             `json:"version"`
	Cases   []ocrCompatCase `json:"cases"`
}

type ocrCompatCase struct {
	ID            string   `json:"id"`
	Clients       []string `json:"clients"`
	Image         string   `json:"image"`
	ROI           []int    `json:"roi,omitempty"`
	UseCharModel  bool     `json:"use_char_model"`
	WithoutDet    bool     `json:"without_det"`
	MinScore      float64  `json:"min_score,omitempty"`
	ExpectedTexts []string `json:"expected_texts,omitempty"`
	MaxResults    int      `json:"max_results,omitempty"`
}

type ocrEvalRequest struct {
	ResourceDir  string            `json:"resource_dir"`
	GlobalClient string            `json:"global_client,omitempty"`
	Cases        []ocrEvalCaseSpec `json:"cases"`
}

type ocrEvalCaseSpec struct {
	ID           string `json:"id"`
	Image        string `json:"image"`
	ROI          []int  `json:"roi,omitempty"`
	UseCharModel bool   `json:"use_char_model"`
	WithoutDet   bool   `json:"without_det"`
}

type ocrEvalItemDetails struct {
	ID             string  `json:"id"`
	Image          string  `json:"image"`
	UseCharModel   bool    `json:"use_char_model"`
	WithoutDet     bool    `json:"without_det"`
	OK             bool    `json:"ok"`
	ElapsedMS      float64 `json:"elapsed_ms"`
	ActiveBackend  string  `json:"active_backend"`
	FellBackToCPU  bool    `json:"fell_back_to_cpu"`
	FallbackReason string  `json:"fallback_reason"`
	Error          string  `json:"error"`
	Results        []struct {
		Text  string  `json:"text"`
		Score float64 `json:"score"`
	} `json:"results"`
}

type ocrEvalSummaryDetails struct {
	Total   int                      `json:"total"`
	AllOK   bool                     `json:"all_ok"`
	WordOCR *ocrEvalBackendTelemetry `json:"word_ocr"`
	CharOCR *ocrEvalBackendTelemetry `json:"char_ocr"`
}

type ocrEvalBackendTelemetry struct {
	ActiveBackend  string `json:"active_backend"`
	FellBackToCPU  bool   `json:"fell_back_to_cpu"`
	FallbackReason string `json:"fallback_reason"`
}

// OCRCompatBackendSummary summarizes the OCR backend selected by MaaCore.
type OCRCompatBackendSummary struct {
	ActiveBackend  string `json:"activeBackend,omitempty"`
	FellBackToCPU  bool   `json:"fellBackToCpu,omitempty"`
	FallbackReason string `json:"fallbackReason,omitempty"`
}

// OCRCompatCaseResult holds the evaluation result of one offline OCR fixture.
type OCRCompatCaseResult struct {
	ID             string  `json:"id"`
	Image          string  `json:"image"`
	UseCharModel   bool    `json:"useCharModel"`
	WithoutDet     bool    `json:"withoutDet"`
	Passed         bool    `json:"passed"`
	EvalOK         bool    `json:"evalOk"`
	ElapsedMS      float64 `json:"elapsedMs"`
	ActiveBackend  string  `json:"activeBackend,omitempty"`
	FellBackToCPU  bool    `json:"fellBackToCpu,omitempty"`
	FallbackReason string  `json:"fallbackReason,omitempty"`
	MatchedText    string  `json:"matchedText,omitempty"`
	BestScore      float64 `json:"bestScore,omitempty"`
	ResultCount    int     `json:"resultCount"`
	FailureReason  string  `json:"failureReason,omitempty"`
}

// OCRCompatReport is returned by POST /api/agent/actions/test-ocr-compatibility.
type OCRCompatReport struct {
	Passed         bool                     `json:"passed"`
	GPUOCR         string                   `json:"gpuOcr"`
	ClientType     string                   `json:"clientType"`
	TotalCases     int                      `json:"totalCases"`
	PassedCases    int                      `json:"passedCases"`
	FailedCases    int                      `json:"failedCases"`
	WordOCR        *OCRCompatBackendSummary `json:"wordOcr,omitempty"`
	CharOCR        *OCRCompatBackendSummary `json:"charOcr,omitempty"`
	Cases          []OCRCompatCaseResult    `json:"cases"`
	DurationMS     int64                    `json:"durationMs"`
	Message        string                   `json:"message"`
	DiagnosticText string                   `json:"diagnosticText"`
}

// TestOCRCompatibility runs MAA's offline AsstEvalOcr suite inside an isolated one-shot worker process.
func (s *Service) TestOCRCompatibility(ctx context.Context, opts OCRCompatOptions) (*OCRCompatReport, error) {
	conn := s.connectionParams("", opts.ClientType)
	effectiveGPU := strings.TrimSpace(conn.GPUOCR)
	if opts.GPUOCR != nil {
		effectiveGPU = strings.TrimSpace(*opts.GPUOCR)
	}
	clientType := strings.TrimSpace(conn.ClientType)
	if clientType == "" {
		clientType = "Official"
	}

	resourceDir := s.cfg.Paths.MaaResourceDir()
	casesPath := filepath.Join(resourceDir, "ocr_compat", "cases.json")
	raw, err := os.ReadFile(casesPath)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return nil, apperrors.WithStatus(
				"OCR_COMPAT_CASES_MISSING",
				"当前 MAA 资源缺少 ocr_compat/cases.json，请先热更新 MAA 资源后再测试",
				http.StatusBadRequest,
				false,
				map[string]any{"path": casesPath},
			)
		}
		return nil, apperrors.WithStatus(
			"OCR_COMPAT_CASES_READ_FAILED",
			"读取 OCR 兼容性测试用例失败: "+err.Error(),
			http.StatusInternalServerError,
			false,
			nil,
		)
	}

	var manifest ocrCompatManifest
	if err := json.Unmarshal(raw, &manifest); err != nil {
		return nil, apperrors.WithStatus(
			"OCR_COMPAT_CASES_INVALID",
			"解析 ocr_compat/cases.json 失败: "+err.Error(),
			http.StatusInternalServerError,
			false,
			nil,
		)
	}

	selected := filterOCRCompatCases(manifest.Cases, clientType)
	if len(selected) == 0 {
		return nil, apperrors.WithStatus(
			"OCR_COMPAT_NO_CASES",
			fmt.Sprintf("ocr_compat/cases.json 中没有匹配区服 %s 的测试用例", clientType),
			http.StatusBadRequest,
			false,
			map[string]any{"clientType": clientType},
		)
	}

	evalReq := ocrEvalRequest{
		ResourceDir:  resourceDir,
		GlobalClient: evalOCRGlobalClient(clientType),
		Cases:        make([]ocrEvalCaseSpec, 0, len(selected)),
	}
	for _, c := range selected {
		evalReq.Cases = append(evalReq.Cases, ocrEvalCaseSpec{
			ID:           c.ID,
			Image:        c.Image,
			ROI:          c.ROI,
			UseCharModel: c.UseCharModel,
			WithoutDet:   c.WithoutDet,
		})
	}
	reqBytes, err := json.Marshal(evalReq)
	if err != nil {
		return nil, err
	}

	started := time.Now()
	var (
		mu      sync.Mutex
		items   = make(map[string]ocrEvalItemDetails, len(selected))
		summary *ocrEvalSummaryDetails
	)

	resp, err := s.worker.EvalOCR(ctx, maaworker.EvalOCRRequest{
		Core:        s.coreInitParams(effectiveGPU),
		RequestJSON: string(reqBytes),
	}, func(ev maacore.Event) {
		if len(ev.Raw) == 0 {
			return
		}
		var env struct {
			What    string          `json:"what"`
			Details json.RawMessage `json:"details"`
		}
		if json.Unmarshal(ev.Raw, &env) != nil {
			return
		}
		switch env.What {
		case "OcrEvalItem":
			var item ocrEvalItemDetails
			if json.Unmarshal(env.Details, &item) == nil && item.ID != "" {
				mu.Lock()
				items[item.ID] = item
				mu.Unlock()
			}
		case "OcrEvalSummary":
			var sum ocrEvalSummaryDetails
			if json.Unmarshal(env.Details, &sum) == nil {
				mu.Lock()
				summary = &sum
				mu.Unlock()
			}
		}
	})
	durationMS := time.Since(started).Milliseconds()
	if err != nil {
		errMsg := err.Error()
		if errors.Is(err, maacore.ErrUnsupportedSymbol) || strings.Contains(errMsg, "MAA_CORE_UNSUPPORTED") || strings.Contains(errMsg, "AsstEvalOcr") && strings.Contains(strings.ToLower(errMsg), "unsupported") {
			return nil, apperrors.WithStatus(
				"OCR_COMPAT_UNSUPPORTED",
				"当前 MaaCore 版本不支持 AsstEvalOcr，请先更新 MaaCore 至 v6.24.0 及以上",
				http.StatusNotImplemented,
				false,
				nil,
			)
		}
		return nil, apperrors.WithStatus(
			"OCR_COMPAT_EXEC_FAILED",
			"OCR 兼容性测试进程异常退出: "+errMsg,
			http.StatusBadGateway,
			true,
			map[string]any{"gpuOcr": effectiveGPU, "durationMs": durationMS},
		)
	}

	report := buildOCRCompatReport(selected, items, summary, resp, effectiveGPU, clientType, durationMS)
	return report, nil
}

func filterOCRCompatCases(cases []ocrCompatCase, clientType string) []ocrCompatCase {
	target := strings.ToLower(strings.TrimSpace(clientType))
	if target == "bilibili" {
		target = "official"
	}
	out := make([]ocrCompatCase, 0, len(cases))
	for _, c := range cases {
		if len(c.Clients) == 0 {
			out = append(out, c)
			continue
		}
		matched := false
		for _, cl := range c.Clients {
			norm := strings.ToLower(strings.TrimSpace(cl))
			if norm == "all" || norm == target {
				matched = true
				break
			}
		}
		if matched {
			out = append(out, c)
		}
	}
	return out
}

func evalOCRGlobalClient(clientType string) string {
	switch strings.ToLower(strings.TrimSpace(clientType)) {
	case "", "official", "bilibili":
		return ""
	case "yostaren":
		return "YoStarEN"
	case "yostarjp":
		return "YoStarJP"
	case "yostarkr":
		return "YoStarKR"
	case "txwy":
		return "txwy"
	default:
		return strings.TrimSpace(clientType)
	}
}

func buildOCRCompatReport(
	selected []ocrCompatCase,
	items map[string]ocrEvalItemDetails,
	summary *ocrEvalSummaryDetails,
	resp maaworker.EvalOCRResponse,
	gpuOCR, clientType string,
	durationMS int64,
) *OCRCompatReport {
	report := &OCRCompatReport{
		GPUOCR:     gpuOCR,
		ClientType: clientType,
		TotalCases: len(selected),
		Cases:      make([]OCRCompatCaseResult, 0, len(selected)),
		DurationMS: durationMS,
	}
	if summary != nil {
		if summary.WordOCR != nil {
			report.WordOCR = &OCRCompatBackendSummary{
				ActiveBackend:  summary.WordOCR.ActiveBackend,
				FellBackToCPU:  summary.WordOCR.FellBackToCPU,
				FallbackReason: summary.WordOCR.FallbackReason,
			}
		}
		if summary.CharOCR != nil {
			report.CharOCR = &OCRCompatBackendSummary{
				ActiveBackend:  summary.CharOCR.ActiveBackend,
				FellBackToCPU:  summary.CharOCR.FellBackToCPU,
				FallbackReason: summary.CharOCR.FallbackReason,
			}
		}
	}

	for _, c := range selected {
		item, ok := items[c.ID]
		res := OCRCompatCaseResult{
			ID:           c.ID,
			Image:        c.Image,
			UseCharModel: c.UseCharModel,
			WithoutDet:   c.WithoutDet,
		}
		if !ok {
			res.FailureReason = "未收到该用例的 OCR 回调结果"
			report.FailedCases++
			report.Cases = append(report.Cases, res)
			continue
		}
		res.EvalOK = item.OK
		res.ElapsedMS = item.ElapsedMS
		res.ActiveBackend = item.ActiveBackend
		res.FellBackToCPU = item.FellBackToCPU
		res.FallbackReason = item.FallbackReason
		res.ResultCount = len(item.Results)

		for _, r := range item.Results {
			if r.Score > res.BestScore {
				res.BestScore = r.Score
				res.MatchedText = r.Text
			}
		}

		res.Passed, res.FailureReason, res.MatchedText = evaluateOCRCompatCase(c, item, res.MatchedText)
		if res.Passed {
			report.PassedCases++
		} else {
			report.FailedCases++
		}
		report.Cases = append(report.Cases, res)
	}

	report.Passed = resp.OK && report.FailedCases == 0 && report.TotalCases > 0
	if !resp.OK && report.PassedCases == 0 {
		report.Message = "OCR 兼容性测试失败（MaaCore 返回未通过）"
	} else if report.Passed {
		fallbackNote := ""
		if (report.WordOCR != nil && report.WordOCR.FellBackToCPU) || (report.CharOCR != nil && report.CharOCR.FellBackToCPU) {
			fallbackNote = "（检测到自动回退到 CPU）"
		}
		report.Message = fmt.Sprintf("OCR 兼容性测试通过（%d/%d）%s", report.PassedCases, report.TotalCases, fallbackNote)
	} else {
		report.Message = fmt.Sprintf("OCR 兼容性测试未完全通过（%d/%d 通过，%d 失败）", report.PassedCases, report.TotalCases, report.FailedCases)
	}

	report.DiagnosticText = formatOCRCompatDiagnostics(report, "")
	return report
}

func evaluateOCRCompatCase(c ocrCompatCase, item ocrEvalItemDetails, bestText string) (bool, string, string) {
	if !item.OK {
		if strings.TrimSpace(item.Error) != "" {
			return false, item.Error, bestText
		}
		return false, "OCR 推理返回失败", bestText
	}
	if c.MaxResults > 0 && len(item.Results) > c.MaxResults {
		return false, fmt.Sprintf("识别框数量 %d 超过上限 %d", len(item.Results), c.MaxResults), bestText
	}
	if len(c.ExpectedTexts) == 0 {
		if c.MinScore > 0 {
			best := 0.0
			for _, r := range item.Results {
				if r.Score > best {
					best = r.Score
				}
			}
			if best < c.MinScore {
				return false, fmt.Sprintf("最高置信度 %.2f 低于阈值 %.2f", best, c.MinScore), bestText
			}
		}
		return true, "", bestText
	}
	for _, r := range item.Results {
		normText := normalizeOCRText(r.Text)
		for _, exp := range c.ExpectedTexts {
			normExp := normalizeOCRText(exp)
			if normExp == "" {
				continue
			}
			if strings.Contains(normText, normExp) {
				if c.MinScore > 0 && r.Score < c.MinScore {
					continue
				}
				return true, "", r.Text
			}
		}
	}
	return false, fmt.Sprintf("未匹配预期文本 %v（实际：%q）", c.ExpectedTexts, bestText), bestText
}

func normalizeOCRText(s string) string {
	return strings.ToLower(strings.Join(strings.Fields(strings.TrimSpace(s)), ""))
}

func formatOCRCompatDiagnostics(r *OCRCompatReport, evalErr string) string {
	var b strings.Builder
	selector := r.GPUOCR
	if selector == "" {
		selector = "cpu (default)"
	}
	fmt.Fprintf(&b, "La Pluma OCR Compatibility Diagnostics\n")
	fmt.Fprintf(&b, "Platform: %s/%s | Client: %s | gpu_ocr: %s\n", runtime.GOOS, runtime.GOARCH, r.ClientType, selector)
	fmt.Fprintf(&b, "Result: %d/%d passed (%dms)\n", r.PassedCases, r.TotalCases, r.DurationMS)
	if evalErr != "" {
		fmt.Fprintf(&b, "EvalError: %s\n", evalErr)
	}
	if r.WordOCR != nil {
		fmt.Fprintf(&b, "WordOCR: backend=%s fell_back_to_cpu=%t reason=%s\n", r.WordOCR.ActiveBackend, r.WordOCR.FellBackToCPU, r.WordOCR.FallbackReason)
	}
	if r.CharOCR != nil {
		fmt.Fprintf(&b, "CharOCR: backend=%s fell_back_to_cpu=%t reason=%s\n", r.CharOCR.ActiveBackend, r.CharOCR.FellBackToCPU, r.CharOCR.FallbackReason)
	}
	for _, c := range r.Cases {
		status := "PASS"
		if !c.Passed {
			status = "FAIL"
		}
		fmt.Fprintf(&b, "- [%s] %s backend=%s elapsed=%.1fms text=%q score=%.3f", status, c.ID, c.ActiveBackend, c.ElapsedMS, c.MatchedText, c.BestScore)
		if c.FellBackToCPU {
			fmt.Fprintf(&b, " fallback=CPU(%s)", c.FallbackReason)
		}
		if c.FailureReason != "" {
			fmt.Fprintf(&b, " err=%s", c.FailureReason)
		}
		b.WriteByte('\n')
	}
	return b.String()
}
