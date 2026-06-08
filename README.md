# Remote Bridge Production

Production-grade remote command bridge system. Cloud server sends commands, local daemon executes them.

## Architecture

```
┌──────────────────────────────────┐     WebSocket (WSS)     ┌──────────────────────────────────┐
│         Cloud Server             │ ◄──────────────────────► │         Local Daemon             │
│                                  │      Long Connection     │                                  │
│  ┌────────────────────────────┐  │                          │  ┌────────────────────────────┐  │
│  │ Web Console (Browser UI)   │  │   Command / Result       │  │ Command Executor           │  │
│  │ - Command execution        │  │   File Transfer          │  │ - Shell (child_process)    │  │
│  │ - Daemon management        │  │   Heartbeat              │  │ - PTY (node-pty)           │  │
│  │ - Session management       │  │                          │  │ - Docker sandbox           │  │
│  │ - File upload/download     │  │                          │  └────────────────────────────┘  │
│  │ - Audit log viewer         │  │                          │  ┌────────────────────────────┐  │
│  │ - Stats dashboard          │  │                          │  │ File Transfer              │  │
│  └────────────────────────────┘  │                          │  │ - Chunked upload/download  │  │
│  ┌────────────────────────────┐  │                          │  │ - Directory listing        │  │
│  │ HTTP API (RESTful)         │  │                          │  └────────────────────────────┘  │
│  │ - Auth (JWT + RBAC)        │  │                          │  ┌────────────────────────────┐  │
│  │ - Command dispatch         │  │                          │  │ Self-ops                   │  │
│  │ - File transfer            │  │                          │  │ - PID lock (single inst)   │  │
│  │ - History & audit          │  │                          │  │ - Auto-reconnect           │  │
│  │ - Sessions                 │  │                          │  │ - Config hot-reload        │  │
│  └────────────────────────────┘  │                          │  │ - Graceful shutdown        │  │
│  ┌────────────────────────────┐  │                          │  └────────────────────────────┘  │
│  │ Observability              │  │                          │                                  │
│  │ - /healthz health check    │  │                          │                                  │
│  │ - /metrics Prometheus      │  │                          │                                  │
│  │ - Structured JSON logging  │  │                          │                                  │
│  │ - SQLite audit trail       │  │                          │                                  │
│  └────────────────────────────┘  │                          │                                  │
│  ┌────────────────────────────┐  │                          │                                  │
│  │ Security                   │  │                          │                                  │
│  │ - JWT + refresh tokens     │  │                          │                                  │
│  │ - RBAC (admin/ops/viewer)  │  │                          │                                  │
│  │ - Rate limiting            │  │                          │                                  │
│  │ - IP whitelist             │  │                          │                                  │
│  │ - Command blacklist        │  │                          │                                  │
│  └────────────────────────────┘  │                          │                                  │
└──────────────────────────────────┘                          └──────────────────────────────────┘
```

## Quick Start

### 1. Install dependencies

```bash
cd remote-bridge-prod
npm install
```

### 2. Configure

```bash
cp .env.example .env
# Edit .env with your settings
# IMPORTANT: Change JWT_SECRET and AUTH_TOKEN
```

### 3. Start Server (on your cloud machine)

```bash
# Via CLI
node bin/cli.js server --port=3000 --token=your-secret

# Or directly
npm run server
```

### 4. Start Daemon (on your local machine)

```bash
# Via CLI
node bin/cli.js daemon --server=ws://your-cloud-ip:3000/ws --token=your-secret

# Or directly
npm run daemon
```

### 5. Use

- **Web Console**: Open `http://your-cloud-ip:3000` in browser
- **CLI**: `node bin/cli.js exec "ls -la" --server=http://your-cloud-ip:3000 --token=your-secret`
- **API**: `curl -H "Authorization: Bearer your-token" http://your-cloud-ip:3000/api/status`

## CLI Reference

```
remote-bridge server              Start cloud server
remote-bridge daemon              Start local daemon
remote-bridge status              Check server status
remote-bridge exec <command>      Execute remote command
remote-bridge history             View command history
remote-bridge user add            Add user (--username --password --role)
remote-bridge install-service     Generate systemd/launchd service file
```

### Common flags

