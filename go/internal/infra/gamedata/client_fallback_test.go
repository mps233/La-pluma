package gamedata

import (
	"context"
	"io"
	"net/http"
	"strings"
	"testing"

	"github.com/mps233/la-pluma/go/internal/infra/httpclient"
)

type roundTripFunc func(*http.Request) (*http.Response, error)

func (f roundTripFunc) Do(req *http.Request) (*http.Response, error) { return f(req) }

func TestDefaultClientFallsBackAcrossCDNsAndGitHubMirrors(t *testing.T) {
	t.Cleanup(func() {
		_ = httpclient.SetNetworkConfig(httpclient.NetworkConfig{GitHubMirrorMode: httpclient.MirrorModeAuto})
	})
	_ = httpclient.SetNetworkConfig(httpclient.NetworkConfig{GitHubMirrorMode: httpclient.MirrorModeAuto})

	var attempted []string
	client := NewClient(ClientOptions{
		HTTPClient: roundTripFunc(func(req *http.Request) (*http.Response, error) {
			attempted = append(attempted, req.URL.String())
			// Fail fastly CDN, succeed on cdn.jsdelivr.net.
			if strings.Contains(req.URL.Host, "fastly.jsdelivr.net") {
				return &http.Response{
					StatusCode: http.StatusBadGateway,
					Body:       io.NopCloser(strings.NewReader("upstream fail")),
				}, nil
			}
			return &http.Response{
				StatusCode: http.StatusOK,
				Body:       io.NopCloser(strings.NewReader(`{"ok":true}`)),
			}, nil
		}),
	})

	val, err := client.FetchJSON(context.Background(), "excel/stage_table.json")
	if err != nil {
		t.Fatalf("expected fallback to succeed, got %v", err)
	}
	if len(attempted) != 2 {
		t.Fatalf("expected 2 attempts (fastly -> cdn.jsdelivr), got %#v", attempted)
	}
	if !strings.HasPrefix(attempted[0], DefaultFastlyCDNSourceURL) || !strings.HasPrefix(attempted[1], DefaultJSDelivrSourceURL) {
		t.Fatalf("unexpected fallback order: %#v", attempted)
	}
	rec, ok := val.(map[string]any)
	if !ok || rec["ok"] != true {
		t.Fatalf("unexpected payload: %#v", val)
	}
}
