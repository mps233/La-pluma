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

func TestCompareOrderAndIsValid(t *testing.T) {
	if !IsValid("v1.2.3-beta.1") || IsValid("not-a-ver") || IsValid("") {
		t.Fatal("unexpected IsValid results")
	}
	if CompareOrder("1.0.0", "not-a-ver") <= 0 {
		t.Fatal("valid version must sort greater than invalid")
	}
	if CompareOrder("not-a-ver", "1.0.0") >= 0 {
		t.Fatal("invalid version must sort less than valid")
	}
	if CompareOrder("alpha", "beta") >= 0 {
		t.Fatal("invalid versions should compare lexicographically")
	}
}

func FuzzCompareOrder(f *testing.F) {
	f.Add("1.0.0-alpha.1", "1.0.0-alpha.beta", "1.0.0-beta")
	f.Add("0", "A", "10")
	f.Add("v1.1.8", "1.1.9", "nightly")
	f.Add("999999999999999999999999.0.0", "1.0.0", "")

	f.Fuzz(func(t *testing.T, a, b, c string) {
		ab := CompareOrder(a, b)
		ba := CompareOrder(b, a)
		if ab != -ba {
			t.Fatalf("antisymmetry violated: %q vs %q -> %d / %d", a, b, ab, ba)
		}
		if CompareOrder(a, a) != 0 {
			t.Fatalf("reflexivity violated for %q", a)
		}
		bc := CompareOrder(b, c)
		ac := CompareOrder(a, c)
		if ab <= 0 && bc <= 0 && ac > 0 {
			t.Fatalf("transitivity violated: %q <= %q <= %q, got CompareOrder(%q,%q)=%d", a, b, c, a, c, ac)
		}
		if ab == 0 && bc == 0 && ac != 0 {
			t.Fatalf("equivalence transitivity violated: %q == %q == %q, got %d", a, b, c, ac)
		}
	})
}

func BenchmarkCompare(b *testing.B) {
	for b.Loop() {
		_ = Compare("v1.12.3-beta.2+20261225", "v1.12.3-beta.10+20261226")
	}
}
