<p align="center">
  <img src="screenshots/hero-light.png" alt="La Pluma 亮色主题下的 Mac 控制台" width="100%">
  <br />
  <img src="screenshots/hero-dark.png" alt="La Pluma 暗色主题下的 Mac 控制台" width="100%">
</p>

<h1 align="center">La Pluma</h1>

<p align="center">《明日方舟》本地自动化控制台（macOS 桌面端 · Web / PWA · iOS 原生客户端）。</p>

<p align="center"><a href="README.en.md">English</a></p>

<p align="center">
  <a href="https://hub.docker.com/r/miaona/la-pluma"><img alt="Docker Pulls" src="https://img.shields.io/docker/pulls/miaona/la-pluma"></a>
  <a href="https://hub.docker.com/r/miaona/la-pluma"><img alt="Docker Image Size" src="https://img.shields.io/docker/image-size/miaona/la-pluma/latest"></a>
  <a href="https://github.com/mps233/La-pluma/actions/workflows/docker-publish.yml"><img alt="Docker Build and Push" src="https://github.com/mps233/La-pluma/actions/workflows/docker-publish.yml/badge.svg"></a>
  <a href="https://go.dev/"><img alt="Go 1.27+" src="https://img.shields.io/badge/Go-1.27%2B-00ADD8"></a>
  <a href="https://react.dev/"><img alt="React 19" src="https://img.shields.io/badge/React-19-61DAFB"></a>
  <a href="https://github.com/MaaAssistantArknights/MaaAssistantArknights"><img alt="MaaCore" src="https://img.shields.io/badge/MaaCore-Native-111111"></a>
  <a href="https://awesomemygo.dev/apps/la-pluma"><img alt="Listed on Awesome MyGo" src="https://awesomemygo.dev/badge.svg"></a>
</p>

## 简介

La Pluma 是一个自托管的《明日方舟》自动化控制台，提供 macOS 桌面客户端、响应式 Web / PWA 以及原生 iOS 客户端。它通过纯 Go 直连原生 `MaaCore`（常驻 Worker 热复用会话与资源，无需安装 `maa-cli`），把自动化执行、ADB 与 Pion WebRTC 实时预览收进同一个界面：编排日常任务流、执行作业与肉鸽、管理干员精英化与自动技能专精、设置定时运行，并在桌面端或手机上实时查看与操作模拟器画面。配置、运行记录、掉落数据和干员数据全部留在运行服务的主机上。

除界面外，La Pluma 提供完整的三层 AI 集成面：**Agent API**（`/api/agent`）、**原生 MCP Server**（`/api/mcp` Streamable HTTP + `go/cmd/mcp` stdio 桥接）与 **Agent Skill**（`.agents/skills/la-pluma/`），脚本与 AI Agent 可以安全地查询状态、预演计划、执行动作并跟踪任务到终态。

项目名来自《明日方舟》五星近卫干员 La Pluma（羽毛笔）。

## 核心特性

### 控制台

