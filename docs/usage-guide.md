# Remote Bridge 使用指南

Remote Bridge 是一个生产级远程命令桥接系统。云端 Server 接收指令、调度任务，本地 Daemon 执行命令、回传结果。两者通过 WebSocket 长连接通信，支持多 Daemon 管理、会话持久化、文件传输和安全审计。

典型场景：你在云服务器上部署 Server，在开发机或目标机器上运行 Daemon，通过 Web 控制台或 CLI 远程执行命令、管理文件、查看日志。

## 前置条件

- Node.js 18+ (推荐 20 LTS)
- 两台机器：一台作为 Server（云端/公网可达），一台或多台作为 Daemon（本地/内网）
- 可选：Docker（用于沙箱执行）、node-pty（用于 PTY 终端模拟）

## 安装

```bash
git clone https://code.fineres.com/scm/~aeolus.zhang/aeolus-bridge.git remote-bridge-prod
cd remote-bridge-prod
npm install
```

可选依赖（按需安装）：

```bash
# PTY 终端模拟（支持 vim、top 等交互式命令）
npm install node-pty

# Docker 沙箱执行（隔离环境，无网络访问）
npm install dockerode
```

## 配置

复制示例配置并修改：

```bash
cp .env.example .env
```

**必须修改的配置项**：

| 配置项 | 说明 | 示例值 |
|--------|------|--------|
| `JWT_SECRET` | JWT 签名密钥，用 `openssl rand -base64 32` 生成 | `k8s7d2f...` |
| `AUTH_TOKEN` | 传统 Token 认证（向后兼容） | `your-strong-password` |

**Server 端关键配置**：

| 配置项 | 默认值 | 说明 |
|--------|--------|------|
| `SERVER_PORT` | `3000` | HTTP/WebSocket 监听端口 |
| `SERVER_HOST` | `0.0.0.0` | 监听地址 |
| `RATE_LIMIT_MAX_REQUESTS` | `100` | 每分钟最大请求数 |
| `IP_WHITELIST` | 空 | IP 白名单，逗号分隔 |
| `MAX_DAEMONS` | `10` | 最大 Daemon 连接数 |

**Daemon 端关键配置**：

| 配置项 | 默认值 | 说明 |
|--------|--------|------|
| `BRIDGE_SERVER` | `ws://localhost:3000/ws` | Server WebSocket 地址 |
| `BRIDGE_TOKEN` | 空 | 认证 Token（与 Server 的 AUTH_TOKEN 一致） |
| `EXEC_TIMEOUT` | `30000` | 命令超时（毫秒） |
| `EXEC_SHELL` | `/bin/sh` | 执行 Shell |
| `COMMAND_BLACKLIST` | `rm -rf /,mkfs,...` | 命令黑名单 |
| `DOCKER_ENABLED` | `false` | 是否启用 Docker 沙箱 |
| `MAX_CONCURRENT_COMMANDS` | `5` | 最大并发命令数 |

## 启动

### 启动 Server（云端机器）

```bash
# 方式一：通过 CLI
node bin/cli.js server --port=3000 --token=your-secret

# 方式二：通过 npm
npm run server

# 方式三：直接运行
node server/index.js
```

启动成功后会看到：

```
╔══════════════════════════════════════════════════╗
║     Remote Bridge - Production Server v2.0       ║
╠══════════════════════════════════════════════════╣
║  HTTP API:    http://0.0.0.0:3000                ║
║  Web Console: http://0.0.0.0:3000                ║
║  Daemon WS:   ws://0.0.0.0:3000/ws               ║
║  Health:      http://0.0.0.0:3000/healthz         ║
║  Metrics:     http://0.0.0.0:3000/metrics         ║
╚══════════════════════════════════════════════════╝
```

### 启动 Daemon（本地机器）

```bash
# 方式一：通过 CLI
node bin/cli.js daemon --server=ws://your-cloud-ip:3000/ws --token=your-secret

# 方式二：通过 npm（需要先配好 .env）
npm run daemon

# 方式三：直接运行
node daemon/index.js
```

Daemon 连接成功后会显示：

```
╔══════════════════════════════════════════════════╗
║     Remote Bridge - Production Daemon v2.0       ║
╠══════════════════════════════════════════════════╣
║  Server:     ws://cloud-ip:3000/ws               ║
║  Hostname:   my-dev-machine                      ║
║  Platform:   Linux 6.1.0 (x64)                   ║
║  Docker:     Enabled                             ║
║  PTY:        Available                           ║
╚══════════════════════════════════════════════════╝
```

### 安装为系统服务

生产环境建议将 Server 和 Daemon 注册为系统服务，实现开机自启和崩溃自动重启。

**Linux (systemd)**：

