# Remote Bridge 使用指南

Remote Bridge 是一个生产级远程命令桥接系统，由两部分组成：

- **Server 端**：部署在公共服务器上，提供 Web 控制台和 HTTP API
- **Daemon 端**：部署在个人电脑或目标机器上，执行命令并回传结果

两者通过 WebSocket 长连接通信。典型场景：你在云服务器上部署 Server，在开发机上运行 Daemon，通过浏览器远程执行命令、管理文件、查看日志。

---

## 场景一：在公共服务器上安装 Server

适用：运维/管理员在云端服务器（阿里云、腾讯云等）部署 Server 端。

### 1. 环境要求

- Node.js 18+（推荐 20 LTS）
- 公网可达的 IP 或域名
- 可选：Docker（用于沙箱执行）

### 2. 安装步骤

```bash
# 克隆代码
git clone https://code.fineres.com/scm/~aeolus.zhang/aeolus-bridge.git remote-bridge-prod
cd remote-bridge-prod

# 安装依赖
npm install

# 可选：安装 Docker 支持（沙箱执行）
npm install dockerode
```

### 3. 配置

```bash
cp .env.example .env
```

编辑 `.env` 文件，**必须修改以下配置**：

```bash
# 生成安全的 JWT 密钥（必须修改）
JWT_SECRET=$(openssl rand -base64 32)

# 传统 Token 认证（向后兼容，可选）
AUTH_TOKEN=your-strong-password

# Server 监听配置
SERVER_PORT=3000
SERVER_HOST=0.0.0.0

# 安全配置
RATE_LIMIT_MAX_REQUESTS=100
IP_WHITELIST=                    # 可选：限制访问 IP，逗号分隔
MAX_DAEMONS=10                   # 最大 Daemon 连接数

# 数据库
DB_PATH=./data/bridge.db

# 日志
LOG_LEVEL=info
LOG_DIR=./logs
```

### 4. 启动 Server

```bash
# 方式一：通过 npm（推荐）
npm run server

# 方式二：通过 CLI
node bin/cli.js server --port=3000

# 方式三：直接运行
node server/index.js
```

启动成功后访问 `http://your-server-ip:3000` 进入 Web 控制台。

### 5. 注册为系统服务（生产环境推荐）

**Linux (systemd)**：

```bash
sudo tee /etc/systemd/system/bridge-server.service > /dev/null << 'EOF'
[Unit]
Description=Remote Bridge Server
After=network.target

[Service]
Type=simple
User=bridge
WorkingDirectory=/opt/remote-bridge-prod
ExecStart=/usr/bin/node server/index.js
Restart=always
RestartSec=10
Environment=NODE_ENV=production

[Install]
WantedBy=multi-user.target
EOF

sudo systemctl daemon-reload
sudo systemctl enable bridge-server
sudo systemctl start bridge-server
sudo systemctl status bridge-server
```

**macOS (launchd)**：

```bash
cat > ~/Library/LaunchAgents/com.bridge.server.plist << 'EOF'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>com.bridge.server</string>
  <key>ProgramArguments</key>
  <array>
    <string>/usr/local/bin/node</string>
    <string>server/index.js</string>
  </array>
  <key>WorkingDirectory</key>
  <string>/opt/remote-bridge-prod</string>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <true/>
  <key>StandardOutPath</key>
  <string>/opt/remote-bridge-prod/logs/server.log</string>
  <key>StandardErrorPath</key>
  <string>/opt/remote-bridge-prod/logs/server-error.log</string>
</dict>
</plist>
EOF

launchctl load ~/Library/LaunchAgents/com.bridge.server.plist
```

### 6. 验证安装

```bash
# 检查服务状态
curl http://localhost:3000/healthz

# 查看日志
tail -f logs/server.log

# 查看监控指标
curl http://localhost:3000/metrics
```

### 7. 防火墙配置

确保开放 Server 端口（默认 3000）：

```bash
# UFW (Ubuntu)
sudo ufw allow 3000/tcp

# firewalld (CentOS/RHEL)
sudo firewall-cmd --permanent --add-port=3000/tcp
sudo firewall-cmd --reload

# iptables
sudo iptables -A INPUT -p tcp --dport 3000 -j ACCEPT
```

---

## 场景二：在个人电脑上安装 Daemon

适用：开发者在自己的开发机、笔记本或目标机器上安装 Daemon 端。

### 1. 环境要求

- Node.js 18+（推荐 20 LTS）
- 能访问 Server 的网络（公网或内网）
- 可选：node-pty（PTY 终端支持）、Docker（沙箱执行）

### 2. 安装步骤

