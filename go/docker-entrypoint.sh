#!/bin/sh
set -e

echo "=== La Pluma Go 启动脚本 ==="
if ! /app/la-pluma --install-core; then
    echo "MaaCore 初始化检查未完成，服务仍会启动，可稍后在 WebUI 中点击更新 MaaCore"
fi

echo "=== 启动 Go 服务器 ==="
exec "$@"