```bash
# 生成 service 文件
node bin/cli.js install-service daemon
node bin/cli.js install-service server

# 安装并启动
sudo cp remote-bridge-daemon.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now remote-bridge-daemon

# 查看状态
sudo systemctl status remote-bridge-daemon
sudo journalctl -u remote-bridge-daemon -f
```

**macOS (launchd)**：

```bash
node bin/cli.js install-service daemon
cp com.remotebridge.daemon.plist ~/Library/LaunchAgents/
launchctl load ~/Library/LaunchAgents/com.remotebridge.daemon.plist
```

## 使用方式

### Web 控制台

打开浏览器访问 `http://your-server-ip:3000`，会弹出认证窗口。

**认证方式**：

- **Token 模式**：输入 AUTH_TOKEN 或 JWT Token
- **Login 模式**：输入用户名密码（默认 `admin` / `admin`，首次登录后请立即修改）

控制台包含 6 个面板：

| 面板 | 功能 |
|------|------|
| **Commands** | 输入命令、选择 Daemon、查看执行结果和流式输出 |
| **Daemons** | 查看所有连接的 Daemon 状态、系统信息、活跃命令数 |
| **Sessions** | 管理持久化终端会话，断开后可重连恢复 |
| **Files** | 拖拽上传文件到 Daemon，或从 Daemon 下载文件 |
| **Audit Log** | 查看所有操作审计记录（命令执行、认证事件、文件传输） |
| **Stats** | 系统统计概览（总命令数、成功率、Daemon 数等） |

命令执行时支持的高级选项：

- **CWD**：指定命令执行的工作目录
- **Timeout**：自定义超时时间（毫秒）
- **PTY**：启用伪终端模式（支持 vim、top 等交互式命令）
- **Docker**：在 Docker 沙箱中执行（隔离环境，无网络）
- **Session**：关联到持久化会话（断开重连后可恢复输出）

### CLI 命令行

```bash
# 查看服务器状态
node bin/cli.js status --server=http://cloud-ip:3000 --token=your-secret

# 远程执行命令
node bin/cli.js exec "ls -la /var/log" --server=http://cloud-ip:3000 --token=your-secret

# 指定工作目录和超时
node bin/cli.js exec "npm test" --server=http://cloud-ip:3000 --token=your-secret --cwd=/home/user/project --timeout=60000

# 查看详细输出
node bin/cli.js exec "df -h" --server=http://cloud-ip:3000 --token=your-secret --verbose

# 查看命令历史
node bin/cli.js history --server=http://cloud-ip:3000 --token=your-secret --limit=50

# 添加用户
node bin/cli.js user add --username=operator1 --password=secure123 --role=operator \
  --server=http://cloud-ip:3000 --token=your-secret
```

### HTTP API

所有 API 请求需要在 Header 中携带认证信息：

```
Authorization: Bearer <token>
```

#### 认证

**登录获取 JWT**：

```bash
curl -X POST http://localhost:3000/api/auth/login \
  -H "Content-Type: application/json" \
  -d '{"username":"admin","password":"admin"}'
```

响应：

```json
{
  "accessToken": "eyJhbGciOiJIUzI1NiIs...",
  "refreshToken": "eyJhbGciOiJIUzI1NiIs...",
  "role": "admin"
}
```

**刷新 Token**：

```bash
curl -X POST http://localhost:3000/api/auth/refresh \
  -H "Content-Type: application/json" \
  -d '{"refreshToken":"eyJhbGciOiJIUzI1NiIs..."}'
```

#### 执行命令

```bash
curl -X POST http://localhost:3000/api/command \
  -H "Authorization: Bearer <token>" \
  -H "Content-Type: application/json" \
  -d '{
    "command": "ls -la",
    "timeout": 10000,
    "cwd": "/home/user",
    "daemonId": "daemon-xxx",
    "pty": false,
    "docker": false
  }'
```

响应：

```json
{
  "id": "550e8400-e29b-41d4-a716-446655440000",
  "stdout": "total 32\ndrwxr-xr-x  4 user user 4096 ...\n",
  "stderr": "",
  "exitCode": 0,
  "duration": 128
}
```

命令参数说明：

| 参数 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `command` | string | 是 | 要执行的命令 |
| `timeout` | number | 否 | 超时毫秒数，默认 30000 |
| `cwd` | string | 否 | 工作目录 |
| `daemonId` | string | 否 | 指定 Daemon ID，不填则自动选择 |
| `hostname` | string | 否 | 按主机名选择 Daemon |
| `tag` | string | 否 | 按标签选择 Daemon |
| `pty` | boolean | 否 | 是否使用 PTY 模式 |
| `docker` | boolean | 否 | 是否在 Docker 沙箱中执行 |
| `sessionId` | string | 否 | 关联会话 ID |

#### 查看 Daemon 列表

```bash
curl http://localhost:3000/api/daemons \
  -H "Authorization: Bearer <token>"
```

响应：

