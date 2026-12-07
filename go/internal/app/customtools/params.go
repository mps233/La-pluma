package customtools

import (
	"math"
	"reflect"
	"strings"

	"github.com/mps233/la-pluma/go/internal/util/jsval"
)

// normalizePixelPaint mirrors normalizePixelPaint() in the Node service. It
// returns the exact pixel_paint object written to the MAA task file.
func normalizePixelPaint(source map[string]any) (map[string]any, error) {
	const invalidToolID = "pixel-paint"

	rawGroups, ok := source["groups"]
	if !ok {
		return nil, invalidParamsError(invalidToolID, "pixel_paint.groups 必须是非空数组", nil)
	}
	groups, ok := toSlice(rawGroups)
	if !ok || len(groups) == 0 {
		return nil, invalidParamsError(invalidToolID, "pixel_paint.groups 必须是非空数组", nil)
	}

	normalizedGroups := make([]any, 0, len(groups))
	for index, rawGroup := range groups {
		group, ok := toRecord(rawGroup)
		if !ok {
			group = map[string]any{}
		}

		colorRaw, hasColor := group["color"]
		color, colorOK := integerValue(colorRaw)
		if !hasColor || !colorOK || color < 0 || color > 39 {
			return nil, invalidParamsError(invalidToolID,
				"第 "+itoa(index+1)+" 组的 color 必须是 0-39 的整数", nil)
		}

		rawPoints, hasPoints := group["points"]
		points, pointsOK := toSlice(rawPoints)
		if !hasPoints || !pointsOK || len(points) == 0 {
			return nil, invalidParamsError(invalidToolID,
				"第 "+itoa(index+1)+" 组的 points 必须是非空数组", nil)
		}

		normalizedPoints := make([]any, 0, len(points))
		for _, rawPoint := range points {
			values, ok := toSlice(rawPoint)
			if !ok || len(values) != 2 {
				return nil, invalidParamsError(invalidToolID, "points 的每一项必须是 [x, y]", nil)
			}
			x, xOK := integerValue(values[0])
			y, yOK := integerValue(values[1])
			if !xOK || !yOK || x < 0 || x > 23 || y < 0 || y > 23 {
				return nil, invalidParamsError(invalidToolID, "points 坐标必须是 0-23 的整数", nil)
			}
			normalizedPoints = append(normalizedPoints, []any{x, y})
		}

		normalizedGroups = append(normalizedGroups, map[string]any{
			"color":  color,
			"points": normalizedPoints,
		})
	}

	result := map[string]any{"groups": normalizedGroups}
	if swipe, ok := source["swipe"]; ok {
		result["swipe"] = jsval.Truthy(swipe)
	}
	if rawDelay, ok := source["grid_delay"]; ok {
		delay, delayOK := integerValue(rawDelay)
		if !delayOK || delay < 0 || delay > 1000 {
			return nil, invalidParamsError(invalidToolID, "grid_delay 必须是 0-1000 的整数", nil)
		}
		result["grid_delay"] = delay
	}
	return result, nil
}

// normalizeBlacklist mirrors normalizeBlacklist(): strings only, trimmed,
// empty values dropped, de-duplicated in insertion order and capped at 100.
func normalizeBlacklist(source map[string]any) (map[string]any, error) {
	raw, ok := source["blacklist"]
	if !ok {
		raw = []any{}
	}
	items, ok := toSlice(raw)
	if !ok {
		return nil, invalidParamsError("event-shop-blacklist", "event_shop.blacklist 必须是字符串数组", nil)
	}

	seen := make(map[string]struct{}, len(items))
	blacklist := make([]string, 0, len(items))
	for _, item := range items {
		name, ok := item.(string)
		if !ok {
			return nil, invalidParamsError("event-shop-blacklist", "event_shop.blacklist 必须是字符串数组", nil)
		}
		name = strings.TrimSpace(name)
		if name == "" {
			continue
		}
		if _, exists := seen[name]; exists {
			continue
		}
		seen[name] = struct{}{}
		blacklist = append(blacklist, name)
		if len(blacklist) == 100 {
			break
		}
	}
	return map[string]any{"blacklist": blacklist}, nil
}

func cloneRecord(source map[string]any) map[string]any {
	cloned := make(map[string]any, len(source))
	for key, value := range source {
		cloned[key] = value
	}
	return cloned
}

func toRecord(value any) (map[string]any, bool) {
	if value == nil {
		return nil, false
	}
	if record, ok := value.(map[string]any); ok {
		return record, true
	}
	reflected := reflect.ValueOf(value)
	if reflected.Kind() != reflect.Map || reflected.Type().Key().Kind() != reflect.String {
		return nil, false
	}
	record := make(map[string]any, reflected.Len())
	iterator := reflected.MapRange()
	for iterator.Next() {
		record[iterator.Key().String()] = iterator.Value().Interface()
	}
	return record, true
}

func toSlice(value any) ([]any, bool) {
	if value == nil {
		return nil, false
	}
	if items, ok := value.([]any); ok {
		return items, true
	}
	reflected := reflect.ValueOf(value)
	if reflected.Kind() != reflect.Slice && reflected.Kind() != reflect.Array {
		return nil, false
	}
	items := make([]any, 0, reflected.Len())
	for index := 0; index < reflected.Len(); index++ {
		items = append(items, reflected.Index(index).Interface())
	}
	return items, true
}

func integerValue(value any) (int, bool) {
	number, ok := jsval.FiniteNumberOrNull(value)
	if !ok || math.Trunc(number) != number {
		return 0, false
	}
	if number < -1e15 || number > 1e15 {
		return 0, false
	}
	return int(number), true
}
