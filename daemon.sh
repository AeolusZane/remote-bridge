#!/bin/bash
set -e

BRIDGE_DIR="$(cd "$(dirname "$0")" && pwd)"
# PID file is written in cwd (where daemon is started from)
PID_FILE="$(pwd)/bridge-daemon.pid"
CMD="${1:-start}"

stop_daemon() {
  if [ ! -f "$PID_FILE" ]; then
    echo "[daemon] Not running (no PID file at $PID_FILE)."
    return 0
  fi
  PID=$(cat "$PID_FILE")
  if kill -0 "$PID" 2>/dev/null; then
    echo "[daemon] Stopping PID $PID..."
    kill "$PID"
    for i in $(seq 1 10); do
      sleep 0.5
      kill -0 "$PID" 2>/dev/null || break
    done
    kill -0 "$PID" 2>/dev/null && kill -9 "$PID" || true
    echo "[daemon] Stopped."
  else
    echo "[daemon] Process $PID not found, removing stale PID file."
  fi
  rm -f "$PID_FILE"
}

install_deps() {
  if [ ! -d "$BRIDGE_DIR/node_modules" ] || [ "$BRIDGE_DIR/package.json" -nt "$BRIDGE_DIR/node_modules/.package-lock.json" ]; then
    echo "[install] Installing dependencies..."
    cd "$BRIDGE_DIR"
    npm install
    chmod +x node_modules/node-pty/prebuilds/darwin-arm64/spawn-helper 2>/dev/null || true
    chmod +x node_modules/node-pty/prebuilds/darwin-x64/spawn-helper 2>/dev/null || true
    echo "[install] Done."
  fi
}

case "$CMD" in
  start)
    install_deps
    echo "[daemon] Starting from $(pwd)..."
    node "$BRIDGE_DIR/daemon/index.js"
    ;;
  stop)
    stop_daemon
    ;;
  restart)
    stop_daemon
    install_deps
    echo "[daemon] Starting from $(pwd)..."
    node "$BRIDGE_DIR/daemon/index.js"
    ;;
  *)
    echo "Usage: $0 [start|stop|restart]"
    exit 1
    ;;
esac
