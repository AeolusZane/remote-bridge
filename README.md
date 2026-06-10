# Remote Bridge 生产版

生产级远程命令桥接系统。云服务器发送命令，本地守护进程执行。

## 架构

```
┌──────────────────────────────────┐     WebSocket (WSS)     ┌──────────────────────────────────┐
│           云服务器                │ ◄──────────────────────► │         本地守护进程              │
│                                  │        长连接             │                                  │
│  ┌────────────────────────────┐  │                          │  ┌────────────────────────────┐  │
│  │ Web 控制台（浏览器 UI）     │  │   命令 / 结果            │  │ 命令执行器                  │  │
│  │ - 命令执行                  │  │   文件传输               │  │ - Shell (child_process)    │  │
│  │ - 守护进程管理              │  │   心跳                   │  │ - PTY (node-pty)           │  │
│  │ - 会话管理                  │  │                          │  │ - Docker 沙箱              │  │
│  │ - 文件上传/下载             │  │                          │  └────────────────────────────┘  │
│  │ - 审计日志查看              │  │                          │  ┌────────────────────────────┐  │
│  │ - 统计面板                  │  │                          │  │ 文件传输                    │  │
│  └────────────────────────────┘  │                          │  │ - 分块上传/下载             │  │
│  ┌────────────────────────────┐  │                          │  │ - 目录列表                  │  │
│  │ HTTP API (RESTful)          │  │                          │  └────────────────────────────┘  │
│  │ - 认证 (JWT + RBAC)         │  │                          │  ┌────────────────────────────┐  │
│  │ - 命令调度                  │  │                          │  │ 自运维                      │  │
│  │ - 文件传输                  │  │                          │  │ - PID 锁（单实例）          │  │
│  │ - 历史与审计                │  │                          │  │ - 自动重连                  │  │
│  │ - 会话管理                  │  │                          │  │ - 配置热重载                │  │
│  └────────────────────────────┘  │                          │  │ - 优雅关闭                  │  │
│  ┌────────────────────────────┐  │                          │  └────────────────────────────┘  │
│  │ 可观测性                    │  │                          │                                  │
│  │ - /healthz 健康检查         │  │                          │                                  │
│  │ - /metrics Prometheus 指标  │  │                          │                                  │
│  │ - 结构化 JSON 日志          │  │                          │                                  │
│  │ - SQLite 审计追踪           │  │                          │                                  │
│  └────────────────────────────┘  │                          │                                  │
│  ┌────────────────────────────┐  │                          │                                  │
│  │ 安全                        │  │                          │                                  │
│  │ - JWT + 刷新令牌            │  │                          │                                  │
│  │ - RBAC (管理员/运维/只读)   │  │                          │                                  │
│  │ - 速率限制                  │  │                          │                                  │
│  │ - IP 白名单                 │  │                          │                                  │
│  │ - 命令黑名单                │  │                          │                                  │
│  └────────────────────────────┘  │                          │                                  │
└──────────────────────────────────┘                          └──────────────────────────────────┘
```

## 快速开始

### 1. 安装依赖

```bash
cd remote-bridge-prod
npm install
```

### 2. 配置

```bash
cp .env.example .env
# 编辑 .env 配置
# 重要：请修改 JWT_SECRET 和 AUTH_TOKEN
```

### 3. 启动服务端（在云服务器上）

```bash
# 通过 CLI
node bin/cli.js server --port=3000 --token=your-secret

# 或直接运行
npm run server
```

### 4. 启动守护进程（在本地机器上）

```bash
# 通过 CLI
node bin/cli.js daemon --server=ws://your-cloud-ip:3000/ws --token=your-secret

# 或直接运行
npm run daemon
```

### 5. 使用

- **Web 控制台**：在浏览器中打开 `http://your-cloud-ip:3000`
- **CLI**：`node bin/cli.js exec "ls -la" --server=http://your-cloud-ip:3000 --token=your-secret`
- **API**：`curl -H "Authorization: Bearer your-token" http://your-cloud-ip:3000/api/status`

## CLI 命令参考

```
remote-bridge server              启动云服务器
remote-bridge daemon              启动本地守护进程
remote-bridge status              检查服务器状态
remote-bridge exec <命令>         执行远程命令
remote-bridge history             查看命令历史
remote-bridge user add            添加用户（--username --password --role）
remote-bridge install-service     生成 systemd/launchd 服务文件
```

### 通用参数

```
--server=<url>      服务器地址
--token=<token>     认证令牌
--port=<port>       服务器端口
--log-level=<级别>  trace|debug|info|warn|error
--log-format=<格式> text|json
--timeout=<毫秒>    命令超时时间
--verbose           显示详细信息
```

## HTTP API

所有 API 端点需要 `Authorization: Bearer <token>` 请求头。

### 认证