```bash
# 克隆代码（与 Server 相同仓库）
git clone https://code.fineres.com/scm/~aeolus.zhang/aeolus-bridge.git remote-bridge-prod
cd remote-bridge-prod

# 安装依赖
npm install

# 可选：安装 PTY 支持（vim、top 等交互式命令）
npm install node-pty

# 可选：安装 Docker 支持（沙箱执行）
npm install dockerode
```

### 3. 配置

```bash
cp .env.example .env
```

编辑 `.env` 文件，**必须配置 Server 地址**：

```bash
# 连接 Server（必须修改）
BRIDGE_SERVER=ws://your-server-ip:3000/ws
BRIDGE_TOKEN=your-strong-password    # 与 Server 的 AUTH_TOKEN 一致

# Daemon 标识（可选，默认自动生成）
DAEMON_ID=my-laptop

# 执行配置
EXEC_TIMEOUT=30000                   # 命令超时（毫秒）
EXEC_SHELL=/bin/sh                   # 或 /bin/bash、/bin/zsh
MAX_CONCURRENT_COMMANDS=5            # 最大并发命令数

# 命令过滤（安全配置）
COMMAND_BLACKLIST=rm -rf /,mkfs,dd if=/dev/zero,> /dev/sda,:(){ :|:& };:

# Docker 沙箱（可选）
DOCKER_ENABLED=false
DOCKER_IMAGE=node:18-alpine
DOCKER_NETWORK=none
DOCKER_MEMORY_LIMIT=512m
DOCKER_CPU_LIMIT=1.0

# 文件传输
FILE_MAX_SIZE=10485760               # 10MB
FILE_CHUNK_SIZE=65536                # 64KB

# 自运维
HEARTBEAT_INTERVAL=30000             # 心跳间隔（毫秒）
RECONNECT_INTERVAL=5000              # 重连间隔（毫秒）
```

### 4. 启动 Daemon

```bash
# 方式一：通过 npm（推荐）
npm run daemon

# 方式二：通过 CLI
node bin/cli.js daemon --server=ws://your-server-ip:3000/ws

# 方式三：直接运行
node daemon/index.js
```

启动成功后会看到：

```
[daemon] Connected to ws://your-server-ip:3000/ws
[daemon] Daemon ID: my-laptop
[daemon] Ready to execute commands
```

### 5. 注册为系统服务

**Linux (systemd)**：

```bash
sudo tee /etc/systemd/system/bridge-daemon.service > /dev/null << 'EOF'
[Unit]
Description=Remote Bridge Daemon
After=network.target

[Service]
Type=simple
User=deploy
WorkingDirectory=/opt/remote-bridge-prod
ExecStart=/usr/bin/node daemon/index.js
Restart=always
RestartSec=5
Environment=NODE_ENV=production
Environment=BRIDGE_SERVER=ws://your-server-ip:3000/ws
Environment=BRIDGE_TOKEN=your-token

[Install]
WantedBy=multi-user.target
EOF

sudo systemctl daemon-reload
sudo systemctl enable bridge-daemon
sudo systemctl start bridge-daemon
sudo systemctl status bridge-daemon
```

**macOS (launchd)**：

```bash
cat > ~/Library/LaunchAgents/com.bridge.daemon.plist << 'EOF'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>com.bridge.daemon</string>
  <key>ProgramArguments</key>
  <array>
    <string>/usr/local/bin/node</string>
    <string>daemon/index.js</string>
  </array>
  <key>WorkingDirectory</key>
  <string>/opt/remote-bridge-prod</string>
  <key>EnvironmentVariables</key>
  <dict>
    <key>BRIDGE_SERVER</key>
    <string>ws://your-server-ip:3000/ws</string>
    <key>BRIDGE_TOKEN</key>
    <string>your-token</string>
  </dict>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <true/>
  <key>StandardOutPath</key>
  <string>/opt/remote-bridge-prod/logs/daemon.log</string>
  <key>StandardErrorPath</key>
  <string>/opt/remote-bridge-prod/logs/daemon-error.log</string>
</dict>
</plist>
EOF

launchctl load ~/Library/LaunchAgents/com.bridge.daemon.plist
```

### 6. 验证连接

在 Server 的 Web 控制台（`http://your-server-ip:3000`）的 "Daemons" 面板应能看到你的 Daemon 在线。

或通过 CLI 验证：

```bash
# 在 Server 端执行
node bin/cli.js status
node bin/cli.js list
```

### 7. 多 Daemon 部署

你可以在多台机器上安装 Daemon，每个 Daemon 会自动注册到 Server：

```bash
# 机器 A（开发机）
DAEMON_ID=dev-machine npm run daemon

# 机器 B（测试机）
DAEMON_ID=test-server npm run daemon

# 机器 C（生产机）
DAEMON_ID=prod-server npm run daemon
```

Server 会自动管理所有 Daemon，执行命令时可选择目标机器。

---

## 使用方式

