package desktophelper

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/mps233/la-pluma/go/internal/infra/httpclient"
)

type stubRoundTripper func(*http.Request) (*http.Response, error)

func (f stubRoundTripper) RoundTrip(req *http.Request) (*http.Response, error) { return f(req) }

func TestDownloadVerifiedUpdateFileMirrorRequiresValidSHA256(t *testing.T) {
	t.Cleanup(func() {
		_ = httpclient.SetNetworkConfig(httpclient.NetworkConfig{GitHubMirrorMode: httpclient.MirrorModeAuto})
	})
	if err := httpclient.SetNetworkConfig(httpclient.NetworkConfig{
		GitHubMirrorMode: httpclient.MirrorModeCustom,
		GitHubMirrorURL:  "https://mirror.example.com/",
	}); err != nil {
		t.Fatal(err)
	}

	payload := []byte("fake-release-zip-bytes")
	sum := sha256.Sum256(payload)
	sumHex := hex.EncodeToString(sum[:])

	client := &http.Client{
		Transport: stubRoundTripper(func(req *http.Request) (*http.Response, error) {
			switch {
			case strings.HasPrefix(req.URL.String(), "https://mirror.example.com/https://github.com/mps233/La-pluma/releases/download/v1.3.6/SHA256SUMS.txt"):
				return &http.Response{
					StatusCode: http.StatusOK,
					Body:       io.NopCloser(strings.NewReader(sumHex + "  La-Pluma-1.3.6.zip\n")),
				}, nil
			case strings.HasPrefix(req.URL.String(), "https://mirror.example.com/https://github.com/mps233/La-pluma/releases/download/v1.3.6/La-Pluma-1.3.6.zip"):
				return &http.Response{
					StatusCode:    http.StatusOK,
					ContentLength: int64(len(payload)),
					Body:          io.NopCloser(strings.NewReader(string(payload))),
				}, nil
			default:
				return &http.Response{
					StatusCode: http.StatusBadGateway,
					Body:       io.NopCloser(strings.NewReader("blocked")),
				}, nil
			}
		}),
	}

	assetURL := "https://github.com/mps233/La-pluma/releases/download/v1.3.6/La-Pluma-1.3.6.zip"
	sumsURL := "https://github.com/mps233/La-pluma/releases/download/v1.3.6/SHA256SUMS.txt"

	// Without checksumsURL, mirror download must be rejected.
	targetNoSum := filepath.Join(t.TempDir(), "La-Pluma-1.3.6.zip")
	if err := DownloadVerifiedUpdateFile(context.Background(), client, assetURL, "La-Pluma-1.3.6.zip", "", targetNoSum, nil); err == nil {
		t.Fatal("expected error when downloading from mirror without checksumsURL")
	}
	if _, err := os.Stat(targetNoSum); !os.IsNotExist(err) {
		t.Fatalf("unverified file should not exist at %s", targetNoSum)
	}

	// With matching checksumsURL, mirror download succeeds and verifies SHA256.
	targetOK := filepath.Join(t.TempDir(), "La-Pluma-1.3.6.zip")
	if err := DownloadVerifiedUpdateFile(context.Background(), client, assetURL, "La-Pluma-1.3.6.zip", sumsURL, targetOK, nil); err != nil {
		t.Fatalf("expected verified mirror download to succeed, got %v", err)
	}
	got, err := os.ReadFile(targetOK)
	if err != nil || string(got) != string(payload) {
		t.Fatalf("downloaded content mismatch: %q err=%v", string(got), err)
	}
}
