package quotes

import (
	"log/slog"
	"math"
	"math/rand/v2"
	"net/http"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"github.com/mps233/la-pluma/go/internal/config"
	apperrors "github.com/mps233/la-pluma/go/internal/util/errors"
	"github.com/mps233/la-pluma/go/internal/util/jsonstore"
	"github.com/mps233/la-pluma/go/internal/util/jsval"
)

const dataFileName = "operatorQuotes.json"

type OperatorQuote struct {
	OperatorID string `json:"operatorId"`
	Operator   string `json:"operator"`
	Quote      string `json:"quote"`
}

var OperatorIDs = map[string]string{
	"阿米娅": "char_002_amiya", "凯尔希": "char_003_kalts", "陈": "char_010_chen", "煌": "char_017_huang",
	"德克萨斯": "char_102_texas", "能天使": "char_103_angel", "推进之王": "char_112_siege", "W": "char_113_cqbw",
	"星熊": "char_136_hsguma", "拉普兰德": "char_140_whitew", "银灰": "char_172_svrash", "艾雅法拉": "char_180_amgoat",
	"塞雷娅": "char_202_demkni", "令": "char_2023_ling", "棘刺": "char_293_thorns", "史尔特尔": "char_350_surtr",
	"澄闪": "char_377_gdglow",
}

var DefaultQuotes = []OperatorQuote{
	{OperatorID: OperatorIDs["阿米娅"], Operator: "阿米娅", Quote: "今天也请多指教"},
	{OperatorID: OperatorIDs["凯尔希"], Operator: "凯尔希", Quote: "作战记录已归档"},
	{OperatorID: OperatorIDs["陈"], Operator: "陈", Quote: "任务简报已经确认"},
	{OperatorID: OperatorIDs["煌"], Operator: "煌", Quote: "队伍状态不错"},
	{OperatorID: OperatorIDs["能天使"], Operator: "能天使", Quote: "补给检查完成"},
	{OperatorID: OperatorIDs["银灰"], Operator: "银灰", Quote: "战术安排已就绪"},
	{OperatorID: OperatorIDs["艾雅法拉"], Operator: "艾雅法拉", Quote: "数据采集稳定"},
	{OperatorID: OperatorIDs["塞雷娅"], Operator: "塞雷娅", Quote: "防护流程正常"},
	{OperatorID: OperatorIDs["星熊"], Operator: "星熊", Quote: "防线已经架好"},
	{OperatorID: OperatorIDs["推进之王"], Operator: "推进之王", Quote: "行动前先确认队形"},
	{OperatorID: OperatorIDs["德克萨斯"], Operator: "德克萨斯", Quote: "通讯频道保持畅通"},
	{OperatorID: OperatorIDs["拉普兰德"], Operator: "拉普兰德", Quote: "这次行动会很有趣"},
	{OperatorID: OperatorIDs["令"], Operator: "令", Quote: "今日也宜从容落子"},
	{OperatorID: OperatorIDs["棘刺"], Operator: "棘刺", Quote: "药剂和装备都已备齐"},
	{OperatorID: OperatorIDs["史尔特尔"], Operator: "史尔特尔", Quote: "别让目标等太久"},
	{OperatorID: OperatorIDs["W"], Operator: "W", Quote: "装置都在正确位置"},
	{OperatorID: OperatorIDs["澄闪"], Operator: "澄闪", Quote: "信号稳定，可以开始"},
}

type Options struct {
	Paths  config.Paths
	Logger *slog.Logger
	Now    func() time.Time
	Random func(n int) int
}

type Service struct {
	path     string
	logger   *slog.Logger
	now      func() time.Time
	random   func(n int) int
	mutateMu sync.Mutex
}

func New(paths config.Paths, logger *slog.Logger) *Service {
	return NewWithOptions(Options{Paths: paths, Logger: logger})
}

func NewWithOptions(options Options) *Service {
	s := &Service{path: filepath.Join(options.Paths.DataDir, "operatorQuotes.json"), logger: slog.Default(), now: time.Now, random: rand.IntN}
	if options.Logger != nil {
		s.logger = options.Logger
	}
	if options.Now != nil {
		s.now = options.Now
	}
	if options.Random != nil {
		s.random = options.Random
	}
	return s
}

