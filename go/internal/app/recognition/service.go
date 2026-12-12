package recognition

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"time"

	"golang.org/x/text/collate"
	"golang.org/x/text/language"

	"github.com/mps233/la-pluma/go/internal/config"
	"github.com/mps233/la-pluma/go/internal/domain/snapshot"
	"github.com/mps233/la-pluma/go/internal/infra/maa/results"
	apperrors "github.com/mps233/la-pluma/go/internal/util/errors"
	"github.com/mps233/la-pluma/go/internal/util/jsonstore"
	"github.com/mps233/la-pluma/go/internal/util/jsval"
	"github.com/mps233/la-pluma/go/internal/util/timefmt"
)

type Payload map[string]any
type Task string

const (
	TaskDepot   Task = "DepotInfo"
	TaskOperBox Task = "OperBoxInfo"
)

type Request struct {
	LogPath    string
	LogContent *string
	DataDir    string
	Payloads   []Payload
}

type DepotItem = snapshot.DepotItem
type DepotOutput = snapshot.DepotOutput
type OperBoxRecord = snapshot.OperBoxRecord
type OperBoxOutput = snapshot.OperBoxOutput

type DepotData struct {
	Path      string      `json:"path"`
	ItemCount int         `json:"itemCount"`
	Items     []DepotItem `json:"items"`
	Complete  bool        `json:"complete"`
}
type DepotResult struct {
	Data    DepotData
	Output  DepotOutput
	Written bool
}
type OperBoxData struct {
	Path           string          `json:"path"`
	OperCount      int             `json:"operCount"`
	TotalOperCount int             `json:"totalOperCount"`
	Data           []any           `json:"data"`
	AllOpers       []OperBoxRecord `json:"allOpers"`
}
type OperBoxResult struct {
	Data    OperBoxData
	Output  OperBoxOutput
	Written bool
}
type OperatorSummary struct {
	ID         string  `json:"id"`
	Name       string  `json:"name"`
	Rarity     float64 `json:"rarity"`
	Profession any     `json:"profession"`
	Position   any     `json:"position"`
}

type LogReader interface {
	ReadLog(ctx context.Context, path string) (string, error)
}
type FileLogReader struct{}

func (FileLogReader) ReadLog(ctx context.Context, path string) (string, error) {
	if err := ctx.Err(); err != nil {
		return "", err
	}
	data, err := os.ReadFile(path)
	return string(data), err
}

type Executor interface {
	Payloads(ctx context.Context, task Task, request Request) ([]Payload, error)
}
type LogExecutor struct {
	Reader  LogReader
	LogPath string
}

func NewLogExecutor(reader LogReader, logPath string) *LogExecutor {
	if reader == nil {
		reader = FileLogReader{}
	}
	return &LogExecutor{Reader: reader, LogPath: logPath}
}

func (e *LogExecutor) Payloads(ctx context.Context, task Task, req Request) ([]Payload, error) {
	logPath := req.LogPath
	if logPath == "" {
		logPath = e.LogPath
	}
	var content string
	if req.LogContent != nil {
		content = *req.LogContent
	} else {
		r := e.Reader
		if r == nil {
			r = FileLogReader{}
		}
		var err error
		if content, err = r.ReadLog(ctx, logPath); err != nil {
			return nil, err
		}
	}
	return ExtractCallbackPayloads(content, string(task)), nil
}

type Options struct {
	Paths     config.Paths
	LogReader LogReader
	Executor  Executor
	Logger    *slog.Logger
	Now       func() time.Time
}

type Service struct {
	paths          config.Paths
	executor       Executor
	logger         *slog.Logger
	now            func() time.Time
	defaultLogPath string
}

func New(o Options) *Service {
	if o.Logger == nil {
		o.Logger = slog.Default()
	}
	if o.Now == nil {
		o.Now = time.Now
	}
	defaultLogPath := filepath.Join(o.Paths.MaaStateDir, "debug", "asst.log")
	exec := o.Executor
	if exec == nil {
		exec = NewLogExecutor(o.LogReader, defaultLogPath)
	}
	return &Service{paths: o.Paths, executor: exec, logger: o.Logger, now: o.Now, defaultLogPath: defaultLogPath}
}

func ExtractCallbackPayloads(logContent, what string) []Payload {
	out := make([]Payload, 0)
	for _, ev := range results.ParseMaaCallbackPayloads(logContent) {
		if ev.What != what {
			continue
		}
		details := ev.Details
		if details == nil {
			details = map[string]any{}
		}
		out = append(out, Payload{"what": ev.What, "class": ev.Class, "taskchain": ev.Taskchain, "details": details})
	}
	return out
}

