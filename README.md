<p align="center">
  <img src="screenshots/hero-light.png" alt="La Pluma 亮色主题下的 Mac 控制台" width="100%">
  <br />
  <img src="screenshots/hero-dark.png" alt="La Pluma 暗色主题下的 Mac 控制台" width="100%">
</p>

<h1 align="center">La Pluma</h1>

<p align="center">《明日方舟》自托管自动化控制台（macOS / Windows 桌面端 · Web / PWA · iOS 原生客户端 · MCP / Skill）。</p>

<p align="center"><a href="README.en.md">English</a></p>

<p align="center">
  <a href="https://github.com/mps233/La-pluma/releases"><img alt="GitHub Release" src="https://img.shields.io/github/v/release/mps233/La-pluma"></a>
  <a href="https://hub.docker.com/r/miaona/la-pluma"><img alt="Docker Pulls" src="https://img.shields.io/docker/pulls/miaona/la-pluma"></a>
  <a href="https://hub.docker.com/r/miaona/la-pluma"><img alt="Docker Image Size" src="https://img.shields.io/docker/image-size/miaona/la-pluma/latest"></a>
  <a href="https://github.com/mps233/La-pluma/actions/workflows/docker-publish.yml"><img alt="Docker Build and Push" src="https://github.com/mps233/La-pluma/actions/workflows/docker-publish.yml/badge.svg"></a>
  <a href="https://go.dev/"><img alt="Go 1.27+" src="https://img.shields.io/badge/Go-1.27%2B-00ADD8"></a>
  <a href="https://github.com/MaaAssistantArknights/MaaAssistantArknights"><img alt="MaaCore" src="https://img.shields.io/badge/MaaCore-Native-111111"></a>
  <a href="https://awesomemygo.dev/apps/la-pluma"><img alt="Listed on Awesome MyGo" src="https://awesomemygo.dev/badge.svg" height="20"></a>
</p>

## 简介

La Pluma 是一个自托管的《明日方舟》自动化控制台，使用纯 Go 常驻 Worker 直连原生 `MaaCore`（无需安装 `maa-cli`），提供 macOS 原生客户端、Web / PWA 与 iOS 原生客户端，所有配置、运行记录与账号数据均保存在本地。除图形界面外，后端还内置语义化 **Agent API**、零依赖 **MCP Server（`/api/mcp` + stdio 桥接）** 与 **Agent Skill**，可直接让 AI 助手安全托管日常与刷图。

项目名来自《明日方舟》五星近卫干员 La Pluma（羽毛笔）。

## 核心特性

- **多端原生体验** — macOS / iOS 原生 SwiftUI 客户端、Windows 桌面客户端与 React Web / PWA，共享 Liquid Glass 视觉、活动岛进度胶囊与亮/暗/跟随系统主题；支持菜单栏托盘与 macOS / Windows 应用内一键自动更新。
- **日常自动化与定时续跑** — 可编排启动游戏、理智作战（支持活动关 `HD-N`、智能关卡、掉落目标与连战）、基建、公招、信用与领取奖励；支持多时间点定时触发与重启后续跑。
- **作业、肉鸽与生息演算** — 支持 `prts://` 单作业与作业集（普通/突袭进度、活动自动导航、按干员 Box 自动替换作业与保全/悖论模拟），完整覆盖六个集成战略主题与生息演算。
- **干员养成、自动专精与模组** — 结合森空岛与 MAA 识别维护精英化、技能专精与模组三条队列，自动计算材料缺口与合成树、同步活动掉落关至日常，并全自动推进专精与模组解锁任务。
- **低延迟实时预览与小工具** — 内嵌 Pion WebRTC + TURN 与 scrcpy，支持 16:9 实时画面、导航键、剪贴板与横屏全屏；内置像素画填色、潜能提升、材料合成、刷傀影皇冠、活动/绿票/黄票/红票商店兑换与卫戍协议等小工具。
- **通知与远程控制** — 支持 Telegram 完成汇报与 Bot 远程指令（`/status`、`/screenshot`、`/fight`、`/run` 等），配合多账号登录、会话管理与个人访问令牌（PAT `lp_...`）。
- **AI 原生接入（MCP · Skill · Agent API）** — `/api/agent` 与 `/api/mcp` 共享 41 个带安全注解的语义化动作（含离线 OCR 兼容性检测），支持 `dryRun` 预演、`Idempotency-Key` 幂等与后台 `202` 轮询；内置 `.agents/skills/la-pluma/` 技能包。

<details>
<summary>更多界面截图（Mac 自动化工作台 · iOS 客户端）</summary>

