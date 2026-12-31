package maa

import (
	"context"
	"encoding/json"
	"io"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/mps233/la-pluma/go/internal/config"
	"github.com/mps233/la-pluma/go/internal/infra/maacore"
	"github.com/mps233/la-pluma/go/internal/infra/maaworker"
)

func TestBuildOCRCompatReportAndEvaluate(t *testing.T) {
	selected := []ocrCompatCase{
		{ID: "cn_word", Image: "ocr_compat/word.png", ExpectedTexts: []string{"作战", "作戰"}, MinScore: 0.7, MaxResults: 3},
		{ID: "cn_num", Image: "ocr_compat/num.png", UseCharModel: true, WithoutDet: true, ExpectedTexts: []string{"120"}, MinScore: 0.8},
	}
	items := map[string]ocrEvalItemDetails{
		"cn_word": {
			ID: "cn_word", Image: "ocr_compat/word.png", OK: true, ElapsedMS: 12.5, ActiveBackend: "WebGPU",
			Results: []struct {
				Text  string  `json:"text"`
				Score float64 `json:"score"`
			}{{Text: "终端 作战", Score: 0.94}},
		},
		"cn_num": {
			ID: "cn_num", Image: "ocr_compat/num.png", UseCharModel: true, WithoutDet: true, OK: true, ElapsedMS: 4.1, ActiveBackend: "CPU", FellBackToCPU: true, FallbackReason: "char model cpu",
			Results: []struct {
				Text  string  `json:"text"`
				Score float64 `json:"score"`
			}{{Text: "120", Score: 0.99}},
		},
	}
	summary := &ocrEvalSummaryDetails{
		Total:   2,
		AllOK:   true,
		WordOCR: &ocrEvalBackendTelemetry{ActiveBackend: "WebGPU"},
		CharOCR: &ocrEvalBackendTelemetry{ActiveBackend: "CPU", FellBackToCPU: true, FallbackReason: "char model cpu"},
	}
	report := buildOCRCompatReport(selected, items, summary, maaworker.EvalOCRResponse{OK: true}, "webgpu:0", "Official", 42)
	if !report.Passed || report.PassedCases != 2 || report.FailedCases != 0 {
		t.Fatalf("unexpected report: %+v", report)
	}
	if report.WordOCR == nil || report.WordOCR.ActiveBackend != "WebGPU" {
		t.Fatalf("expected WordOCR WebGPU, got %+v", report.WordOCR)
	}
	if !strings.Contains(report.DiagnosticText, "gpu_ocr: webgpu:0") {
		t.Fatalf("missing diagnostic header: %s", report.DiagnosticText)
	}

	// Failure case: wrong text / low score
	items["cn_num"] = ocrEvalItemDetails{
		ID: "cn_num", OK: true,
		Results: []struct {
			Text  string  `json:"text"`
			Score float64 `json:"score"`
		}{{Text: "999", Score: 0.95}},
	}
	failReport := buildOCRCompatReport(selected, items, summary, maaworker.EvalOCRResponse{OK: true}, "webgpu:0", "Official", 50)
	if failReport.Passed || failReport.FailedCases != 1 {
		t.Fatalf("expected 1 failed case, got %+v", failReport)
	}
}

func TestTestOCRCompatibilityEndToEndWithFakeWorker(t *testing.T) {
	tmp := t.TempDir()
	resDir := filepath.Join(tmp, "maa", "resource")
	if err := os.MkdirAll(filepath.Join(resDir, "ocr_compat"), 0o755); err != nil {
		t.Fatal(err)
	}
	manifest := `{
		"version": 2,
		"cases": [
			{"id": "case_cn", "clients": ["Official"], "image": "ocr_compat/cn.png", "expected_texts": ["开始唤醒"], "min_score": 0.8},
			{"id": "case_en", "clients": ["YoStarEN"], "image": "ocr_compat/en.png", "expected_texts": ["Start"]}
		]
	}`
	if err := os.WriteFile(filepath.Join(resDir, "ocr_compat", "cases.json"), []byte(manifest), 0o644); err != nil {
		t.Fatal(err)
	}

	// Fake isolated one-shot worker over io.Pipe speaking NDJSON.
	client := maaworker.NewClient(func() (maaworker.Transport, error) {
		c2sR, c2sW := io.Pipe()
		s2cR, s2cW := io.Pipe()
		done := make(chan struct{})
		go func() {
			defer close(done)
			defer s2cW.Close()
			dec := json.NewDecoder(c2sR)
			enc := json.NewEncoder(s2cW)
			for {
				var req maaworker.Request
				if err := dec.Decode(&req); err != nil {
					return
				}
				switch req.Method {
				case maaworker.MethodEvalOCR:
					_ = enc.Encode(maaworker.Message{
						Kind: "event",
						ID:   req.ID,
						Event: &maacore.Event{
							MessageID: maacore.MsgSubTaskExtraInfo,
							Type:      "SubTaskExtraInfo",
							Raw:       json.RawMessage(`{"what":"OcrEvalItem","details":{"id":"case_cn","image":"ocr_compat/cn.png","ok":true,"elapsed_ms":8.5,"active_backend":"DirectML","results":[{"text":"开始唤醒","score":0.97}]}}`),
						},
					})
					_ = enc.Encode(maaworker.Message{
						Kind: "event",
						ID:   req.ID,
						Event: &maacore.Event{
							MessageID: maacore.MsgSubTaskExtraInfo,
							Type:      "SubTaskExtraInfo",
							Raw:       json.RawMessage(`{"what":"OcrEvalSummary","details":{"total":1,"all_ok":true,"word_ocr":{"active_backend":"DirectML","fell_back_to_cpu":false}}}`),
						},
					})
					rawResp, _ := json.Marshal(maaworker.EvalOCRResponse{OK: true})
					_ = enc.Encode(maaworker.Message{Kind: "response", ID: req.ID, Result: rawResp})
				case maaworker.MethodShutdown:
					_ = enc.Encode(maaworker.Message{Kind: "response", ID: req.ID, Result: json.RawMessage(`{}`)})
					return
				}
			}
		}()
		return &pipeTransport{in: c2sW, out: s2cR, closeR: c2sR, done: done}, nil
	})
	defer client.Close(context.Background())

	cfg := config.Config{Paths: config.Paths{DataDir: tmp}}
	svc := NewService(cfg, nil, client, nil, nil)
	gpu := "directml:0"
	report, err := svc.TestOCRCompatibility(context.Background(), OCRCompatOptions{GPUOCR: &gpu, ClientType: "Official"})
	if err != nil {
		t.Fatalf("TestOCRCompatibility failed: %v", err)
	}
	if !report.Passed || report.TotalCases != 1 || report.PassedCases != 1 {
		t.Fatalf("unexpected report: %+v", report)
	}
	if report.WordOCR == nil || report.WordOCR.ActiveBackend != "DirectML" {
		t.Fatalf("expected DirectML summary, got %+v", report.WordOCR)
	}
}

type pipeTransport struct {
	in     io.WriteCloser
	out    io.ReadCloser
	closeR io.Closer
	done   chan struct{}
}

func (p *pipeTransport) Stdin() io.Writer  { return p.in }
func (p *pipeTransport) Stdout() io.Reader { return p.out }
func (p *pipeTransport) Kill() error {
	_ = p.in.Close()
	_ = p.closeR.Close()
	return nil
}
func (p *pipeTransport) Wait() error {
	<-p.done
	return nil
}