| 方法 | 路径 | 说明 |
|------|------|------|
| POST | `/api/auth/login` | 用户名/密码登录，返回 JWT |
| POST | `/api/auth/refresh` | 刷新访问令牌 |
| POST | `/api/auth/register` | 注册新用户（仅管理员） |

### 命令

| 方法 | 路径 | 说明 |
|------|------|------|
| POST | `/api/command` | 在守护进程上执行命令 |
| GET | `/api/history` | 命令历史（支持过滤） |
| GET | `/api/history/:id` | 单条命令详情 |

### 守护进程

| 方法 | 路径 | 说明 |
|------|------|------|
| GET | `/api/daemons` | 列出已连接的守护进程 |
| GET | `/api/daemons/:id` | 单个守护进程详情 |
| GET | `/api/status` | 系统状态概览 |

### 会话

| 方法 | 路径 | 说明 |
|------|------|------|
| POST | `/api/sessions` | 创建会话 |
| GET | `/api/sessions` | 列出会话 |
| GET | `/api/sessions/:id` | 会话详情 |
| GET | `/api/sessions/:id/output` | 会话输出缓冲 |
| DELETE | `/api/sessions/:id` | 关闭会话 |

### 文件

| 方法 | 路径 | 说明 |
|------|------|------|
| POST | `/api/files/upload` | 上传文件到守护进程 |
| POST | `/api/files/download` | 从守护进程下载文件 |

### 可观测性

| 方法 | 路径 | 说明 |
|------|------|------|
| GET | `/healthz` | 健康检查 |
| GET | `/metrics` | Prometheus 指标 |
| GET | `/api/audit` | 审计日志（仅管理员） |

## RBAC 角色

| 角色 | 权限 |
|------|------|
| 管理员 (admin) | 全部权限（用户管理、审计日志、所有操作） |
| 运维 (operator) | 发送命令、读取守护进程、传输文件、读取历史 |
| 只读 (viewer) | 只读：查看守护进程、命令、历史 |

默认管理员凭据：`admin` / `admin`（首次登录后请立即修改）

## 安全特性

- **JWT 认证**：访问令牌 + 刷新令牌
- **RBAC**：3 个内置角色
- **速率限制**：令牌桶算法，按 IP 限制
- **IP 白名单**（可选）
- **命令黑名单**：阻止 `rm -rf /`、`mkfs`、fork bomb 等危险命令
- **命令白名单**（可选）：仅允许指定命令执行
- **审计日志**：所有命令和认证事件记录到 SQLite
- **Docker 沙箱**：隔离执行，禁止网络访问
- **资源限制**：最大并发命令数、输出大小、超时时间

## 系统服务安装

```bash
# Linux (systemd)
node bin/cli.js install-service daemon
sudo cp remote-bridge-daemon.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now remote-bridge-daemon

# macOS (launchd)
node bin/cli.js install-service daemon
cp com.remotebridge.daemon.plist ~/Library/LaunchAgents/
launchctl load ~/Library/LaunchAgents/com.remotebridge.daemon.plist
```

## 项目结构

```
remote-bridge-prod/
├── package.json
├── .env.example
├── README.md
├── bin/
│   └── cli.js                    # 统一 CLI 入口
├── common/
│   ├── logger.js                 # 结构化日志（JSON/文本）
│   ├── config.js                 # 配置加载（环境变量 + 文件 + 热重载）
│   └── pid-lock.js               # PID 文件单实例锁
├── server/
│   ├── index.js                  # 服务端主入口（661 行）
│   ├── modules/
│   │   ├── auth.js               # JWT + RBAC 认证
│   │   ├── rate-limiter.js       # 令牌桶速率限制器
│   │   ├── audit-log.js          # SQLite 审计追踪 + 命令历史
│   │   ├── daemon-registry.js    # 守护进程连接管理
│   │   ├── command-queue.js      # 命令队列 + 离线缓冲
│   │   └── session-manager.js    # 持久化终端会话
│   └── public/
│       └── index.html            # Web 控制台 UI
├── daemon/
│   ├── index.js                  # 守护进程主入口（381 行）
│   └── modules/
│       ├── executor.js           # 命令执行（Shell/PTY/Docker）
│       └── file-transfer.js      # 双向文件传输
└── test/
    └── test-all.js               # 集成测试
```

## 生产部署清单

1. 将 `JWT_SECRET` 修改为强随机值
2. 将 `AUTH_TOKEN` 修改为强密码
3. 首次登录后修改默认管理员密码
4. 配置 HTTPS/WSS（nginx 反向代理 + Let's Encrypt）
5. 生产环境配置 `IP_WHITELIST`
6. 启用 `DOCKER_ENABLED` 进行沙箱执行
7. 设置 `LOG_FORMAT=json` 用于日志聚合
8. 配置 Prometheus 抓取 `/metrics`
9. 安装为系统服务实现自动重启
10. 基于 `/healthz` 配置监控告警
