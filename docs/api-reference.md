# API 参考

## 认证

所有 API 请求需要在 Header 中携带认证 Token：

```
Authorization: Bearer <token>
```

Token 通过环境变量 `AUTH_TOKEN` 配置，默认值为 `default-token`。

---

## POST /api/command

执行远程命令。

### 请求

**Content-Type**: `application/json`

```json
{
  "command": "string (required)",
  "timeout": "number (optional, ms, default: 30000)",
  "cwd": "string (optional, default: daemon working directory)"
}
```

**字段说明**

| 字段 | 类型 | 必填 | 说明 |
|------|------|------|------|
| command | string | 是 | 要执行的 shell 命令 |
| timeout | number | 否 | 超时时间（毫秒），默认 30000 |
| cwd | string | 否 | 工作目录，默认为 Daemon 启动目录 |

### 响应

**成功 (200)**

```json
{
  "stdout": "hello world\n",
  "stderr": "",
  "exitCode": 0,
  "duration": 12
}
```

**字段说明**

| 字段 | 类型 | 说明 |
|------|------|------|
| stdout | string | 标准输出 |
| stderr | string | 标准错误 |
| exitCode | number | 退出码，0 表示成功，-1 表示超时 |
| duration | number | 执行耗时（毫秒） |

### 错误

| 状态码 | 说明 | 响应示例 |
|--------|------|----------|
| 400 | 缺少 command 参数 | `{"error": "command is required"}` |
| 401 | 认证失败 | `{"error": "Unauthorized"}` |
| 403 | 命令被安全策略拦截 | `{"error": "Command blocked by security policy"}` |
| 503 | 无可用 Daemon | `{"error": "No daemon available"}` |

### 示例

```bash
# 基础执行
curl -X POST http://localhost:3000/api/command \
  -H "Authorization: Bearer my-token" \
  -H "Content-Type: application/json" \
  -d '{"command":"echo hello"}'

# 带超时
curl -X POST http://localhost:3000/api/command \
  -H "Authorization: Bearer my-token" \
  -H "Content-Type: application/json" \
  -d '{"command":"sleep 100","timeout":5000}'

# 指定工作目录
curl -X POST http://localhost:3000/api/command \
  -H "Authorization: Bearer my-token" \
  -H "Content-Type: application/json" \
  -d '{"command":"ls -la","cwd":"/tmp"}'
```

---

## POST /api/upload

上传文件到 Daemon。

### 请求

**Content-Type**: `multipart/form-data`

| 字段 | 类型 | 必填 | 说明 |
|------|------|------|------|
| file | File | 是 | 要上传的文件 |
| path | string | 否 | 远程目标路径，默认 `/uploads/<filename>` |

### 响应

**成功 (200)**

```json
{
  "success": true,
  "path": "/uploads/document.txt",
  "size": 1024
}
```

### 错误

| 状态码 | 说明 |
|--------|------|
| 400 | 缺少文件 |
| 401 | 认证失败 |
| 413 | 文件过大（超过 FILE_MAX_SIZE） |
| 503 | 无可用 Daemon |

### 示例

```bash
curl -X POST http://localhost:3000/api/upload \
  -H "Authorization: Bearer my-token" \
  -F "file=@local-file.txt" \
  -F "path=/remote/path/file.txt"
```

---

## GET /api/download

从 Daemon 下载文件。

### 请求

**Query 参数**

| 参数 | 类型 | 必填 | 说明 |
|------|------|------|------|
| path | string | 是 | 远程文件路径 |

### 响应

**成功 (200)**

返回文件流，Content-Type 为 `application/octet-stream`。

### 错误

| 状态码 | 说明 |
|--------|------|
| 400 | 缺少 path 参数 |
| 401 | 认证失败 |
| 404 | 文件不存在 |
| 503 | 无可用 Daemon |

### 示例

```bash
curl -X GET "http://localhost:3000/api/download?path=/remote/file.txt" \
  -H "Authorization: Bearer my-token" \
  -o downloaded-file.txt
```

---

## GET /api/history

查询命令执行历史。

### 请求

**Query 参数**

