# Remote Bridge

轻量级远程命令执行网关，让 AI Agent 安全地在本地机器执行命令、传输文件。

## 特性

- 远程命令执行，实时返回 stdout/stderr/exitCode
- WebSocket 双向通信，心跳自动重连
- 文件分块传输，最大 100MB
- 完整审计日志
- 命令黑名单 + 超时控制 + 速率限制
- 内置 Web 终端

## 快速开始

```bash
# 安装依赖
cd remote-bridge && npm install

# 启动 Server
node server/index.js

# 启动 Daemon（新终端）
node daemon/index.js

# 执行命令
curl -X POST http://localhost:3000/api/command \
  -H "Authorization: Bearer default-token" \
  -H "Content-Type: application/json" \
  -d '{"command":"echo hello"}'
```

访问 `http://localhost:3000/` 打开 Web 终端。

## 文档

- [架构设计](docs/architecture.md) — 系统架构、通信协议、数据流
- [API 参考](docs/api-reference.md) — 完整 API 文档和示例

## 配置

通过环境变量配置，详见 [API 参考](docs/api-reference.md#配置)。

常用配置：

| 环境变量 | 默认值 | 说明 |
|---------|--------|------|
| SERVER_PORT | 3000 | Server 端口 |
| AUTH_TOKEN | default-token | API Token |
| BRIDGE_SERVER | ws://localhost:3000/ws | Server 地址 |
| EXEC_TIMEOUT | 30000 | 命令超时（ms） |

## 许可

MIT © 2026
