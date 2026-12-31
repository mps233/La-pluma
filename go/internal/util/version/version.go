package version

import (
	"strconv"
	"strings"
)

// Version is the current La Pluma application version.
// Release builds can override it via:
// -ldflags "-X github.com/mps233/la-pluma/go/internal/util/version.Version=1.2.3"
var Version = "1.3.11"

// Normalize strips any leading "v" prefix and surrounding whitespace.
func Normalize(raw string) string {
	s := strings.TrimSpace(raw)
	s = strings.TrimPrefix(s, "v")
	s = strings.TrimPrefix(s, "V")
	return strings.TrimSpace(s)
}

// Current returns the normalized current application version.
func Current() string {
	if v := Normalize(Version); v != "" {
		return v
	}
	return "0.0.0"
}

type parsedVersion struct {
	core       []int
	prerelease string
}

func parse(raw string) (parsedVersion, bool) {
	s := Normalize(raw)
	if s == "" {
		return parsedVersion{}, false
	}
	// Strip build metadata (+...)
	if idx := strings.IndexByte(s, '+'); idx >= 0 {
		s = s[:idx]
	}
	var pre string
	if idx := strings.IndexByte(s, '-'); idx >= 0 {
		pre = s[idx+1:]
		s = s[:idx]
	}
	parts := strings.Split(s, ".")
	if len(parts) == 0 {
		return parsedVersion{}, false
	}
	nums := make([]int, len(parts))
	for i, part := range parts {
		if part == "" {
			return parsedVersion{}, false
		}
		n, err := strconv.Atoi(part)
		if err != nil || n < 0 {
			return parsedVersion{}, false
		}
		nums[i] = n
	}
	return parsedVersion{core: nums, prerelease: pre}, true
}

// IsValid reports whether raw can be parsed as a semver-like version string.
func IsValid(raw string) bool {
	_, ok := parse(raw)
	return ok
}

// Compare compares two semver-like version strings.
// Returns 1 if a > b, -1 if a < b, 0 if equal or either side is unparseable.
// For sorting arbitrary version strings (including non-semver tags), use CompareOrder.
func Compare(a, b string) int {
	pa, okA := parse(a)
	pb, okB := parse(b)
	if !okA || !okB {
		return 0
	}
	return compareParsed(pa, pb)
}

// CompareOrder provides a strict weak ordering across all strings (suitable for
// slices.SortFunc). Valid semver strings always sort greater than invalid ones,
// and two invalid strings compare lexicographically by their normalized form.
func CompareOrder(a, b string) int {
	pa, okA := parse(a)
	pb, okB := parse(b)
	switch {
	case okA && okB:
		return compareParsed(pa, pb)
	case okA:
		return 1
	case okB:
		return -1
	default:
		return strings.Compare(Normalize(a), Normalize(b))
	}
}

func compareParsed(pa, pb parsedVersion) int {
	n := max(len(pa.core), len(pb.core))
	for i := range n {
		var va, vb int
		if i < len(pa.core) {
			va = pa.core[i]
		}
		if i < len(pb.core) {
			vb = pb.core[i]
		}
		if va != vb {
			if va > vb {
				return 1
			}
			return -1
		}
	}
	// Stable release > prerelease of same core version (e.g. 1.2.0 > 1.2.0-beta.1)
	if pa.prerelease == "" && pb.prerelease != "" {
		return 1
	}
	if pa.prerelease != "" && pb.prerelease == "" {
		return -1
	}
	if pa.prerelease == pb.prerelease {
		return 0
	}
	return comparePrerelease(pa.prerelease, pb.prerelease)
}

func comparePrerelease(a, b string) int {
	sa, sb := strings.Split(a, "."), strings.Split(b, ".")
	n := max(len(sa), len(sb))
	for i := range n {
		if i >= len(sa) {
			return -1
		}
		if i >= len(sb) {
			return 1
		}
		na, errA := strconv.Atoi(sa[i])
		nb, errB := strconv.Atoi(sb[i])
		switch {
		case errA == nil && errB == nil:
			if na != nb {
				if na > nb {
					return 1
				}
				return -1
			}
		case errA == nil:
			return -1
		case errB == nil:
			return 1
		default:
			if sa[i] != sb[i] {
				if sa[i] > sb[i] {
					return 1
				}
				return -1
			}
		}
	}
	return 0
}