type RecognitionPayloadSelection struct {
	Payload  Payload
	Complete bool
}

func SelectRecognitionPayload(payloads []Payload, hasPayload func(Payload) bool) *RecognitionPayloadSelection {
	for i := len(payloads) - 1; i >= 0; i-- {
		if payloadDetails(payloads[i])["done"] == true && hasPayload(payloads[i]) {
			return &RecognitionPayloadSelection{Payload: payloads[i], Complete: true}
		}
	}
	for i := len(payloads) - 1; i >= 0; i-- {
		if hasPayload(payloads[i]) {
			return &RecognitionPayloadSelection{Payload: payloads[i], Complete: false}
		}
	}
	return nil
}

func ParseDepotPayloadData(details any) (any, error) {
	rec, ok := details.(map[string]any)
	if !ok {
		return nil, nil
	}
	switch v := rec["data"].(type) {
	case string:
		dec := json.NewDecoder(bytes.NewReader([]byte(v)))
		dec.UseNumber()
		var parsed, extra any
		if err := dec.Decode(&parsed); err != nil {
			return nil, err
		}
		if err := dec.Decode(&extra); err != io.EOF {
			if err == nil {
				return nil, io.ErrUnexpectedEOF
			}
			return nil, err
		}
		switch parsed.(type) {
		case map[string]any, []any:
			return parsed, nil
		}
		return nil, nil
	case map[string]any:
		return v, nil
	default:
		return nil, nil
	}
}

func payloadDetails(p Payload) map[string]any {
	if d, ok := p["details"].(map[string]any); ok {
		return d
	}
	return map[string]any{}
}

func recErr(code, msg string, status int, logPath string) *apperrors.Error {
	return apperrors.WithStatus(code, msg, status, true, map[string]any{"logPath": logPath})
}

func (s *Service) loadPayloads(ctx context.Context, task Task, req Request) (string, []Payload, error) {
	logPath := req.LogPath
	if logPath == "" {
		logPath = s.defaultLogPath
	}
	if req.Payloads != nil {
		return logPath, req.Payloads, nil
	}
	payloads, err := s.executor.Payloads(ctx, task, req)
	return logPath, payloads, err
}

func (s *Service) outputPath(req Request, file string) string {
	dir := req.DataDir
	if dir == "" {
		dir = s.paths.DataDir
	}
	return filepath.Join(dir, file)
}

func (s *Service) RecognizeDepot(ctx context.Context) (*DepotResult, error) {
	return s.RecognizeDepotRequest(ctx, Request{})
}

func (s *Service) RecognizeDepotRequest(ctx context.Context, req Request) (*DepotResult, error) {
	logPath, payloads, err := s.loadPayloads(ctx, TaskDepot, req)
	if err != nil {
		return nil, recErr("AGENT_DEPOT_LOG_UNAVAILABLE", "无法读取 MAA 日志: "+err.Error(), http.StatusInternalServerError, logPath)
	}
	if len(payloads) == 0 {
		return nil, recErr("AGENT_DEPOT_NOT_FOUND", "MAA 日志中未找到仓库识别结果，请先运行仓库识别任务", http.StatusNotFound, logPath)
	}
	sel := SelectRecognitionPayload(payloads, func(p Payload) bool {
		switch payloadDetails(p)["data"].(type) {
		case string, map[string]any:
			return true
		}
		return false
	})
	if sel == nil {
		return nil, recErr("AGENT_DEPOT_DATA_EMPTY", "仓库识别结果为空，请重新运行仓库识别任务", http.StatusUnprocessableEntity, logPath)
	}
	depotData, err := ParseDepotPayloadData(payloadDetails(sel.Payload))
	if err != nil {
		return nil, recErr("AGENT_DEPOT_PARSE_FAILED", "仓库识别数据解析失败: "+err.Error(), http.StatusInternalServerError, logPath)
	}
	entries := depotEntries(depotData)
	if len(entries) == 0 {
		return nil, recErr("AGENT_DEPOT_DATA_EMPTY", "仓库识别结果为空，请重新运行仓库识别任务", http.StatusUnprocessableEntity, logPath)
	}
	db := s.loadItemDatabase()
	items := make([]DepotItem, len(entries))
	for i, e := range entries {
		items[i] = db.buildItem(e.ID, e.Count)
	}
	sort.SliceStable(items, func(i, j int) bool { return items[i].SortID < items[j].SortID })
	outPath := s.outputPath(req, config.DepotFile)
	out := DepotOutput{Timestamp: timefmt.FormatMillis(s.now()), Source: "maa", ItemCount: len(entries), Items: items, Complete: sel.Complete}
	if err := jsonstore.Write(outPath, out, true); err != nil {
		return nil, recErr("AGENT_DEPOT_PROCESSING_FAILED", "解析仓库数据失败: "+err.Error(), http.StatusInternalServerError, logPath)
	}
	return &DepotResult{Data: DepotData{Path: outPath, ItemCount: len(entries), Items: items, Complete: sel.Complete}, Output: out, Written: true}, nil
}

