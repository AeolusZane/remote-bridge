# Agent 操作指南：Remote Bridge

> 本文件指导 AI Agent 如何操作 Remote Bridge —— 连接到远程服务器作为 Daemon，或在本机启动 Server。

## 前置条件

- 在**项目根目录**（即 `daemon.sh`、`server.sh`、`package.json` 所在目录）执行操作
- 依赖已安装（`node_modules` 存在）
- Node.js 18+

---

## 场景一：作为 Daemon 连接到远程服务器

**用户提供：** 服务器地址（如 `http://139.196.230.142`）和 Token（如 `8888`）

### 1. 检查 Server 是否可访问

```bash
curl -s http://<server-address>:3000/healthz
```

预期返回：`{"status":"ok","daemons":{...}}`

### 2. 配置 .env

> 已有 .env 则直接修改或确认关键项。

```
BRIDGE_SERVER=ws://<server-address>:3000/ws
BRIDGE_TOKEN=<token>
```

### 3. 检查是否已有 Daemon 在运行

```bash
cat bridge-daemon.pid 2>/dev/null && ps -p $(cat bridge-daemon.pid) 2>/dev/null && echo "RUNNING" || echo "NOT RUNNING"
```

### 4. 启动 Daemon

```bash
bash daemon.sh start
```

- 启动后持续运行，等待命令
- 日志会输出连接状态：`Connected` → `Authenticated` → `Ready to receive commands`
- 启动成功后在 Server 的 Web 控制台（`http://<server-address>:3000`）可看到当前机器上线

### 5. 停止 Daemon

```bash
bash daemon.sh stop
```

### 6. 验证连接

```bash
# 从 Server 端验证（通过 curl 调用 Server API）
curl -s http://<server-address>:3000/healthz
# daemons.connected 应 > 0

# 或在 Server 端执行测试命令（需先登录获取 JWT）
curl -s http://<server-address>:3000/api/daemons \
  -H "Authorization: Bearer $(curl -s -X POST http://<server-address>:3000/api/auth/login \
    -H 'Content-Type: application/json' \
    -d '{"username":"admin","password":"admin"}' | python3 -c 'import sys,json;print(json.load(sys.stdin)["token"])')"
```

---

## 场景二：在本机启动 Server

**用途：** 让本机变成一个可供远程 Daemon 连接的网关。

### 1. 配置 .env

```
SERVER_PORT=3000
SERVER_HOST=0.0.0.0
AUTH_TOKEN=<your-token>
JWT_SECRET=<openssl rand -base64 32 生成>
```

### 2. 启动 Server

```bash
bash server.sh start
```

### 3. 访问 Web 控制台

打开浏览器访问 `http://localhost:3000`

- 默认账号：`admin` / `admin`

### 4. 停止 Server

```bash
bash server.sh stop
```

---

## 常用快速命令参考

| 操作 | 命令 |
|------|------|
| 启动 Daemon | `bash daemon.sh start` |
| 停止 Daemon | `bash daemon.sh stop` |
| 重启 Daemon | `bash daemon.sh restart` |
| 启动 Server | `bash server.sh start` |
| 停止 Server | `bash server.sh stop` |
| 重启 Server | `bash server.sh restart` |
| 直接运行 Daemon（前台） | `node daemon/index.js` |
| 直接运行 Server（前台） | `node server/index.js` |
| 使用 CLI 执行远程命令 | `node bin/cli.js exec "ls -la" --server=ws://<host>:3000/ws` |
| 健康检查 | `curl http://<host>:3000/healthz` |
| 查看指标 | `curl http://<host>:3000/metrics` |

---

## 注意事项

1. **Daemon 和 Server 使用同一份代码**，启动方式不同决定角色
2. Daemon 的 `BRIDGE_TOKEN` 必须与 Server 的 `AUTH_TOKEN` 一致
3. Server 默认客户端登录凭据：`admin` / `admin`（首次登录后应立即修改）
4. 如需在公网生产部署 Server，强烈建议用 Nginx 反代开启 HTTPS
5. Daemon 启动后请保持终端进程存活，或用 systemd/launchd 注册为系统服务