func (s *Service) Load() []OperatorQuote {
	value, err := jsonstore.Read(s.path, nil)
	if err != nil {
		s.logger.Error("读取干员台词数据失败", "error", err)
		return append([]OperatorQuote(nil), DefaultQuotes...)
	}
	if quotes := NormalizeQuotes(value); len(quotes) > 0 {
		return quotes
	}
	return append([]OperatorQuote(nil), DefaultQuotes...)
}

func (s *Service) SaveQuotes(quotes []OperatorQuote) error {
	if err := jsonstore.Write(s.path, quotes, true); err != nil {
		return apperrors.WithStatus("OPERATOR_QUOTES_SAVE_FAILED", "保存干员台词数据失败", http.StatusInternalServerError, false, map[string]any{"path": s.path, "error": err.Error()})
	}
	return nil
}

func (s *Service) GetAllQuotes() []OperatorQuote { return s.Load() }

func (s *Service) GetDailyQuote() OperatorQuote {
	quotes, now := s.Load(), s.now()
	start := time.Date(now.Year(), time.January, 0, 0, 0, 0, 0, now.Location())
	day := max(int(math.Floor(now.Sub(start).Hours()/24)), 0)
	return quotes[day%len(quotes)]
}

func (s *Service) GetRandomQuote() OperatorQuote {
	quotes := s.Load()
	idx := s.random(len(quotes))
	if idx < 0 || idx >= len(quotes) {
		idx = 0
	}
	return quotes[idx]
}

func (s *Service) GetQuoteByOperator(operator string) (OperatorQuote, bool) {
	for _, q := range s.Load() {
		if q.Operator == operator {
			return q, true
		}
	}
	return OperatorQuote{}, false
}

func (s *Service) AddQuote(quote OperatorQuote) ([]OperatorQuote, error) {
	s.mutateMu.Lock()
	defer s.mutateMu.Unlock()
	quotes := append(s.Load(), quote)
	if err := s.SaveQuotes(quotes); err != nil {
		return nil, err
	}
	return quotes, nil
}

func (s *Service) UpdateQuote(operator, newQuote string) (OperatorQuote, bool, error) {
	s.mutateMu.Lock()
	defer s.mutateMu.Unlock()
	quotes := s.Load()
	for i := range quotes {
		if quotes[i].Operator == operator {
			quotes[i].Quote = newQuote
			if err := s.SaveQuotes(quotes); err != nil {
				return OperatorQuote{}, false, err
			}
			return quotes[i], true, nil
		}
	}
	return OperatorQuote{}, false, nil
}

func (s *Service) DeleteQuote(operator string) ([]OperatorQuote, error) {
	s.mutateMu.Lock()
	defer s.mutateMu.Unlock()
	filtered := []OperatorQuote{}
	for _, q := range s.Load() {
		if q.Operator != operator {
			filtered = append(filtered, q)
		}
	}
	if err := s.SaveQuotes(filtered); err != nil {
		return nil, err
	}
	return filtered, nil
}

func NormalizeQuotes(value any) []OperatorQuote {
	items, ok := value.([]any)
	if !ok {
		return []OperatorQuote{}
	}
	orDefault := func(v, fb any) any {
		if jsval.Truthy(v) {
			return v
		}
		return fb
	}
	quotes := make([]OperatorQuote, 0, len(items))
	for _, item := range items {
		rec, ok := item.(map[string]any)
		if !ok {
			continue
		}
		op := strings.TrimSpace(jsval.StringJSON(orDefault(rec["operator"], "")))
		q := strings.TrimSpace(jsval.StringJSON(orDefault(rec["quote"], "")))
		if op == "" || q == "" {
			continue
		}
		opID := strings.TrimSpace(jsval.StringJSON(orDefault(rec["operatorId"], OperatorIDs[op])))
		quotes = append(quotes, OperatorQuote{OperatorID: opID, Operator: op, Quote: q})
	}
	return quotes
}