| 参数 | 类型 | 必填 | 说明 |
|------|------|------|------|
| limit | number | 否 | 返回条数，默认 50，最大 1000 |

### 响应

**成功 (200)**

```json
{
  "history": [
    {
      "id": 1,
      "command": "ls -la",
      "user": "api-user",
      "daemonId": "daemon-123",
      "stdout": "total 8\ndrwxr-xr-x  2 user user 4096 Jun 10 10:00 .\n",
      "stderr": "",
      "exitCode": 0,
      "duration": 45,
      "createdAt": "2026-06-10T10:30:00.000Z"
    }
  ]
}
```

**字段说明**

| 字段 | 类型 | 说明 |
|------|------|------|
| id | number | 记录 ID |
| command | string | 执行的命令 |
| user | string | 执行用户 |
| daemonId | string | 执行的 Daemon ID |
| stdout | string | 标准输出 |
| stderr | string | 标准错误 |
| exitCode | number | 退出码 |
| duration | number | 执行耗时（毫秒） |
| createdAt | string | 创建时间（ISO 8601） |

### 示例

```bash
curl -X GET "http://localhost:3000/api/history?limit=10" \
  -H "Authorization: Bearer my-token"
```

---

## GET /healthz

健康检查端点。

### 请求

无参数，无需认证。

### 响应

**成功 (200)**

```json
{
  "status": "ok",
  "uptime": 3600,
  "daemons": {
    "connected": 2,
    "list": [
      {
        "id": "daemon-123",
        "connectedAt": "2026-06-10T10:00:00.000Z",
        "lastHeartbeat": "2026-06-10T11:00:00.000Z",
        "info": {
          "hostname": "local-machine",
          "platform": "linux",
          "arch": "x64",
          "nodeVersion": "v18.0.0"
        }
      }
    ]
  }
}
```

**字段说明**

| 字段 | 类型 | 说明 |
|------|------|------|
| status | string | 服务状态，`ok` 或 `degraded` |
| uptime | number | 服务运行时间（秒） |
| daemons.connected | number | 已连接 Daemon 数量 |
| daemons.list | array | Daemon 详情列表 |

### 示例

```bash
curl http://localhost:3000/healthz
```

---

## WebSocket API

### Daemon 连接

**端点**: `ws://localhost:3000/ws`

**认证流程**

1. Daemon 连接后发送认证消息：

```json
{
  "type": "auth",
  "token": "your-token",
  "daemonId": "daemon-123"
}
```

2. Server 验证后响应：

```json
{
  "type": "auth_ok",
  "daemonId": "daemon-123"
}
```

### 心跳

Daemon 每 30 秒发送心跳：

```json
{
  "type": "heartbeat",
  "timestamp": 1718010000000,
  "activeCommands": 0,
  "systemInfo": {
    "loadAvg": [0.5, 0.3, 0.2],
    "freeMemory": 8589934592,
    "uptime": 3600
  }
}
```

Server 响应：

```json
{
  "type": "heartbeat_ack"
}
```

### Web 客户端连接

**端点**: `ws://localhost:3000/ws/web`

连接后自动接收初始状态：

```json
{
  "type": "init",
  "daemons": [...],
  "stats": {...},
  "sessions": [...],
  "recentHistory": [...]
}
```

后续接收实时更新：
- `daemon_connected` / `daemon_disconnected`
- `command_result` / `command_stream`
- `config_reloaded`

---

## 错误处理

### 通用错误格式

```json
{
  "error": "错误描述"
}
```

### 常见错误

| 错误信息 | 原因 | 解决方案 |
|---------|------|---------|
| `command is required` | 缺少 command 字段 | 在请求体中添加 command |
| `Unauthorized` | Token 无效或缺失 | 检查 Authorization header |
| `Command blocked by security policy` | 命令在黑名单中 | 修改命令或调整黑名单配置 |
| `No daemon available` | 无在线 Daemon | 启动 Daemon 并检查连接 |
| `Command timeout` | 执行超时 | 增加 timeout 或优化命令 |
| `File too large` | 文件超过限制 | 减小文件大小或调整 FILE_MAX_SIZE |