<p align="center">
  <img src="screenshots/automation-light.png" alt="亮色主题下的自动化工作台" width="92%">
  <br />
  <img src="screenshots/automation-dark.png" alt="暗色主题下的自动化工作台" width="92%">
  <br />
  <img src="screenshots/ios-light.png" alt="iOS 亮色主题" width="100%">
  <br />
  <img src="screenshots/ios-dark.png" alt="iOS 暗色主题" width="100%">
</p>

</details>

## 快速开始

### 1. macOS / Windows / iOS 客户端（推荐）

前往 [GitHub Releases](https://github.com/mps233/La-pluma/releases) 下载：
- **macOS (Apple Silicon)**：`La-Pluma-<version>-macOS-arm64.dmg`（内置 Go 后端与 Web 服务，默认监听 `127.0.0.1:32123`，首次打开在「配置 → 组件更新」一键安装 MaaCore）。
- **Windows (amd64)**：`La-Pluma-<version>-Windows-amd64-Setup.exe`（安装包，支持静默自更新）或 `La-Pluma-<version>-Windows-amd64.zip`（便携版，已内置 ADB 与种子数据）。
- **iOS**：`LaPluma-iOS-<version>.ipa`（未签名 Release 包，可自签安装后连接局域网或远程宿主）。

### 2. Docker 运行

```bash
docker run -d \
  --name la-pluma \
  -p 3055:3000 \
  -v /path/to/data:/app/data \
  -e ADB_ADDRESS=192.168.1.10:5555 \
  miaona/la-pluma:latest
```

打开 `http://localhost:3055`。镜像已内置 ADB（`/usr/bin/adb`），首次启动若缺少 MaaCore 会自动安装；另提供 `docker-compose.yml`。

### 3. 本地源码运行

需要 **Go 1.27+** 与 **Node.js 22.12+**（仅构建前端需要 Node）：

```bash
git clone https://github.com/mps233/La-pluma.git
cd La-pluma && npm run install:all

# 终端 1：Go 后端（http://localhost:3000）
cd go && go run ./cmd/server

# 终端 2：Vite 前端（http://localhost:5173）
npm run dev:client
```

## AI 接入（MCP · Skill · Agent API）

### 一键让 AI 自动配置并上手（复制发给你的 AI）

先在 La Pluma 的 **配置 → 账号与安全 → 个人访问令牌** 生成一个 PAT（`lp_...`），点击代码块右上角 **复制**，替换地址和令牌后直接发给 Claude Code、Cursor、Antigravity、Codex 等 AI Agent：

```text
请帮我接入并配置 La Pluma 的 Skill 和 MCP，让我以后可以直接用自然语言让你控制《明日方舟》自动化：

- La Pluma 地址：http://127.0.0.1:32123（如果我是 Docker / 命令行启动则改为 http://127.0.0.1:3000）
- 个人访问令牌（PAT）：lp_替换为你的令牌

请按以下步骤完成：
1. 安装 La Pluma Skill：从 https://github.com/mps233/La-pluma 获取 `.agents/skills/la-pluma`（若当前机器已有仓库则直接软链），安装到 `~/.agents/skills/la-pluma`（如使用 Claude Code 也同步到 `~/.claude/skills/la-pluma`），并阅读其中的 `SKILL.md`。
2. 配置 MCP Server：
   - 如果当前客户端支持 Streamable HTTP MCP，直接添加 `la-pluma`：URL 为 `<La Pluma 地址>/api/mcp`，请求头 `Authorization: Bearer <PAT>`。
   - 如果当前客户端仅支持 stdio MCP，用仓库里的 `cd go && go build -o /usr/local/bin/la-pluma-mcp ./cmd/mcp` 编译桥接器，并以 `LA_PLUMA_URL`、`LA_PLUMA_TOKEN` 环境变量注册为 stdio MCP。
   - 若无法注册 MCP，则配置环境变量并通过 Skill 自带的 `scripts/la_pluma_ctl.py` 调用 Agent API。
3. 只读连通性验收：调用 `la_pluma_get_status`（`slim: true`）或 `GET /api/agent/status?slim=true`，向我汇报当前服务状态、MAA 版本和任务状态。
4. 安全规则：以后凡是涉及启动战斗、消耗理智/理智药/源石/材料、执行日常流程、跑活动作业或启动专精的操作，必须先 `dryRun: true` 或预检并把计划报给我，等我明确确认后再执行。
```

接入后，可以直接这样对 AI 说：

```text
用 la-pluma 帮我看看现在模拟器连接正常吗、还有多少理智、今天开放了哪些本，以及当前活动有什么可刷的。
```

```text
用 la-pluma 先预演（dryRun）一下我的日常流程，把要执行的步骤和消耗列给我，等我确认再跑。
```

### 手动配置 MCP（Streamable HTTP）

```json
{
  "mcpServers": {
    "la-pluma": {
      "url": "http://127.0.0.1:32123/api/mcp",
      "headers": {
        "Authorization": "Bearer lp_你的个人访问令牌"
      }
    }
  }
}
```

> Headless / Docker 部署请将端口改为 `3000`。**stdio 桥接（Claude Desktop）、Skill 辅助脚本、41 个工具清单与 Agent API 说明**见 [`docs/AGENT_INTEGRATION.md`](docs/AGENT_INTEGRATION.md)。

## 配置

连接设置可在界面 **配置 → 连接** 中修改，常用环境变量：

| 变量 | 用途 | 默认值 |
| --- | --- | --- |
| `PORT` | HTTP 端口 | `3000`（桌面端 `32123`） |
| `LA_PLUMA_HOST` | 监听地址（设为 `0.0.0.0` 允许局域网访问） | `0.0.0.0` headless / `127.0.0.1` 桌面端 |
| `LA_PLUMA_DATA_DIR` | 配置、Run 记录与 MAA 数据目录 | `<工作目录>/server/data` |
| `LA_PLUMA_TOKEN` | 可选静态访问令牌（推荐使用界面生成的 PAT） | 空 |
| `ADB_PATH` | ADB 可执行文件路径 | macOS `/opt/homebrew/bin/adb`，其它 `adb` |
| `ADB_ADDRESS` | 默认 ADB 设备地址 | `127.0.0.1:16384` |

<details>
<summary>高级环境变量、HTTPS、子路径与 WebRTC 说明</summary>

- **HTTPS / 子路径**：同时设置 `LA_PLUMA_HTTPS_CERT_PATH` 与 `LA_PLUMA_HTTPS_KEY_PATH` 启用 HTTPS；子路径部署需保持构建时 `VITE_BASE_PATH` 与运行时 `LA_PLUMA_BASE_PATH` 一致。反向代理需转发 `/api`、`/health` 与 `/webrtc-signaling`（允许 WebSocket Upgrade）。
- **WebRTC / TURN**：`LA_PLUMA_WEBRTC_TURN_PORT`（默认 `3478`）、`LA_PLUMA_WEBRTC_TURN_PUBLIC_IP`、`LA_PLUMA_WEBRTC_TURN_DISABLED`、`LA_PLUMA_SCRCPY_SERVER_PATH`。
- **路径与调优**：`LA_PLUMA_CLIENT_DIST`、`LA_PLUMA_CACHE_DIR`、`MAA_DATA_DIR`、`MAA_CLIENT_TYPE`（默认 `Official`）、`LA_PLUMA_MAX_REALTIME_LOGS`（默认 `5000`）、`LA_PLUMA_TASK_TIMEOUT_SECONDS`（默认 `1800`）、`LA_PLUMA_LONG_TASK_TIMEOUT_SECONDS`（默认 `0`）、`LA_PLUMA_BATTLE_OCR`、`LA_PLUMA_ASSET_WEBP_GO`、`TZ`（默认 `Asia/Shanghai`）。

</details>

## 文档

| 文档 | 内容 |
| --- | --- |
| [`docs/AGENT_INTEGRATION.md`](docs/AGENT_INTEGRATION.md) | Agent API、MCP（Streamable HTTP / stdio）与 Skill 完整接入指南 |
| [`docs/PRODUCT.md`](docs/PRODUCT.md) | 产品原则与跨端运行态不变量 |
| [`docs/DESIGN.md`](docs/DESIGN.md) | Liquid Glass 视觉、动效与样式规范 |
| [`docs/SECURITY.md`](docs/SECURITY.md) | 安全边界与运维护栏 |
| [`go/README.md`](go/README.md) | Go 后端与桌面外壳构建说明 |
| [`AGENTS.md`](AGENTS.md) | 仓库规则与编码 Agent 验证命令 |

## 许可证与致谢

MIT 许可证。

感谢 [MAA](https://github.com/MaaAssistantArknights/MaaAssistantArknights)、[purego](https://github.com/ebitengine/purego)、[La-pluma-next](https://github.com/dongwlin/La-pluma-next)、[Pion WebRTC](https://github.com/pion/webrtc)、[PenguinStats](https://penguin-stats.io/) 与 [PRTS](https://prts.maa.plus/)。