- **今日总览** — 森空岛实时理智液面卡片与回满倒计时；当前活动与剩余时间进度条；今日开放的资源本和芯片本；当前任务与最近结果；养成队列；今日掉落；ADB 设备健康度（CPU、内存、`/data` 磁盘、电池温度）。
- **一键日常** — 从控制台直接运行已保存的日常流程；「打当前活动」只准备匹配的作业，不会立即开战。
- **实时与快照预览** — 支持关闭、单帧快照或 WebRTC 低延迟实时画面（含画质预设、三大金刚导航、模拟器剪贴板与横屏沉浸全屏）。快照失败时回退 ADB 截图；刷新失败时保留上一份成功数据。
- **多端原生体验** — macOS 桌面外壳支持工作区搜索、原生菜单栏托盘状态面板与应用内一键自动更新（也支持从手机 PWA 或 iOS 客户端远程触发 macOS 宿主更新）；Web / PWA 与 SwiftUI 原生 iOS 客户端共享 Liquid Glass 视觉语言，提供亮色、暗色、跟随系统三档主题。
- **活动岛** — 导航栏中央的 Dynamic Island 式胶囊（[islandcn](https://islandcn.dev)）实时显示正在发生的事：自动化任务的环形进度与当前步骤、技能专精托管状态、MAA 组件更新进度，以及理智恢复情况。长按展开详情，任务或更新失败时会主动展开。仅在桌面与平板上显示，手机端保留工作区标题。
- **干员养成与自动专精** — 在「养成」工作区维护精英化队列与技能专精队列，支持从森空岛读取已有干员专精进度与技能详情；服务端调度器逐级推进 OperProgress 并全自动续跑，开启自动刷取材料后可将专精缺口同步到日常智能关卡（自动识别活动掉落关），仓库或森空岛同步满足材料后自动继续推进。

### 日常自动化

- **可编排流程** — 启动游戏、理智作战、基建换班、自动公招、信用收支、领取奖励、关闭游戏。支持拖动或方向键排序、单项启停、从选择器再次添加同类任务、撤销删除，并自动保存。
- **理智作战计划** — 多关卡与逐关次数（保留 `--times` 与 `--series` 组合）、置顶关卡、由养成队列生成的智能关卡、理智药与临期药、源石、连战 `-1` 到 `10`、掉落目标、掉落服务器和上报。
- **运行期判断** — 资源本按开放日跳过未开放关卡；理智耗尽后停止后续关卡；当前活动代号替换 `HD-N`；剿灭入口不可用时按跳过处理。选择临期药天数、掉落服务器或 7–10 倍连战时，任务会改为动态 MAA 任务，上述逐关检查不再参与。
- **任务参数** — 基建换班模式与设施、无人机设置；公招星级、标签与时长规则；信用商店优先购买与黑名单；七类奖励；关游戏前可选识别仓库。
- **定时运行** — 每条流程最多 6 个每日时间点，可逐项启停，重启后恢复。同一时间只运行一条流程。
- **执行反馈** — 自动化页实时执行摘要，并与控制台、活动岛及 macOS 托盘面板共享同一运行快照与步骤进度；支持按 `runId` 终止、逐任务成功/失败/跳过统计，以及可展开的掉落、上报、错误与警告。普通任务失败后会继续执行后续任务；启动游戏在重试耗尽后失败会结束整条流程。
- **重启后续跑** — 服务或桌面端重启打断的定时流程，会从第一个未完成的一级任务继续，并挂在一个新的关联 Run 下。已完成的任务不会重跑；重启时正在执行的任务从头重跑；用户手动停止的流程不会恢复。

### 作业

- **单作业与作业集** — 单作业使用 `prts://<id>`，作业集使用 `prts://s<id>`。可按链接或关卡名搜索，执行前预览关卡、干员与推荐项。
- **作业集进度** — 逐关勾选，普通与突袭进度分别保存，自动跳过已完成关卡，也可重置进度。
- **模式与参数** — 普通、突袭或两者；预设编队作业仅适用于普通。可设置循环次数、编队 1–4、按信赖补位、理智药、忽略等级与技能要求、助战模式与指定助战干员。
- **执行反馈** — 逐关状态、进度、战斗 OCR 击杀数与已用时。作业集可连续执行，也可每关暂停；手动会话在刷新页面后仍可继续。
- **活动自动导航与作业替换** — 普通活动关卡和游戏数据能识别章节的 EX/特殊关卡，连续执行时会先重启游戏、进入活动并选中关卡，游戏处于关闭状态也能直接开始。执行前按本地干员 Box 检查所选作业；某关不兼容时自动在作业站找一份同关卡、适合当前 Box 的作业继续，找不到则跳过该关并保持待执行，不会整单中断。章节名来自游戏数据，新活动只需刷新游戏数据，不需要改代码。
- **当前活动** — 自动发现最佳作业集或逐关候选，校验 MAA 导航资源，按本地干员 Box 过滤，并在控制台记录通关进度。缺 2 名及以上干员的计划会跳过，缺 1 名时需助战模式允许才可补位。
- **保全派驻与悖论模拟** — 保全派驻一次执行一个作业并支持循环次数；悖论模拟可按干员搜索，显示热度与推荐结果。

### 肉鸽与生息演算

- **六个集成战略主题** — 傀影、水月、萨米、萨卡兹、界园、黑流树海，也可手输自定义主题代号。
- **主题感知模式** — 刷分、刷源石锭、凹开局、月度小队、深入调查，以及萨米、萨卡兹、界园和黑流树海的专属模式。模式列表随主题变化。
- **开局与策略** — 主题专属分队与职业组；最多 3 位开局干员并逐位设置助战；难度、运行次数、停止条件、投资选项和主题专属设置。
- **生息演算** — 沙洲遗闻与重启锚点，支持 RA-1、RA-15、RA-4 及各自参数。
- **草稿与恢复** — 设置短暂防抖后保存；服务端不可用时保留本地草稿；运行中的任务会在页面重新打开后恢复，并每 2 秒轮询。

### 干员、仓库与掉落

- **干员 Box** — 运行 MAA OperBox 识别，保存已拥有与全干员数量、收集率、精英化、等级与潜能。可按拥有状态、星级、职业、精英化、潜能筛选；阿米娅的三种形态计为同一名已拥有干员。
- **仓库** — 运行仓库识别，查看库存总量与分类汇总，并按图标和数量浏览完整清单。
- **养成计划** — 维护精英化与技能专精队列（按队列顺序扣减共享仓库库存），查看材料缺口、合成树与活动感知刷取计划（自动优先匹配开放的活动掉落关并剔除未开放关卡），队列变更时自动同步智能关卡到日常流程。
- **掉落记录** — 3、7、14、30 天周期，统计总理智与平均理智、战斗次数、理智药、源石、主要材料与逐关明细。
- **材料数据** — 游戏数据变化时，可从公开的 ArknightsGameData 仓库刷新材料、配方与干员材料 JSON；养成计划另外读取 MaaResource 的物品数据。

### 小工具

- **五个工具** — 像素画填色、自动提升潜能、缺口材料合成、刷傀影皇冠、活动商店兑换。
- **像素画编辑器** — 24×24 点阵、0–39 色，支持拖动填色、逐格延迟和带确认的清空。
- **先检查再执行** — 参数检查只返回计划，不启动 MAA；真实执行会立即开始并改变游戏或账号状态。

### 通知与远程控制

- **Telegram 完成通知** — 默认关闭。开启渠道并保存 Bot Token 与 Chat ID 后，会收到逐任务结果、掉落、上报、警告、跳过与失败汇总。只有流程执行过领取奖励步骤时才附带截图；图片超过 10 MB 或发送失败时回退为文字。
- **Bot 命令** — `/status`、`/screenshot`、`/startup`、`/closedown`、`/fight`、`/roguelike`、`/copilot`、`/stop`、`/run`（运行已保存流程）；也可直接发送 `prts://` 链接，或使用中文关键词别名。只接受配置的 Chat ID 或用户 ID。
- **本地凭据** — Bot Token 与 Chat ID 保存在本地通知配置中。桌面版会生成并保存访问令牌（可在「配置 → 访问令牌」修改或复制）；设置 `LA_PLUMA_TOKEN` 可覆盖它。控制台若可被 localhost 以外访问，请避免暴露到不可信网络。

### Agent API、MCP 与 Skill

- **可发现接口（Agent API）** — `/api/agent/manifest` 与 `/api/agent/openapi.json` 由同一份注册表生成。Manifest 公开 40 个动作及其风险、dry-run、轮询与停止信息；支持会话 Cookie + CSRF、个人访问令牌（PAT `lp_...`）与 `LA_PLUMA_TOKEN`，管理员级接口受角色守卫保护。
- **原生 MCP Server** — 后端内嵌零外部依赖的 MCP Streamable HTTP 端点（`/api/mcp`），从 `contract.Operations()` 动态暴露全部 40 个 `la_pluma_*` 工具（含 `readOnlyHint` / `destructiveHint` / `idempotentHint` 注解与截图 `image` 内容块）及 3 个只读 Resource（`lapluma://manifest`、`lapluma://status`、`lapluma://runs/current`）；同时提供 `go/cmd/mcp` 零依赖 stdio 桥接器，兼容仅支持 stdio 的 MCP 客户端。
- **Agent Skill** — 仓库内置 `.agents/skills/la-pluma/` 技能包（`SKILL.md`、40 动作速查表与零依赖 Python 辅助脚本 `la_pluma_ctl.py`），教 AI 优先调用 MCP 工具、无 MCP 时回退 HTTP/CLI，并强制对消耗理智/材料的动作先执行 `dryRun` 再征求确认。
- **可跟踪 Run 与安全执行** — 有副作用的动作返回 `runId`、`run`、`pollUrl` 与 `stopUrl`；后台执行返回 HTTP 202 并附带 `Location` 头；`dryRun` 只返回计划不启动 MAA；`Idempotency-Key` 会重放原 Run；另一条执行持有 MAA 租约时返回 HTTP 409。

### 界面与部署

- **技术栈** — 前端 React 19、TypeScript、Vite、Tailwind CSS、Framer Motion、Zustand；后端 Go 1.27，使用 `net/http`、Pion WebRTC 与内嵌 TURN；iOS 端使用原生 SwiftUI 与 Metal WebRTC。
- **部署** — 单个 Go 二进制、macOS 桌面应用或多架构 Docker 镜像（`linux/amd64`、`linux/arm64`）、可选 HTTPS 与子路径托管。
- **PWA** — 可在 HTTPS 或 localhost 安装，离线时能打开界面壳层；自动化与设备控制始终需要后端。
- **语言** — 界面目前为中文。

## 界面截图

### Mac 桌面端 · 自动化工作台

<p align="center">
  <img src="screenshots/automation-light.png" alt="亮色主题下的自动化工作台" width="92%">
  <br />
  <img src="screenshots/automation-dark.png" alt="暗色主题下的自动化工作台" width="92%">
  <br />
  <em>自动化工作台在亮色与暗色主题下的界面</em>
</p>

### iOS 原生客户端

<p align="center">
  <img src="screenshots/ios-light.png" alt="iOS 亮色主题下的控制台、自动化与作业页面" width="100%">
  <br />
  <img src="screenshots/ios-dark.png" alt="iOS 暗色主题下的控制台、自动化与作业页面" width="100%">
  <br />
  <em>iOS 端控制台、自动化流程与作业集在亮色与暗色主题下的界面</em>
</p>

## 快速开始

### 环境要求

- **Go 1.27+** — 构建后端与 MyGo 桌面外壳。
- **Node.js 22.12+** — 仅用于 React 客户端的构建与测试；运行中的服务端不依赖 Node。
- **MaaCore** — 无需安装 `maa-cli`；首次启动后可在 **配置 → 组件更新** 中一键下载安装 MaaCore 与游戏资源（Docker 容器首次启动会自动执行 `--install-core`）。
- **ADB** — 系统安装或模拟器自带均可；请在 **配置 → 连接** 中指向实际路径，默认值是 macOS Homebrew 的位置。
- **运行环境** — macOS、Linux 或 Docker。

### 本地运行

```bash
git clone https://github.com/mps233/La-pluma.git
cd La-pluma
npm run install:all

# 终端 1：Go 后端，监听 http://localhost:3000
cd go && go run ./cmd/server

# 终端 2：Vite 客户端，监听 http://localhost:5173
cd .. && npm run dev:client
```

打开 http://localhost:5173。Vite 会把 `/api` 与 `/webrtc-signaling` 代理到 3000 端口的 Go 服务。

由 Go 后端提供正式构建时：

```bash
npm run build
cd go
LA_PLUMA_CLIENT_DIST=../client/dist go run ./cmd/server
```

### Docker 运行

```bash
docker pull miaona/la-pluma:latest

docker run -d \
  --name la-pluma \
  -p 3055:3000 \
  -v /path/to/data:/app/data \
  -e ADB_PATH=/usr/bin/adb \
  -e ADB_ADDRESS=192.168.1.10:5555 \
  miaona/la-pluma:latest
```

打开 http://localhost:3055。`ADB_ADDRESS` 必须是容器内可访问的宿主机或模拟器地址；默认 bridge 网络下，`127.0.0.1` 指向容器自身。镜像已把 ADB 安装在 `/usr/bin/adb` 并设置 `ADB_PATH`；仅当 ADB 位于镜像内其他位置时才需要覆盖。

镜像首次启动时若缺少 MaaCore 会自动安装。Go 镜像由 `go/Dockerfile` 构建。仓库也提供 `docker-compose.yml`；运行 `docker compose up -d` 前请先修改其中的宿主机路径与 ADB 地址（`ADB_PATH` 由镜像提供）。

## 配置

连接设置在 **配置 → 连接**：ADB 路径与地址、客户端类型、触控模式、自动重连和连接预设。**查找模拟器** 会扫描 ADB 与常见本机端口。

关键环境变量：

| 变量 | 用途 | 默认值 |
| --- | --- | --- |
| `PORT` | HTTP 端口 | `3000` |
| `LA_PLUMA_MAX_REALTIME_LOGS` | 实时日志内存缓存上限（100–1000000；最近 1000 条自动持久化到磁盘） | `5000` |
| `LA_PLUMA_HOST` | 监听地址（headless；桌面版也读取，默认 `127.0.0.1`，设为 `0.0.0.0` 可允许局域网访问） | `0.0.0.0` headless / `127.0.0.1` 桌面版 |
| `LA_PLUMA_DATA_DIR` | 配置、Run 存储与 MAA 任务文件 | `<工作目录>/server/data` |
| `LA_PLUMA_CLIENT_DIST` | 构建后的 React 客户端 | `<工作目录>/client/dist` |
| `LA_PLUMA_TOKEN` | 要求 `/api` 与 WebRTC 票据接口携带令牌（headless；覆盖桌面端令牌） | 空：headless 关闭鉴权，桌面版使用已保存的令牌 |
| `LA_PLUMA_BASE_PATH` | 运行时挂载路径；需与构建时 `VITE_BASE_PATH` 一致 | `/` |
| `LA_PLUMA_HTTPS_CERT_PATH` | 证书链；与私钥同时设置 | 空，HTTP |
| `LA_PLUMA_HTTPS_KEY_PATH` | 私钥；与证书链同时设置 | 空，HTTP |
| `ADB_PATH` | ADB 可执行文件 | 平台默认（macOS 为 `/opt/homebrew/bin/adb`，其它为 `adb`） |
| `ADB_ADDRESS` | 默认 ADB 设备地址 | `127.0.0.1:16384` |
| `LA_PLUMA_WEBRTC_TURN_PORT` | 内嵌 TURN/STUN UDP 端口 | `3478` |
| `LA_PLUMA_WEBRTC_TURN_PUBLIC_IP` | 向浏览器通告的中继地址 | 自动检测局域网 IPv4 |
| `LA_PLUMA_WEBRTC_TURN_USERNAME` / `..._PASSWORD` | TURN 凭据 | `la-pluma` / 自动生成 |
| `LA_PLUMA_WEBRTC_TURN_DISABLED` | 关闭内嵌 TURN | 未设置 |

高级与集成变量：

| 变量 | 用途 | 默认 |
| --- | --- | --- |
| `LA_PLUMA_CACHE_DIR` | 资源与转换缓存根目录 | 平台缓存目录 |
| `MAA_DATA_DIR` / `MAA_STATE_DIR` / `MAA_CACHE_DIR` | 覆盖 MaaCore 数据、状态与缓存目录 | 统一位于 `<LA_PLUMA_DATA_DIR>/maa/` |
| `MAA_CLIENT_TYPE` | 新连接的默认客户端类型 | `Official` |
| `LA_PLUMA_SCRCPY_SERVER_PATH` | scrcpy-server jar 路径 | 内置 `go/resources/scrcpy-server` |
| `LA_PLUMA_SCRCPY_SERVER_VERSION` | scrcpy 服务端协议版本 | `5.2` |
| `LA_PLUMA_WEBRTC_DEVICE_ID` | 预览协商使用的设备标识 | `mumu-la-pluma` |
| `LA_PLUMA_ASSET_WEBP_GO` | 设为 `0` 时改为返回原始 PNG | 启用 |
| `LA_PLUMA_ASSET_WEBP_CONCURRENCY` | WebP 并行编码数（上限 16） | `4` |
| `LA_PLUMA_BATTLE_OCR` | 作战进度 OCR 采样；`0` 关闭 | 启用 |
| `LA_PLUMA_BATTLE_OCR_INTERVAL_MS` | 作战 OCR 间隔（2–60 秒） | `5000` |
| `LA_PLUMA_MASTERY_TICK_MS` | 专精调度 tick | `60000` |
| `LA_PLUMA_DROP_STATS_TTL_MS` | 掉落统计缓存 TTL | `30000` |
| `LA_PLUMA_TASK_TIMEOUT_SECONDS` | 普通单任务默认超时秒数（`0` 为不限时） | `1800` |
| `LA_PLUMA_LONG_TASK_TIMEOUT_SECONDS` | 集成战略/生息演算等长任务超时秒数（`0` 为不限时） | `0` |
| `LA_PLUMA_UPDATE_REPO` | 检查与下载应用更新的 GitHub 仓库 | `mps233/La-pluma` |
| `TZ` | 掉落日期使用的业务时区回退 | `Asia/Shanghai` |
| `DOCKER_ENV` | 无 `/.dockerenv` 时标记容器环境 | 未设置 |
| `VITE_API_TARGET` | Vite 开发代理目标 | `http://localhost:3000` |

<details>
<summary>HTTPS、子路径与 WebRTC 说明</summary>

**HTTPS。** 同时设置 `LA_PLUMA_HTTPS_CERT_PATH` 与 `LA_PLUMA_HTTPS_KEY_PATH` 才会以 HTTPS 启动；只设置一项会中止启动。PWA 安装与离线缓存需要 HTTPS 或 `localhost`。若由反向代理终止 TLS，请转发 `/api`、`/health` 与 `/webrtc-signaling`，并为最后一项允许 WebSocket Upgrade。

**子路径。** 构建时设置 `VITE_BASE_PATH=/la-pluma/`，运行时设置 `LA_PLUMA_BASE_PATH=/la-pluma/`。Docker 可通过构建参数 `VITE_BASE_PATH` 传入。`/api`、`/health` 与信令网关仍位于源站根路径。

**WebRTC。** 浏览器预览统一走同源 `/webrtc-signaling` 网关，上游管理凭据只保存在后端。信令票据一次性使用，15 秒后过期。组件安装与升级会从 GitHub Release 下载、校验 SHA256、保留 `data/` 与 `certs/`，并备份旧目录；安装前需要先停止服务。低于 `v0.4.3` 的设备端 Agent 会显示为过旧。

</details>

## 使用方式

1. 在「配置」中设置模拟器连接。
2. 在「自动化」中编排流程，立即执行或添加每日时间。
3. 在「作业」执行作业，在「肉鸽」执行集成战略或生息演算。
4. 在「日志」查看进度，或让「控制台」保持打开以查看状态、掉落和可选预览。

### Agent API

```bash
# 查询动作清单与紧凑状态
curl http://localhost:3000/api/agent/manifest
curl http://localhost:3000/api/agent/status

# 预演理智作战，不启动 MAA
curl -X POST http://localhost:3000/api/agent/actions/fight \
  -H 'Content-Type: application/json' \
  -d '{"stages":[{"stage":"1-7","times":3}],"dryRun":true}'

# 幂等运行已保存的日常流程
curl -X POST http://localhost:3000/api/agent/actions/run-daily-flow \
  -H 'Content-Type: application/json' \
  -H 'Idempotency-Key: daily-flow-20261104-01' \
  -d '{}'

# 轮询当前 Run，必要时终止指定 Run
curl 'http://localhost:3000/api/agent/runs/current?lines=80'
curl -X POST http://localhost:3000/api/agent/runs/<runId>/stop
```

设置用户账号或 `LA_PLUMA_TOKEN` 后，建议在 Web 界面 **配置 → 账号与安全 → 个人访问令牌** 创建 PAT（`lp_...`），并通过 `Authorization: Bearer <token>` 或 `X-La-Pluma-Token` 携带。`/health` 与只读的 `/api/maa-assets` 图片路由保持公开，以便界面加载物品和干员头像。

### 一键让 AI 接入 La Pluma（复制发给你的 AI）

不想手改配置？先在 La Pluma 的 **配置 → 账号与安全 → 个人访问令牌** 生成一个 PAT（`lp_...`），然后点击下方代码块右上角的 **复制**，把地址和令牌替换后直接发给 Claude Code、Cursor、Antigravity、Codex 等 AI Agent：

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

接入完成后，可以直接这样和 AI 对话（点击复制即可发送）：

```text
用 la-pluma 帮我看看现在模拟器连接正常吗、还有多少理智、今天开放了哪些本，以及当前活动有什么可刷的。
```

```text
用 la-pluma 先预演（dryRun）一下我的日常流程，把要执行的步骤和消耗列给我，等我确认再跑。
```

### MCP 接入（Claude Desktop / Cursor / Claude Code 等）

La Pluma 后端启动后即原生提供 MCP Streamable HTTP 端点 `/api/mcp`（复用同一套鉴权与角色权限；macOS 桌面端默认端口 `32123`，headless / Docker 默认端口 `3000`），动态暴露全部 40 个 `la_pluma_*` 工具与 3 个只读资源：

**方式 A：Streamable HTTP（推荐，适用于 Cursor / Claude Code / 现代 MCP 客户端）**

```json
{
  "mcpServers": {
    "la-pluma": {
      "url": "http://127.0.0.1:3000/api/mcp",
      "headers": {
        "Authorization": "Bearer lp_你的个人访问令牌"
      }
    }
  }
}
```

**方式 B：stdio 桥接（适用于 Claude Desktop 等仅支持 stdio 的客户端）**

先构建零依赖桥接二进制（或在命令中直接用 `go run`）：

```bash
cd go && go build -o /usr/local/bin/la-pluma-mcp ./cmd/mcp
```

在 MCP 客户端配置中填入：

```json
{
  "mcpServers": {
    "la-pluma": {
      "command": "/usr/local/bin/la-pluma-mcp",
      "env": {
        "LA_PLUMA_URL": "http://127.0.0.1:3000",
        "LA_PLUMA_TOKEN": "lp_你的个人访问令牌"
      }
    }
  }
}
```

> 也支持命令行参数 `--url`、`--token`、`--timeout` 覆盖环境变量（如 `LA_PLUMA_PAT`）。

### Agent Skill 使用方式

仓库内置了开箱即用的 `la-pluma` Skill（位于 `.agents/skills/la-pluma/`）：

- **在当前仓库中使用**：支持 `.agents/skills/` 的编码 Agent 会自动发现 `la-pluma` 技能。
- **全局安装（在任意目录都能直接用）**：

```bash
# Antigravity / Codex / 通用 Agent
mkdir -p ~/.agents/skills
ln -s "$(pwd)/.agents/skills/la-pluma" ~/.agents/skills/la-pluma

# Claude Code
mkdir -p ~/.claude/skills
ln -s "$(pwd)/.agents/skills/la-pluma" ~/.claude/skills/la-pluma
```

当环境里未连接 MCP 时，Skill 会自动回退到内置的零依赖 Python 辅助脚本（无需第三方包）：

```bash
export LA_PLUMA_URL="http://127.0.0.1:3000"
export LA_PLUMA_TOKEN="lp_你的个人访问令牌"

python3 .agents/skills/la-pluma/scripts/la_pluma_ctl.py status
python3 .agents/skills/la-pluma/scripts/la_pluma_ctl.py call POST /api/agent/actions/fight \
  --json '{"stages":[{"stage":"1-7","times":2}],"dryRun":true}'
```

更多细节（40 个工具清单、安全守卫、错误码与故障排查）见 [`docs/AGENT_INTEGRATION.md`](docs/AGENT_INTEGRATION.md)。

当客户端发送 `Accept: image/webp` 时，Go 图片路由会自动协商 WebP：物品图标使用无损 WebP，干员头像使用保留透明通道的 Q90 有损 WebP；转换结果会在内存与磁盘（`LA_PLUMA_CACHE_DIR/webp`）中缓存，失败时自动回退为原始 PNG。设置 `LA_PLUMA_ASSET_WEBP_GO=0` 可关闭 WebP 转换。

## 项目结构

```text
La-pluma/
├─ client/                 React + TypeScript + Vite 前端
│  ├─ src/components/      控制台、自动化、作业、肉鸽、养成、数据、小工具
│  ├─ src/components/islandcn/  活动岛内容组件（islandcn）
│  ├─ src/lib/island/      活动岛引擎（islandcn）
│  ├─ src/hooks/           后端、Run、预览、理智与更新状态监控
│  ├─ src/services/api.ts  /api/agent 客户端
│  ├─ src/state/           Zustand 状态
│  └─ public/              PWA 图标与 Logo
├─ go/                     Go 后端与 MyGo 桌面外壳
│  ├─ cmd/server/          headless HTTP 服务
│  ├─ cmd/mcp/             MCP stdio-to-HTTP 零依赖桥接器
│  ├─ main.go              MyGo 桌面入口
│  ├─ internal/app/        MAA、调度、Run、WebRTC、养成、通知
│  ├─ internal/infra/      ADB、MAA、scrcpy 与 WebRTC 适配
│  └─ internal/transport/  HTTP、Agent API、MCP Server 与信令
├─ .agents/skills/la-pluma/  La Pluma 控制 Skill 与零依赖辅助脚本
├─ ios/                    SwiftUI 原生 iOS / macOS 客户端
├─ screenshots/            README 图片
├─ docs/                   产品、设计、安全原则与 AI 接入指南（AGENT_INTEGRATION）
├─ go/Dockerfile
├─ docker-compose.yml
└─ package.json            仅客户端构建/测试脚本
```

## 文档

| 文档 | 内容 |
| --- | --- |
| `README.md` | 中文概览、安装部署与 Agent API（本文件） |
| `README.en.md` | English documentation |
| `AGENTS.md` | 仓库规则与编码 Agent 的验证命令 |
| `docs/PRODUCT.md` | 产品原则与跨端运行态不变量 |
| `docs/DESIGN.md` | Liquid Glass 视觉、动效与样式边界规范 |
| `docs/SECURITY.md` | 安全边界与运维护栏 |
| `docs/AGENT_INTEGRATION.md` | Agent API、MCP（Streamable HTTP / stdio）与 Skill 接入指南 |
| `go/README.md` | Go 后端、MyGo 桌面壳构建与验证说明 |

## 许可证

MIT 许可证。

## 致谢

- [MAA (MaaAssistantArknights)](https://github.com/MaaAssistantArknights/MaaAssistantArknights) — 自动化引擎（`MaaCore` 与 `MaaResource`）。
- [purego](https://github.com/ebitengine/purego) — 零 CGO 跨平台动态库调用支持，用于 Go 直接加载 `MaaCore`。
- [La-pluma-next](https://github.com/dongwlin/La-pluma-next) — 启发了 La Pluma 移除 `maa-cli`、转向直连 `MaaCore` 的架构演进方向。
- [Pion WebRTC](https://github.com/pion/webrtc) — 浏览器预览传输；设备画面由 scrcpy 提供。
- [PenguinStats](https://penguin-stats.io/) 与 [PRTS](https://prts.maa.plus/) — 掉落数据与作业。
