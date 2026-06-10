# 架构设计

## 系统架构

```
┌─────────────┐         HTTP/WS          ┌─────────────┐         WS          ┌─────────────┐
│   Client    │  ◄──────────────────►  │   Server    │  ◄────────────────►  │   Daemon    │
│  (AI Agent) │                         │   (Cloud)   │                         │   (Local)   │
└─────────────┘                         └─────────────┘                         └─────────────┘
                                              │                                        │
                                              ▼                                        ▼
                                        ┌─────────────┐                         ┌─────────────┐
                                        │   SQLite    │                         │  Command    │
                                        │   (Audit)   │                         │  Executor   │
                                        └─────────────┘                         └─────────────┘
```

## 组件职责

### Server（云端服务）

**核心职责**
- 提供 HTTP API 供外部调用
- 管理 Daemon 连接和认证
- 记录审计日志到 SQLite
- 提供 Web 前端界面
- 路由命令到可用 Daemon

**技术栈**
- Express.js：HTTP 服务
- ws：WebSocket 服务
- SQLite：审计日志存储
- JWT：认证令牌

**关键模块**
- `routes/command.js`：命令执行路由
- `routes/file.js`：文件传输路由
- `routes/history.js`：审计日志路由
- `ws/daemon-handler.js`：Daemon WebSocket 处理
- `audit.js`：审计日志模块
- `registry.js`：Daemon 注册表

### Daemon（本地守护进程）

**核心职责**
- 运行在目标机器上
- 通过 WebSocket 连接 Server
- 接收并执行命令
- 支持心跳和自动重连
- 文件传输处理

**技术栈**
- ws：WebSocket 客户端
- child_process：命令执行
- fs：文件操作

**关键模块**
- `executor.js`：命令执行器
- `file-transfer.js`：文件传输处理
- `heartbeat.js`：心跳管理

## 通信协议

### WebSocket 消息类型

**Server → Daemon**

| 类型 | 说明 | 字段 |
|------|------|------|
| `auth_ok` | 认证成功 | `daemonId` |
| `command` | 执行命令 | `id`, `command`, `cwd`, `timeout` |
| `heartbeat_ack` | 心跳响应 | - |
| `file_upload` | 文件上传 | `id`, `path`, `data` |
| `file_download_request` | 请求下载文件 | `id`, `path` |

**Daemon → Server**

| 类型 | 说明 | 字段 |
|------|------|------|
| `auth` | 认证请求 | `token`, `daemonId` |
| `heartbeat` | 心跳 | `timestamp`, `activeCommands`, `systemInfo` |
| `command_result` | 命令结果 | `id`, `stdout`, `stderr`, `exitCode`, `duration` |
| `command_stream` | 命令流输出 | `id`, `stream`, `data` |
| `file_download_response` | 文件下载响应 | `id`, `data`, `error` |

### HTTP API

| 方法 | 路径 | 说明 |
|------|------|------|
| POST | `/api/command` | 执行命令 |
| POST | `/api/upload` | 上传文件 |
| GET | `/api/download` | 下载文件 |
| GET | `/api/history` | 查询历史 |
| GET | `/healthz` | 健康检查 |

## 数据流

### 命令执行流程

```
1. Client → Server: POST /api/command
2. Server: 认证检查
3. Server: 查找可用 Daemon
4. Server → Daemon: WebSocket command 消息
5. Daemon: 执行命令
6. Daemon → Server: command_result 消息
7. Server: 记录审计日志
8. Server → Client: HTTP 响应
```

### 文件传输流程

**上传**
```
1. Client → Server: multipart/form-data
2. Server: 保存到临时目录
3. Server → Daemon: file_upload 消息（分块）
4. Daemon: 写入目标路径
5. Daemon → Server: 确认
6. Server → Client: 响应
```

**下载**
```
1. Client → Server: GET /api/download?path=xxx
2. Server → Daemon: file_download_request
3. Daemon: 读取文件（分块）
4. Daemon → Server: file_download_response
5. Server → Client: 文件流
```

## 状态管理

### Daemon 注册表

内存中维护所有 Daemon 连接状态：

```js
{
  id: 'daemon-123',
  ws: WebSocket,
  connectedAt: Date,
  lastHeartbeat: Date,
  info: {
    hostname: string,
    platform: string,
    arch: string,
    nodeVersion: string
  }
}
```

### 审计日志

SQLite 表结构：

```sql
CREATE TABLE commands (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  command TEXT NOT NULL,
  user TEXT,
  daemonId TEXT,
  stdout TEXT,
  stderr TEXT,
  exitCode INTEGER,
  duration INTEGER,
  createdAt DATETIME DEFAULT CURRENT_TIMESTAMP
);
```

## 扩展性设计

### 多 Daemon 支持

- 多个 Daemon 可连接同一 Server
- 命令路由到第一个可用 Daemon
- 未来可实现负载均衡策略

### 离线队列

- Daemon 断线时，命令进入队列
- Daemon 重连后自动重放
- 超时命令自动拒绝

### 插件机制

- 命令执行器可扩展（如 Docker 隔离）
- 认证方式可替换（JWT/API Key/OAuth）
- 存储后端可切换（SQLite/PostgreSQL/MongoDB）

## 性能考虑

### 连接管理

- WebSocket 长连接，避免频繁握手
- 心跳检测连接活性
- 自动重连机制

### 命令执行

- 最大并发命令数限制（默认 5）
- 超时自动终止
- 流式输出减少内存占用

### 文件传输

- 分块传输（64KB/块）
- 最大文件大小限制（100MB）
- 临时文件避免内存溢出

## 安全边界

### 网络层

- WebSocket 认证（Token）
- HTTP API 认证（Bearer Token）
- IP 白名单（可选）
- 速率限制

### 执行层

- 命令黑名单
- 超时控制
- 工作目录限制
- Docker 隔离（可选）

### 数据层

- 审计日志完整记录
- 敏感信息脱敏（未来）
- 日志轮转（未来）
