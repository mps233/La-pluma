# La Pluma AI & MCP Integration Guide（AI 接入指南）

La Pluma 提供三层由浅入深的 AI 接入体系，所有操作契约统一由 `go/internal/contract/`（单一真相源，当前契约版本 `2026-07-12`）驱动，避免 HTTP API、MCP 工具与文档漂移。

```mermaid
flowchart LR
    Agent["AI Agent / IDE / Claude / Cursor"]
    Skill["Layer 3: Agent Skill<br/>.agents/skills/la-pluma/"]
    MCPHTTP["Layer 2a: MCP Streamable HTTP<br/>POST /api/mcp"]
    MCPStdio["Layer 2b: MCP Stdio Bridge<br/>go/cmd/mcp (la-pluma-mcp)"]
    API["Layer 1: HTTP Agent API<br/>/api/agent/* (41 advertised ops)"]
    Contract["Single Contract Registry<br/>go/internal/contract/"]

    Agent --> Skill
    Agent --> MCPHTTP
    Agent --> MCPStdio
    MCPStdio -->|"HTTP POST + Bearer PAT"| MCPHTTP
    MCPHTTP -->|"In-process dispatch + Auth Context"| API
    Skill -.->|"Preferred: MCP; Fallback: la_pluma_ctl.py"| API
    Contract --> API
    Contract --> MCPHTTP
```

---

## 三层架构说明（3-Layer Architecture）

### Layer 1：HTTP Agent API (`/api/agent/*`)
- 提供 41 个对外声明的语义化操作（状态查询、离线 OCR 兼容性测试、截图、日志、活动预检/作业、理智作战、日常流、干员专精队列、自定义工具、WebRTC 预览控制等）以及 `GET /api/agent/manifest`、`GET /api/agent/openapi.json` 自描述契约。
- 支持 `dryRun: true` 预览执行计划、`Idempotency-Key` 幂等重试（最长保留 24 小时 / 500 条终态记录）、`202 Accepted` 异步任务轮询（`GET /api/agent/runs/{runId}`）与带 `runId` 保护的精准停止（`POST /api/agent/runs/{runId}/stop`）。

### Layer 2：MCP 服务（Streamable HTTP + Stdio Bridge）
- **Streamable HTTP (`/api/mcp`)**：内置在 La Pluma 后端中（`go/internal/transport/mcpapi`），采用无状态 JSON-RPC 2.0，零外部依赖，直接复用 `/api/` 的认证与 RBAC 上下文：
  - 动态将全部 41 个对外操作暴露为 `la_pluma_<operationId>` 工具（例如 `la_pluma_get_status`、`la_pluma_fight`、`la_pluma_get_screenshot`），并自动映射安全注解（`readOnlyHint`、`destructiveHint`、`idempotentHint`）。
  - `la_pluma_get_screenshot` 直接返回 MCP 原生 PNG 图片内容块，便于多模态模型看图决策。
  - 暴露 3 个只读资源：`lapluma://manifest`、`lapluma://status`、`lapluma://runs/current`。
- **Stdio Bridge (`go/cmd/mcp`)**：为仅支持 Stdio 的 MCP 客户端（如 Claude Desktop）提供零依赖桥接程序，从 `stdin` 读取按行分隔的 JSON-RPC 请求并转发至 La Pluma 的 `/api/mcp`，将响应写回 `stdout`（诊断日志仅输出到 `stderr`）。
  - 配置优先级：命令行参数（`--url`、`--token`、`--timeout`）> 环境变量（`LA_PLUMA_URL` 默认 `http://127.0.0.1:3000`，`LA_PLUMA_TOKEN` 或 `LA_PLUMA_PAT`）。

### Layer 3：Agent Skill (`.agents/skills/la-pluma/`)
- 教导 AI 助手如何**安全、规范地操作 La Pluma**：
  - 优先使用已连接的 `la_pluma_*` MCP 工具；无 MCP 时自动回退到内置零依赖 Python 3 脚本 `scripts/la_pluma_ctl.py`。
  - 强制执行安全门禁：凡消耗游戏资源或控制真机的操作（`fight`、`run_daily_flow`、`start_mastery_campaign`、`run_current_activity_copilots`、`run_custom_tool`、`run_task`、`start_game`），必须先 `dryRun: true` 或预检并汇报具体消耗，等待用户明确确认后才可执行。
  - 附带完整的 41 个操作速查表与常见错误码恢复指南（[api-cheatsheet.md](../.agents/skills/la-pluma/references/api-cheatsheet.md)）。

---

## 准备工作：创建 Personal Access Token（PAT）

当 La Pluma 已初始化用户账号（或后端设置了 `LA_PLUMA_TOKEN`）时，`/api/agent/*` 与 `/api/mcp` 均要求认证。

1. 打开 La Pluma Web 界面 -> **设置 -> 账号安全（Settings -> Account Security）**。
2. 新建一个 **Personal Access Token**，复制生成的 `lp_...` 令牌（仅展示一次）。
3. 支持以下任一认证头：
   - `Authorization: Bearer lp_your_token_here`（推荐）
   - `X-La-Pluma-Token: lp_your_token_here`

> 若仅在本机单用户调试且未开启账号认证，可省略 token；生产环境或多用户部署请务必使用 PAT。

---

## MCP 配置示例（Ready-to-Copy Snippets）

### 方式 A：Streamable HTTP（推荐，适用于 Cursor / Claude Code / 现代 MCP 客户端）