Server 和 Daemon 都安装完成后，有三种方式使用：

### 1. Web 控制台

浏览器访问 `http://your-server-ip:3000`

**默认账号**：`admin` / `admin`（首次登录后请立即修改密码）

**功能面板**：

| 面板 | 功能 |
|------|------|
| **Dashboard** | 系统总览：在线 Daemon 数、命令统计、资源使用 |
| **Daemons** | 管理所有 Daemon：状态、选择目标、查看详情 |
| **Terminal** | 交互式命令执行：实时输出、历史记录、快捷命令 |
| **Files** | 文件管理器：上传/下载、浏览目录、创建/删除/重命名 |
| **Sessions** | 会话管理：查看活跃会话、历史输出、重连 |
| **History** | 命令历史：搜索、过滤、审计日志 |
| **Settings** | 系统设置：用户管理、角色权限、安全配置 |

### 2. CLI 命令行

```bash
# 查看系统状态
node bin/cli.js status

# 列出在线 Daemon
node bin/cli.js list

# 执行命令（默认在最优 Daemon 上）
node bin/cli.js exec "ls -la"
node bin/cli.js exec "df -h" --cwd=/tmp

# 指定 Daemon 执行
node bin/cli.js exec "hostname" --daemon=my-laptop

# 文件传输
node bin/cli.js upload ./local.txt /remote/path/
node bin/cli.js download /remote/file.txt ./local/

# 查看历史
node bin/cli.js history --limit=20

# 管理会话
node bin/cli.js sessions
node bin/cli.js session-create --daemon=my-laptop --cwd=/home
```

### 3. HTTP API

完整 API 文档见 `docs/api.md`，常用端点：

```bash
# 认证（获取 JWT Token）
curl -X POST http://localhost:3000/api/auth/login \
  -H 'Content-Type: application/json' \
  -d '{"username":"admin","password":"admin"}'

# 使用 Token 调用 API
TOKEN="eyJhbGciOiJIUzI1NiIs..."

# 查看状态
curl -H "Authorization: Bearer $TOKEN" http://localhost:3000/api/status

# 列出 Daemon
curl -H "Authorization: Bearer $TOKEN" http://localhost:3000/api/daemons

# 执行命令
curl -X POST http://localhost:3000/api/command \
  -H "Authorization: Bearer $TOKEN" \
  -H 'Content-Type: application/json' \
  -d '{"command":"echo hello","timeout":30000}'

# 上传文件
curl -X POST http://localhost:3000/api/files/upload \
  -H "Authorization: Bearer $TOKEN" \
  -H 'Content-Type: application/json' \
  -d '{"filename":"test.txt","path":"/tmp","data":"SGVsbG8="}'

# 下载文件
curl -X POST http://localhost:3000/api/files/download \
  -H "Authorization: Bearer $TOKEN" \
  -H 'Content-Type: application/json' \
  -d '{"path":"/tmp/test.txt"}'

# 查看历史
curl -H "Authorization: Bearer $TOKEN" "http://localhost:3000/api/history?limit=20"

# 查看审计日志
curl -H "Authorization: Bearer $TOKEN" "http://localhost:3000/api/audit?limit=50"
```

---

## 安全配置

### RBAC 权限模型

| 角色 | 权限 |
|------|------|
| **admin** | 全部权限：执行命令、管理文件、管理用户、查看审计 |
| **operator** | 执行命令、管理文件、查看历史 |
| **viewer** | 只读：查看状态、历史、审计 |

### 命令过滤

```bash
# 黑名单（禁止执行）
COMMAND_BLACKLIST=rm -rf /,mkfs,dd if=/dev/zero

# 白名单（只允许这些，设置后黑名单失效）
COMMAND_WHITELIST=ls,cat,df,ps,top
```

### IP 白名单

```bash
IP_WHITELIST=192.168.1.0/24,10.0.0.100
```

### Docker 沙箱

```bash
DOCKER_ENABLED=true
DOCKER_IMAGE=node:18-alpine
DOCKER_NETWORK=none          # 禁用网络
DOCKER_MEMORY_LIMIT=512m
DOCKER_CPU_LIMIT=1.0
DOCKER_TIMEOUT=30000
```

---

## 故障排查

### Daemon 无法连接 Server

```bash
# 1. 检查 Server 是否运行
curl http://your-server-ip:3000/healthz

# 2. 检查网络连通性
telnet your-server-ip 3000

# 3. 检查防火墙
sudo ufw status

# 4. 检查 Token 是否一致
# Server 的 AUTH_TOKEN 必须等于 Daemon 的 BRIDGE_TOKEN
```

### 命令执行超时

```bash
# 增加超时时间
EXEC_TIMEOUT=60000  # 60秒

# 检查 Daemon 负载
node bin/cli.js status
```

