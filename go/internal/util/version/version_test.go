package version

import "testing"

func TestNormalize(t *testing.T) {
	cases := map[string]string{
		"v1.1.2":   "1.1.2",
		" V1.2.0 ": "1.2.0",
		"1.1.2":    "1.1.2",
		"  ":       "",
	}
	for in, want := range cases {
		if got := Normalize(in); got != want {
			t.Errorf("Normalize(%q) = %q, want %q", in, got, want)
		}
	}
}

func TestCompare(t *testing.T) {
	cases := []struct {
		a, b string
		want int
	}{
		{"1.1.3", "1.1.2", 1},
		{"v1.1.2", "1.1.2", 0},
		{"1.1.2", "1.2.0", -1},
		{"1.10.0", "1.2.9", 1},
		{"1.2.0", "1.2.0-beta.1", 1},
		{"1.2.0-beta.2", "1.2.0-beta.1", 1},
		{"1.2.0-beta.1", "1.2.0", -1},
		{"not-a-ver", "1.1.2", 0},
	}
	for _, tc := range cases {
		if got := Compare(tc.a, tc.b); got != tc.want {
			t.Errorf("Compare(%q, %q) = %d, want %d", tc.a, tc.b, got, tc.want)
		}
	}
}
