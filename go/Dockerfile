# La Pluma Go backend image.
# Build from the repository root: docker build -f go/Dockerfile -t la-pluma-go .

FROM --platform=$BUILDPLATFORM node:22-alpine AS frontend
ARG VITE_BASE_PATH=/
ENV VITE_BASE_PATH=${VITE_BASE_PATH}
WORKDIR /app/client
COPY client/package*.json ./
# CI 与 Docker 统一使用官方 registry。npmmirror 缺少部分新发布的 scoped 包
# （例如 @zakisheriff/liquid-glass@4.0.3），曾导致镜像构建 404。
RUN npm ci --registry=https://registry.npmjs.org
COPY client/ ./
RUN npm run build

FROM --platform=$BUILDPLATFORM golang:1.27-bookworm AS backend
ARG TARGETOS=linux
ARG TARGETARCH=amd64
WORKDIR /src/go
COPY go/go.mod go/go.sum ./
RUN go mod download
COPY go/ ./
RUN CGO_ENABLED=0 GOOS=${TARGETOS} GOARCH=${TARGETARCH} go build -trimpath -ldflags="-s -w" -o /out/la-pluma ./cmd/server

FROM debian:bookworm-slim
ARG VITE_BASE_PATH=/
ENV PORT=3000 \
    LA_PLUMA_BASE_PATH=${VITE_BASE_PATH} \
    LA_PLUMA_CLIENT_DIST=/app/client/dist \
    LA_PLUMA_DATA_DIR=/app/data \
    ADB_PATH=/usr/bin/adb \
    LA_PLUMA_SCRCPY_SERVER_PATH=/app/resources/scrcpy-server

RUN apt-get update && \
    apt-get install -y --no-install-recommends \
      ca-certificates curl git android-tools-adb libatomic1 libgomp1 && \
    rm -rf /var/lib/apt/lists/* && \
    mkdir -p /app/data /app/client

COPY --from=backend /out/la-pluma /app/la-pluma
COPY --from=frontend /app/client/dist /app/client/dist
COPY go/resources /app/resources
COPY go/docker-entrypoint.sh /usr/local/bin/docker-entrypoint.sh
RUN chmod +x /usr/local/bin/docker-entrypoint.sh

EXPOSE 3000
EXPOSE 3478/udp
HEALTHCHECK --interval=30s --timeout=10s --start-period=60s --retries=3 \
  CMD scheme=http; if [ -n "$LA_PLUMA_HTTPS_CERT_PATH" ]; then scheme=https; fi; curl -fk "$scheme://localhost:${PORT:-3000}/health" || exit 1

WORKDIR /app
ENTRYPOINT ["/usr/local/bin/docker-entrypoint.sh"]
CMD ["/app/la-pluma"]