### Web 控制台无法访问

```bash
# 1. 检查 Server 监听地址
SERVER_HOST=0.0.0.0  # 不能是 127.0.0.1

# 2. 检查浏览器控制台错误
# F12 → Console

# 3. 清除浏览器缓存
```

### 查看日志

```bash
# Server 日志
tail -f logs/server.log

# Daemon 日志
tail -f logs/daemon.log

# systemd 日志
sudo journalctl -u bridge-server -f
sudo journalctl -u bridge-daemon -f
```

---

## 生产部署建议

1. **修改默认密码**：首次登录后立即修改 admin 密码
2. **使用强 JWT_SECRET**：`openssl rand -base64 32` 生成
3. **启用 HTTPS**：使用 Nginx/Caddy 反向代理 + Let's Encrypt
4. **配置 IP 白名单**：限制访问来源
5. **启用 Docker 沙箱**：隔离执行环境
6. **定期备份数据库**：`data/bridge.db`
7. **监控日志**：配置 logrotate 防止磁盘满
8. **限制 Daemon 数量**：`MAX_DAEMONS=10`

---

## 架构概览

```
┌─────────────────────────────────────────────────────────────┐
│                      用户访问层                              │
│  ┌─────────────┐  ┌─────────────┐  ┌─────────────────────┐ │
│  │ Web Console │  │     CLI     │  │    HTTP API         │ │
│  │  (浏览器)   │  │ (命令行)    │  │ (curl/脚本/集成)    │ │
│  └──────┬──────┘  └──────┬──────┘  └──────────┬──────────┘ │
└─────────┼────────────────┼────────────────────┼────────────┘
          │                │                    │
          └────────────────┼────────────────────┘
                           │
┌──────────────────────────┼──────────────────────────────────┐
│                   Server (云端)                              │
│  ┌───────────────────────┴───────────────────────────────┐  │
│  │              HTTP Server (Express)                    │  │
│  │  ┌─────────┐ ┌──────────┐ ┌───────────────────────┐  │  │
│  │  │  Auth   │ │ RBAC     │ │ Rate Limiter          │  │  │
│  │  │  JWT    │ │ 权限控制 │ │ 速率限制              │  │  │
│  │  └─────────┘ └──────────┘ └───────────────────────┘  │  │
│  └───────────────────────┬───────────────────────────────┘  │
│                          │                                   │
│  ┌───────────────────────┴───────────────────────────────┐  │
│  │              WebSocket Server                         │  │
│  │  ┌─────────────────┐  ┌────────────────────────────┐ │  │
│  │  │ Daemon Registry │  │ Command Queue              │ │  │
│  │  │ Daemon 注册表   │  │ 命令队列                   │ │  │
│  │  └─────────────────┘  └────────────────────────────┘ │  │
│  └───────────────────────┬───────────────────────────────┘  │
│                          │                                   │
│  ┌───────────────────────┴───────────────────────────────┐  │
│  │              Storage Layer                            │  │
│  │  ┌──────────┐ ┌──────────────┐ ┌──────────────────┐  │  │
│  │  │ SQLite   │ │ Audit Log    │ │ Session Manager  │  │  │
│  │  │ 数据库   │ │ 审计日志     │ │ 会话管理         │  │  │
│  │  └──────────┘ └──────────────┘ └──────────────────┘  │  │
│  └───────────────────────────────────────────────────────┘  │
└──────────────────────────┬──────────────────────────────────┘
                           │ WebSocket
                           │ (长连接)
          ┌────────────────┼────────────────┐
          │                │                │
┌─────────┴──────┐ ┌──────┴───────┐ ┌──────┴───────┐
│  Daemon 1      │ │  Daemon 2    │ │  Daemon 3    │
│  (开发机)      │ │  (测试机)    │ │  (生产机)    │
│                │ │              │ │              │
│ ┌────────────┐ │ │ ┌──────────┐ │ │ ┌──────────┐ │
│ │ Executor   │ │ │ │ Executor │ │ │ │ Executor │ │
│ │ Shell/PTY  │ │ │ │ Docker   │ │ │ │ Shell    │ │
│ └────────────┘ │ │ └──────────┘ │ │ └──────────┘ │
│ ┌────────────┐ │ │ ┌──────────┐ │ │ ┌──────────┐ │
│ │ File       │ │ │ │ File     │ │ │ │ File     │ │
│ │ Transfer   │ │ │ │ Transfer │ │ │ │ Transfer │ │
│ └────────────┘ │ │ └──────────┘ │ │ └──────────┘ │
└────────────────┘ └──────────────┘ └──────────────┘
```

---

**文档版本**: v1.0  
**更新日期**: 2026-06-08  
**仓库地址**: https://code.fineres.com/scm/~aeolus.zhang/aeolus-bridge
