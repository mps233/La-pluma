// Package httpclient owns HTTP client construction and shared runtime network
// acceleration (proxy + GitHub mirror fallback) for the backend. Timeouts and
// transport defaults live here so call sites cannot drift; request-level work
// is still bounded by the caller's context.
package httpclient

import (
	"net/http"
	"time"
)

// New returns a client with the given per-request timeout backed by the shared
// transport so runtime proxy updates take effect immediately across services.
func New(timeout time.Duration) *http.Client {
	return &http.Client{
		Timeout:   timeout,
		Transport: sharedTransport,
	}
}

// Default returns a client without a client-level timeout.
func Default() *http.Client {
	return New(0)
}