```
--server=<url>      Server URL
--token=<token>     Auth token
--port=<port>       Server port
--log-level=<lvl>   trace|debug|info|warn|error
--log-format=<fmt>  text|json
--timeout=<ms>      Command timeout
--verbose           Extra details
```

## HTTP API

All API endpoints require `Authorization: Bearer <token>` header.

### Auth

| Method | Path | Description |
|--------|------|-------------|
| POST | `/api/auth/login` | Login with username/password, returns JWT |
| POST | `/api/auth/refresh` | Refresh access token |
| POST | `/api/auth/register` | Register new user (admin only) |

### Commands

| Method | Path | Description |
|--------|------|-------------|
| POST | `/api/command` | Execute command on daemon |
| GET | `/api/history` | Command history (with filters) |
| GET | `/api/history/:id` | Single command detail |

### Daemons

| Method | Path | Description |
|--------|------|-------------|
| GET | `/api/daemons` | List connected daemons |
| GET | `/api/daemons/:id` | Single daemon detail |
| GET | `/api/status` | System status overview |

### Sessions

| Method | Path | Description |
|--------|------|-------------|
| POST | `/api/sessions` | Create session |
| GET | `/api/sessions` | List sessions |
| GET | `/api/sessions/:id` | Session detail |
| GET | `/api/sessions/:id/output` | Session output buffer |
| DELETE | `/api/sessions/:id` | Close session |

### Files

| Method | Path | Description |
|--------|------|-------------|
| POST | `/api/files/upload` | Upload file to daemon |
| POST | `/api/files/download` | Download file from daemon |

### Observability

| Method | Path | Description |
|--------|------|-------------|
| GET | `/healthz` | Health check |
| GET | `/metrics` | Prometheus metrics |
| GET | `/api/audit` | Audit log (admin only) |

## RBAC Roles

| Role | Permissions |
|------|------------|
| admin | Everything (user management, audit log, all operations) |
| operator | Send commands, read daemons, transfer files, read history |
| viewer | Read-only: view daemons, commands, history |

Default admin credentials: `admin` / `admin` (change immediately after first login)

## Security Features

- **JWT authentication** with access + refresh tokens
- **RBAC** with 3 built-in roles
- **Rate limiting** (token bucket, per-IP)
- **IP whitelist** (optional)
- **Command blacklist** (blocks `rm -rf /`, `mkfs`, fork bombs, etc.)
- **Command whitelist** (optional, restricts to allowed commands only)
- **Audit logging** (all commands and auth events to SQLite)
- **Docker sandbox** (isolated execution with no network)
- **Resource limits** (max concurrent commands, output size, timeout)

## System Service Installation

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

## Project Structure

```
remote-bridge-prod/
├── package.json
├── .env.example
├── README.md
├── bin/
│   └── cli.js                    # Unified CLI entry point
├── common/
│   ├── logger.js                 # Structured logger (JSON/text)
│   ├── config.js                 # Config loader (env + file + hot-reload)
│   └── pid-lock.js               # PID file single-instance lock
├── server/
│   ├── index.js                  # Server main entry (661 lines)
│   ├── modules/
│   │   ├── auth.js               # JWT + RBAC authentication
│   │   ├── rate-limiter.js       # Token bucket rate limiter
│   │   ├── audit-log.js          # SQLite audit trail + command history
│   │   ├── daemon-registry.js    # Daemon connection management
│   │   ├── command-queue.js      # Command queue + offline buffering
│   │   └── session-manager.js    # Persistent terminal sessions
│   └── public/
│       └── index.html            # Web console UI
├── daemon/
│   ├── index.js                  # Daemon main entry (381 lines)
│   └── modules/
│       ├── executor.js           # Command execution (shell/PTY/Docker)
│       └── file-transfer.js      # Bidirectional file transfer
└── test/
    └── test-all.js               # Integration tests
```

## Production Deployment Checklist

1. Change `JWT_SECRET` to a strong random value
2. Change `AUTH_TOKEN` to a strong password
3. Change default admin password after first login
4. Set up HTTPS/WSS (nginx reverse proxy + Let's Encrypt)
5. Configure `IP_WHITELIST` for production
6. Enable `DOCKER_ENABLED` for sandboxed execution
7. Set `LOG_FORMAT=json` for log aggregation
8. Set up Prometheus scraping on `/metrics`
9. Install as system service for auto-restart
10. Set up monitoring alerts on `/healthz`
