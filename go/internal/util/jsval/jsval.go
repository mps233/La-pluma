package jsval

import (
	"bytes"
	"encoding/json"
	"math"
	"strconv"
	"strings"
)

func Record(v any) map[string]any { r, _ := v.(map[string]any); return r }
func Array(v any) []any           { a, _ := v.([]any); return a }
func Text(v any) string           { s, _ := v.(string); return s }
func TextOK(v any) (string, bool) { s, ok := v.(string); return s, ok }

func toFloat(v any) (float64, bool) {
	switch t := v.(type) {
	case float64:
		return t, true
	case float32:
		return float64(t), true
	case int:
		return float64(t), true
	case int8:
		return float64(t), true
	case int16:
		return float64(t), true
	case int32:
		return float64(t), true
	case int64:
		return float64(t), true
	case uint:
		return float64(t), true
	case uint8:
		return float64(t), true
	case uint16:
		return float64(t), true
	case uint32:
		return float64(t), true
	case uint64:
		return float64(t), true
	default:
		return 0, false
	}
}

func formatInt(v any) (string, bool) {
	switch t := v.(type) {
	case int:
		return strconv.Itoa(t), true
	case int8:
		return strconv.FormatInt(int64(t), 10), true
	case int16:
		return strconv.FormatInt(int64(t), 10), true
	case int32:
		return strconv.FormatInt(int64(t), 10), true
	case int64:
		return strconv.FormatInt(t, 10), true
	case uint:
		return strconv.FormatUint(uint64(t), 10), true
	case uint8:
		return strconv.FormatUint(uint64(t), 10), true
	case uint16:
		return strconv.FormatUint(uint64(t), 10), true
	case uint32:
		return strconv.FormatUint(uint64(t), 10), true
	case uint64:
		return strconv.FormatUint(t, 10), true
	default:
		return "", false
	}
}

func String(v any) string {
	switch t := v.(type) {
	case nil:
		return "undefined"
	case string:
		return t
	case bool:
		return strconv.FormatBool(t)
	case json.Number:
		return t.String()
	case float64:
		return FormatFloat(t)
	case float32:
		return FormatFloat(float64(t))
	default:
		if s, ok := formatInt(v); ok {
			return s
		}
		return ""
	}
}

func StringJSON(v any) string {
	switch t := v.(type) {
	case nil:
		return "null"
	case []any:
		parts := make([]string, len(t))
		for i, item := range t {
			if item != nil {
				parts[i] = StringJSON(item)
			}
		}
		return strings.Join(parts, ",")
	case []string:
		return strings.Join(t, ",")
	case map[string]any:
		return "[object Object]"
	default:
		return String(v)
	}
}

func StringOrNullish(v any) string {
	if v == nil {
		return ""
	}
	return String(v)
}

func StringOrEmpty(v any) string {
	if !Truthy(v) {
		return ""
	}
	return String(v)
}

func Truthy(v any) bool {
	switch t := v.(type) {
	case nil:
		return false
	case bool:
		return t
	case string:
		return t != ""
	case json.Number:
		n, err := t.Float64()
		if err != nil && math.IsNaN(n) {
			return false
		}
		return !math.IsNaN(n) && n != 0
	default:
		if n, ok := toFloat(v); ok {
			return !math.IsNaN(n) && n != 0
		}
		return true
	}
}

func FormatFloat(v float64) string {
	if math.IsNaN(v) {
		return "NaN"
	}
	if math.IsInf(v, 1) {
		return "Infinity"
	}
	if math.IsInf(v, -1) {
		return "-Infinity"
	}
	if abs := math.Abs(v); abs != 0 && (abs < 1e-6 || abs >= 1e21) {
		return normalizeExponent(strconv.FormatFloat(v, 'g', -1, 64))
	}
	return strconv.FormatFloat(v, 'f', -1, 64)
}

func normalizeExponent(v string) string {
	idx := strings.LastIndexByte(v, 'e')
	if idx < 0 {
		return v
	}
	sign, digits := "", v[idx+1:]
	if strings.HasPrefix(digits, "-") || strings.HasPrefix(digits, "+") {
		sign, digits = digits[:1], digits[1:]
	}
	digits = strings.TrimLeft(digits, "0")
	if digits == "" {
		digits = "0"
	}
	return v[:idx+1] + sign + digits
}

func Number(v any) (float64, bool) {
	switch t := v.(type) {
	case nil:
		return 0, false
	case bool:
		if t {
			return 1, true
		}
		return 0, true
	case json.Number:
		n, err := t.Float64()
		return n, err == nil
	case float64:
		return t, !math.IsNaN(t)
	case string:
		s := strings.TrimSpace(t)
		switch s {
		case "":
			return 0, true
		case "Infinity", "+Infinity":
			return math.Inf(1), true
		case "-Infinity":
			return math.Inf(-1), true
		}
		n, err := strconv.ParseFloat(s, 64)
		return n, err == nil
	default:
		return toFloat(v)
	}
}

func NumberOrZero(v any) float64 {
	if n, ok := Number(v); ok {
		return n
	}
	return 0
}

func FiniteNumber(v any) (float64, bool) {
	n, ok := Number(v)
	if !ok || math.IsNaN(n) || math.IsInf(n, 0) {
		return 0, false
	}
	return n, true
}

func FiniteNumberOrNull(v any) (float64, bool) {
	if v == nil {
		return 0, true
	}
	return FiniteNumber(v)
}

func FiniteNumberOrZero(v any) float64 {
	if n, ok := FiniteNumber(v); ok {
		return n
	}
	return 0
}

func Numeric(v any) (float64, bool) {
	if num, ok := v.(json.Number); ok {
		n, err := num.Float64()
		return n, err == nil && !math.IsNaN(n) && !math.IsInf(n, 0)
	}
	n, ok := toFloat(v)
	return n, ok && !math.IsNaN(n) && !math.IsInf(n, 0)
}

func Integer(v any) (int, bool) {
	n, ok := FiniteNumber(v)
	if !ok || n != math.Trunc(n) {
		return 0, false
	}
	return int(n), true
}

func ParseJSON(data []byte) (any, error) {
	var v any
	err := DecodeJSON(data, &v)
	return v, err
}

func DecodeJSON(data []byte, target any) error {
	dec := json.NewDecoder(bytes.NewReader(data))
	dec.UseNumber()
	return dec.Decode(target)
}