```json
[
  {
    "id": "daemon-myhost-abc123",
    "info": {
      "hostname": "my-dev-machine",
      "platform": "Linux 6.1.0",
      "arch": "x64",
      "user": "deploy",
      "nodeVersion": "v20.11.0",
      "cpus": 8,
      "memory": "16GB"
    },
    "status": "online",
    "activeCommands": 0,
    "totalCommands": 42,
    "uptime": 3600000
  }
]
```

#### 命令历史

```bash
# 最近 20 条
curl "http://localhost:3000/api/history?limit=20" \
  -H "Authorization: Bearer <token>"

# 按 Daemon 过滤
curl "http://localhost:3000/api/history?daemonId=daemon-xxx&limit=50" \
  -H "Authorization: Bearer <token>"

# 按状态过滤
curl "http://localhost:3000/api/history?status=failed&limit=20" \
  -H "Authorization: Bearer <token>"
```

#### 会话管理

```bash
# 创建会话
curl -X POST http://localhost:3000/api/sessions \
  -H "Authorization: Bearer <token>" \
  -H "Content-Type: application/json" \
  -d '{"daemonId":"daemon-xxx","cwd":"/home/user"}'

# 查看会话输出（支持增量拉取）
curl "http://localhost:3000/api/sessions/session-xxx/output?since=1700000000000" \
  -H "Authorization: Bearer <token>"

# 关闭会话
curl -X DELETE http://localhost:3000/api/sessions/session-xxx \
  -H "Authorization: Bearer <token>"
```

#### 文件传输

**上传文件到 Daemon**：

```bash
curl -X POST http://localhost:3000/api/files/upload \
  -H "Authorization: Bearer <token>" \
  -F "file=@/local/path/config.yaml" \
  -F "daemonId=daemon-xxx" \
  -F "path=/home/user/config/"
```

**从 Daemon 下载文件**：

```bash
curl -X POST http://localhost:3000/api/files/download \
  -H "Authorization: Bearer <token>" \
  -H "Content-Type: application/json" \
  -d '{"daemonId":"daemon-xxx","path":"/var/log/app.log"}' \
  -o app.log
```

#### 审计日志

```bash
# 最近 100 条审计记录（仅 admin 可访问）
curl "http://localhost:3000/api/audit?limit=100" \
  -H "Authorization: Bearer <token>"

# 按事件类型过滤
curl "http://localhost:3000/api/audit?eventType=command.sent&limit=50" \
  -H "Authorization: Bearer <token>"

# 按严重程度过滤
curl "http://localhost:3000/api/audit?severity=error&limit=50" \
  -H "Authorization: Bearer <token>"
```

#### 健康检查与监控

```bash
# 健康检查（无认证）
curl http://localhost:3000/healthz

# Prometheus 指标（无认证）
curl http://localhost:3000/metrics
```

健康检查响应：

```json
{
  "status": "ok",
  "uptime": 3600,
  "timestamp": "2026-06-09T10:00:00.000Z",
  "daemons": { "connected": 2, "total": 2 },
  "memory": { "rss": 52428800, "heapUsed": 31457280 },
  "pendingCommands": 0
}
```

## RBAC 权限模型

系统内置三个角色，权限从高到低：

| 角色 | 权限范围 | 适用场景 |
|------|----------|----------|
| **admin** | 全部权限，包括用户管理、审计日志查看 | 系统管理员 |
| **operator** | 发送命令、读取 Daemon、文件传输、查看历史 | 日常运维人员 |
| **viewer** | 只读：查看 Daemon、命令、历史 | 观察者、审计人员 |

权限对照表：

| 权限 | admin | operator | viewer |
|------|-------|----------|--------|
| `command:send` | Y | Y | - |
| `command:read` | Y | Y | Y |
| `daemon:read` | Y | Y | Y |
| `file:transfer` | Y | Y | - |
| `history:read` | Y | Y | Y |
| 用户管理 | Y | - | - |
| 审计日志 | Y | - | - |

## 安全配置

### 命令过滤

**黑名单模式**（默认）：阻止危险命令执行。

```bash
# .env
COMMAND_BLACKLIST=rm -rf /,mkfs,dd if=/dev/zero,:(){:|:&};:,chmod -R 777 /
```

**白名单模式**：只允许指定前缀的命令。

```bash
# .env
COMMAND_WHITELIST=ls,cat,df,free,top,ps,netstat,docker
```

白名单模式下，只有以列表中的词开头的命令才能执行。

### IP 白名单

限制只有指定 IP 才能访问 Server：

```bash
# .env
IP_WHITELIST=10.0.0.0/24,192.168.1.100,172.16.0.50
```

### Docker 沙箱

启用后，命令在隔离的 Docker 容器中执行，无网络访问、有资源限制：

