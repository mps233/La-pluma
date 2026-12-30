// Package bootstrap wires the HTTP surface shared by the headless server and
// the desktop shell. Entry-specific options (auth token, port discovery,
// desktop-only behavior) stay with the entry so both mounts cannot drift.
package bootstrap

import (
	"log/slog"

	"github.com/mps233/la-pluma/go/internal/app"
	scwebrtc "github.com/mps233/la-pluma/go/internal/infra/webrtc"
	"github.com/mps233/la-pluma/go/internal/transport/agentapi"
	"github.com/mps233/la-pluma/go/internal/transport/assetsapi"
	"github.com/mps233/la-pluma/go/internal/transport/authapi"
	"github.com/mps233/la-pluma/go/internal/transport/httpapi"
	"github.com/mps233/la-pluma/go/internal/transport/mcpapi"
	"github.com/mps233/la-pluma/go/internal/transport/quotesapi"
	"github.com/mps233/la-pluma/go/internal/transport/signaling"
)

// ServerOptions returns the handler mounts both entries must share.
func ServerOptions(application *app.App, logger *slog.Logger) []httpapi.Option {
	signalServer := signaling.New(func() *scwebrtc.Publisher {
		return application.WebRTC.CurrentPublisher()
	}, logger)
	signalServer.SetICEServers(application.WebRTC.ICEServers)
	signalServer.SetICEServersForHost(application.WebRTC.ICEServersForHost)
	agentHandler := agentapi.New(application, logger)
	opts := []httpapi.Option{
		httpapi.WithAgentHandler(agentHandler),
		httpapi.WithMCPHandler(mcpapi.New(agentHandler, logger)),
		httpapi.WithSignalingHandler(signalServer.Handler()),
		httpapi.WithQuotesHandler(quotesapi.NewHandler(application.Quotes)),
		httpapi.WithAssetsHandler(assetsapi.New(application.Assets, logger)),
	}
	if application != nil && application.Auth != nil {
		token := application.Config().Token
		opts = append(opts,
			httpapi.WithAuthHandler(authapi.New(application.Auth)),
			httpapi.WithAuthenticator(authapi.AuthenticateRequest(application.Auth, func() string { return token })),
		)
	}
	return opts
}