func (s *Service) RecognizeOperBox(ctx context.Context) (*OperBoxResult, error) {
	return s.RecognizeOperBoxRequest(ctx, Request{})
}

func (s *Service) RecognizeOperBoxRequest(ctx context.Context, req Request) (*OperBoxResult, error) {
	logPath, payloads, err := s.loadPayloads(ctx, TaskOperBox, req)
	if err != nil {
		return nil, recErr("AGENT_OPERBOX_LOG_UNAVAILABLE", "无法读取 MAA 日志: "+err.Error(), http.StatusInternalServerError, logPath)
	}
	if len(payloads) == 0 {
		return nil, recErr("AGENT_OPERBOX_NOT_FOUND", "MAA 日志中未找到干员识别结果，请先运行干员识别任务", http.StatusNotFound, logPath)
	}
	sel := SelectRecognitionPayload(payloads, func(p Payload) bool {
		_, ok := payloadDetails(p)["own_opers"].([]any)
		return ok
	})
	if sel == nil {
		return nil, recErr("AGENT_OPERBOX_DATA_EMPTY", "干员识别结果为空，请重新运行干员识别任务", http.StatusUnprocessableEntity, logPath)
	}
	if !sel.Complete {
		return nil, recErr("AGENT_OPERBOX_RECOGNITION_INCOMPLETE", "干员识别未完成，未覆盖已有数据，请重试", http.StatusConflict, logPath)
	}
	details := payloadDetails(sel.Payload)
	opers, _ := details["own_opers"].([]any)
	if opers == nil {
		opers = []any{}
	}
	var allOpers []OperBoxRecord
	appendOper := func(raw any, own bool) {
		rec := jsval.Record(raw)
		id, ok := rec["id"].(string)
		if !ok || id == "" {
			return
		}
		name, ok := nonEmptyString(rec["name"])
		if !ok {
			name = id
		}
		allOpers = append(allOpers, OperBoxRecord{ID: id, Name: name, Rarity: jsval.FiniteNumberOrZero(rec["rarity"]), Own: own})
	}
	if allRaw, ok := details["all_opers"].([]any); ok {
		allOpers = make([]OperBoxRecord, 0, len(allRaw))
		for _, oper := range allRaw {
			own, _ := jsval.Record(oper)["own"].(bool)
			appendOper(oper, own)
		}
	} else {
		allOpers = make([]OperBoxRecord, 0, len(opers))
		for _, oper := range opers {
			appendOper(oper, true)
		}
	}
	outPath := s.outputPath(req, config.OperBoxFile)
	out := OperBoxOutput{Timestamp: timefmt.FormatMillis(s.now()), Source: "maa", OperCount: len(opers), TotalOperCount: len(allOpers), Data: opers, AllOpers: allOpers}
	if err := jsonstore.Write(outPath, out, true); err != nil {
		return nil, recErr("AGENT_OPERBOX_PROCESSING_FAILED", "解析干员数据失败: "+err.Error(), http.StatusInternalServerError, logPath)
	}
	return &OperBoxResult{Data: OperBoxData{Path: outPath, OperCount: len(opers), TotalOperCount: len(allOpers), Data: opers, AllOpers: allOpers}, Output: out, Written: true}, nil
}

// --- Resources & ordering helpers ---

var provisionalOperatorPattern = regexp.MustCompile(`^char_[56]\d{2}_`)

type itemDatabase struct {
	items map[string]any
	table map[string]any
}

func (s *Service) loadItemDatabase() *itemDatabase {
	idx, err1 := jsonstore.Read(filepath.Join(s.paths.MaaDataDir, "resource", "item_index.json"), map[string]any{})
	tbl, err2 := jsonstore.Read(filepath.Join(s.paths.MaaDataDir, "resource", "gamedata", "excel", "item_table.json"), map[string]any{})
	if err1 != nil || err2 != nil {
		return nil
	}
	return &itemDatabase{items: jsval.Record(idx), table: jsval.Record(jsval.Record(tbl)["items"])}
}