```bash
# .env
DOCKER_ENABLED=true
DOCKER_IMAGE=alpine:latest
DOCKER_MEMORY_LIMIT=512m
DOCKER_CPU_LIMIT=1.0
```

沙箱特性：
- 容器自动销毁（执行完毕后立即删除）
- 网络隔离（`NetworkMode: none`）
- 内存和 CPU 限制
- 无文件系统挂载

## 故障排查

### Daemon 无法连接 Server

**现象**：Daemon 日志显示 `WebSocket error` 或 `Authentication failed`。

排查步骤：

1. 确认 Server 已启动且端口可达：`curl http://server-ip:3000/healthz`
2. 确认 Token 一致：Daemon 的 `BRIDGE_TOKEN` 必须与 Server 的 `AUTH_TOKEN` 相同
3. 检查防火墙：确保 Server 端口（默认 3000）对 Daemon 所在机器开放
4. 如果使用 JWT：确认 JWT Token 未过期，用 `POST /api/auth/login` 重新获取

### 命令执行超时

**现象**：API 返回 `Command timed out after 30000ms`。

排查步骤：

1. 增大超时：`--timeout=120000` 或在请求体中设置 `"timeout": 120000`
2. 检查 Daemon 负载：`GET /api/daemons` 查看 `activeCommands` 是否已满
3. 检查并发限制：`MAX_CONCURRENT_COMMANDS` 默认 5，可适当调大
4. 检查命令本身：某些命令（如 `apt update`）本身就需要较长时间

### Daemon 频繁断线重连

**现象**：Daemon 日志反复出现 `Disconnected` / `Reconnecting`。

排查步骤：

1. 检查网络稳定性：Daemon 到 Server 之间是否有 NAT 超时或代理中断
2. 检查 Server 内存：`GET /healthz` 查看 `memory` 字段
3. 调大心跳间隔：Daemon 默认 10s 发一次心跳，Server 60s 无心跳标记为 stale
4. 检查 Server 是否在做 graceful shutdown 重启

### 文件上传失败

**现象**：上传返回 `No daemon available` 或超时。

排查步骤：

1. 确认有在线 Daemon：`GET /api/daemons`
2. 检查文件大小限制：`FILE_MAX_SIZE` 默认 100MB
3. 确认 `FILE_TRANSFER_ENABLED=true`
4. 大文件使用分片传输，确认网络稳定

## 生产部署建议

1. **HTTPS/WSS**：用 nginx 反向代理 + Let's Encrypt 证书，不要直接暴露 HTTP
2. **修改默认密码**：首次启动后立即修改 admin 密码，或注册新的 admin 用户后删除默认账户
3. **启用审计**：所有命令和认证事件都会记录到 SQLite，定期备份 `data/bridge.db`
4. **监控告警**：接入 Prometheus 抓取 `/metrics`，配置 Grafana 面板和告警规则
5. **日志收集**：设置 `LOG_FORMAT=json`，用 Filebeat/Fluentd 收集到 ELK/Loki
6. **限制并发**：根据 Daemon 机器配置合理设置 `MAX_CONCURRENT_COMMANDS`
7. **定期轮换 JWT_SECRET**：建议每季度轮换一次，轮换后所有旧 Token 失效

## 架构参考

```
┌─────────────────────────────────────────────────────────────────────┐
│                          Cloud Server                               │
│                                                                     │
│  ┌──────────┐  ┌──────────┐  ┌──────────┐  ┌───────────────────┐  │
│  │ Web UI   │  │ HTTP API │  │ WebSocket│  │ Prometheus/Health │  │
│  │ (Browser)│  │ (REST)   │  │ Hub      │  │ (/metrics,/healthz│  │
│  └────┬─────┘  └────┬─────┘  └────┬─────┘  └────────┬──────────┘  │
│       │              │              │                 │             │
│  ┌────┴──────────────┴──────────────┴─────────────────┴──────────┐  │
│  │                    Core Modules                               │  │
│  │  Auth (JWT+RBAC) | Rate Limiter | Daemon Registry             │  │
│  │  Command Queue   | Session Mgr  | Audit Log (SQLite)          │  │
│  └───────────────────────────────────────────────────────────────┘  │
└──────────────────────────────┬──────────────────────────────────────┘
                               │ WebSocket (WSS)
                    ┌──────────┴──────────┐
                    │                     │
        ┌───────────┴──────┐  ┌───────────┴──────┐
        │   Daemon A       │  │   Daemon B       │
        │   (Dev Machine)  │  │   (Staging)      │
        │                  │  │                  │
        │  Executor        │  │  Executor        │
        │  ├─ Shell        │  │  ├─ Shell        │
        │  ├─ PTY          │  │  ├─ PTY          │
        │  └─ Docker       │  │  └─ Docker       │
        │  File Transfer   │  │  File Transfer   │
        └──────────────────┘  └──────────────────┘
```