**Cursor**（项目 `.cursor/mcp.json` 或全局 `~/.cursor/mcp.json`）：

```json
{
  "mcpServers": {
    "la-pluma": {
      "url": "http://127.0.0.1:3000/api/mcp",
      "headers": {
        "Authorization": "Bearer lp_your_token_here"
      }
    }
  }
}
```

**Claude Code CLI**：

```bash
claude mcp add --transport http la-pluma http://127.0.0.1:3000/api/mcp \
  --header "Authorization: Bearer lp_your_token_here"
```

### 方式 B：Stdio Bridge（适用于 Claude Desktop 等仅支持 Stdio 的客户端）

先编译桥接二进制（可选，推荐日常使用）：

```bash
(cd go && go build -o /usr/local/bin/la-pluma-mcp ./cmd/mcp)
```

**Claude Desktop**（macOS: `~/Library/Application Support/Claude/claude_desktop_config.json`）：

使用已编译的 `la-pluma-mcp`：

```json
{
  "mcpServers": {
    "la-pluma": {
      "command": "/usr/local/bin/la-pluma-mcp",
      "env": {
        "LA_PLUMA_URL": "http://127.0.0.1:3000",
        "LA_PLUMA_TOKEN": "lp_your_token_here"
      }
    }
  }
}
```

或开发模式直接通过 `go run` 启动（无需预先安装二进制）：

```json
{
  "mcpServers": {
    "la-pluma": {
      "command": "go",
      "args": ["run", "./cmd/mcp"],
      "cwd": "/path/to/La-pluma/go",
      "env": {
        "LA_PLUMA_URL": "http://127.0.0.1:3000",
        "LA_PLUMA_TOKEN": "lp_your_token_here"
      }
    }
  }
}
```

> 也可通过 CLI 参数覆盖环境变量：`la-pluma-mcp --url http://127.0.0.1:3000 --token lp_... --timeout 60s`。

---

## 安装 La Pluma Skill（Global Skill Installation）

仓库内已包含 `.agents/skills/la-pluma/`，在仓库目录中工作的支持项目级 Skill 的 Agent 会自动发现。若希望在任意目录或所有对话中全局使用，可软链接（推荐，随仓库更新）或复制到用户全局 Skill 目录：

```bash
# 方式 1：软链接到 ~/.agents/skills/（推荐）
mkdir -p ~/.agents/skills
ln -s /path/to/La-pluma/.agents/skills/la-pluma ~/.agents/skills/la-pluma

# 方式 2：软链接到 Claude 全局目录 ~/.claude/skills/
mkdir -p ~/.claude/skills
ln -s /path/to/La-pluma/.agents/skills/la-pluma ~/.claude/skills/la-pluma

# 若不想依赖仓库路径，也可用 cp -R 替代 ln -s
```

### 无 MCP 时的 CLI 快速验证

```bash
export LA_PLUMA_URL="http://127.0.0.1:3000"
export LA_PLUMA_TOKEN="lp_your_token_here"

# 查看轻量状态与当前任务
.agents/skills/la-pluma/scripts/la_pluma_ctl.py status
.agents/skills/la-pluma/scripts/la_pluma_ctl.py current

# Dry-run 预览理智作战（不会启动游戏或消耗理智）
.agents/skills/la-pluma/scripts/la_pluma_ctl.py call POST /api/agent/actions/fight \
  --json '{"stages":["HD-7"],"medicine":0,"stone":0,"dryRun":true}'
```

---

## 安全与权限说明（Safety & RBAC）

1. **RBAC 角色隔离（Admin vs Member）**
   - `/api/mcp` 与 `/api/agent/*` 共享同一套认证中间件与 `auth.Principal` 上下文，PAT 继承其所属用户的角色权限。
   - **普通成员（Member）**：可读取状态、日志、截图、活动/专精信息，并执行常规自动化操作；在多用户场景下，设备预览与运行控制按会话/用户隔离（详见 [SECURITY.md](SECURITY.md)）。
   - **管理员专属（Admin-only）**：系统配置写入/删除（`/config/user/*`、`/config/maa/*`、`/config/cli/resource-source`）、MaaCore 与资源更新（`update-core`、`hot-update-resources`、`app-update/install`）、日志文件读取与清理（`/logs/files`、`logs/cleanup`、`logs/recent/clear`）、通知配置与测试（`/notifications/config`、`test-notification-channel`）。非管理员调用将收到 `403 AGENT_FORBIDDEN`。
2. **PAT 最佳实践**
   - 优先为每个 AI 客户端签发独立的 `lp_...` PAT，而非共享管理员密码或全局 `LA_PLUMA_TOKEN`。
   - 切勿将包含 `lp_...` 的配置文件（如 `.cursor/mcp.json`）提交到公共 Git 仓库；如发生泄露，立即在「设置 -> 账号安全」中撤销并重新签发。
3. **`dryRun` 与人工确认工作流**
   - 所有会消耗理智、理智药、源石、专精材料或接管真机的操作都带有 `safety.level = "consequential"` 与 `confirmationRequired = true`。
   - 建议始终按 **Inspect -> `dryRun: true` / Preflight -> 汇报计划与消耗 -> 用户明确确认 -> 执行（附 `Idempotency-Key`）-> `poll` 跟踪终态** 的闭环操作。
   - 需要中止任务时，优先使用精准停止 `POST /api/agent/runs/{runId}/stop`（MCP: `la_pluma_stop_run`）或在 `stop_task` 中携带 `runId`，避免误停其他正在运行的任务。