func (db *itemDatabase) buildItem(id string, count any) DepotItem {
	item := DepotItem{ID: id, Name: "未知物品 (" + id + ")", Count: count, IconID: id, ClassifyType: "UNKNOWN", SortID: 999999}
	if db == nil {
		return item
	}
	raw, found := db.items[id]
	if !found {
		return item
	}
	rec, tbl := jsval.Record(raw), jsval.Record(db.table[id])
	pickStr := func(key, fallback string) string {
		if v, ok := nonEmptyString(rec[key]); ok {
			return v
		}
		if v, ok := nonEmptyString(tbl[key]); ok {
			return v
		}
		return fallback
	}
	item.Name = pickStr("name", "物品_"+id)
	if v, ok := nonEmptyString(tbl["iconId"]); ok {
		item.IconID = v
	}
	item.ClassifyType = pickStr("classifyType", "UNKNOWN")
	if v, ok := jsval.Numeric(rec["sortId"]); ok {
		item.SortID = v
	} else if v, ok := jsval.Numeric(tbl["sortId"]); ok {
		item.SortID = v
	}
	if v, ok := rec["icon"].(string); ok {
		item.Icon = v
	}
	return item
}

func nonEmptyString(v any) (string, bool) {
	t, ok := jsval.TextOK(v)
	return t, ok && t != ""
}

func (s *Service) GetAllOperators() ([]OperatorSummary, error) {
	path := filepath.Join(s.paths.MaaDataDir, "resource", "battle_data.json")
	value, err := jsonstore.Read(path, nil)
	if err != nil {
		return nil, apperrors.WithStatus("AGENT_OPERATOR_CATALOG_UNAVAILABLE", "加载所有干员失败: "+err.Error(), http.StatusInternalServerError, false, map[string]any{"path": path})
	}
	chars := jsval.Record(jsval.Record(value)["chars"])
	if chars == nil {
		return nil, apperrors.WithStatus("AGENT_OPERATOR_CATALOG_UNAVAILABLE", "加载所有干员失败: "+errors.New("无法读取干员数据").Error(), http.StatusInternalServerError, false, map[string]any{"path": path})
	}
	ops := make([]OperatorSummary, 0, len(chars))
	for id, raw := range chars {
		if !strings.HasPrefix(id, "char_") || provisionalOperatorPattern.MatchString(id) {
			continue
		}
		ch := jsval.Record(raw)
		name, ok := nonEmptyString(ch["name"])
		if !ok {
			name = id
		}
		ops = append(ops, OperatorSummary{ID: id, Name: name, Rarity: jsval.FiniteNumberOrZero(ch["rarity"]), Profession: ch["profession"], Position: ch["position"]})
	}
	collator := collate.New(language.Chinese)
	sort.SliceStable(ops, func(i, j int) bool {
		if ops[i].Rarity != ops[j].Rarity {
			return ops[i].Rarity > ops[j].Rarity
		}
		if c := collator.CompareString(ops[i].Name, ops[j].Name); c != 0 {
			return c < 0
		}
		return ops[i].ID < ops[j].ID
	})
	return ops, nil
}

type depotEntry struct {
	ID    string
	Count any
}

func depotEntries(data any) []depotEntry {
	switch v := data.(type) {
	case []any:
		out := make([]depotEntry, len(v))
		for i, c := range v {
			out[i] = depotEntry{strconv.Itoa(i), c}
		}
		return out
	case map[string]any:
		keys := make([]string, 0, len(v))
		for k := range v {
			keys = append(keys, k)
		}
		jsIdx := func(k string) (uint64, bool) {
			if k == "" || (len(k) > 1 && k[0] == '0') {
				return 0, false
			}
			n, err := strconv.ParseUint(k, 10, 64)
			return n, err == nil && n <= 9007199254740991
		}
		sort.Slice(keys, func(i, j int) bool {
			li, lok := jsIdx(keys[i])
			ri, rok := jsIdx(keys[j])
			if lok && rok {
				return li < ri
			}
			if lok != rok {
				return lok
			}
			return keys[i] < keys[j]
		})
		out := make([]depotEntry, len(keys))
		for i, k := range keys {
			out[i] = depotEntry{k, v[k]}
		}
		return out
	default:
		return nil
	}
}
