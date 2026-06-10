#!/bin/bash
set -e

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
PID_FILE="$SCRIPT_DIR/bridge.pid"
CMD="${1:-start}"

stop_server() {
  if [ ! -f "$PID_FILE" ]; then
    echo "[server] Not running."
    return 0
  fi
  PID=$(cat "$PID_FILE")
  if kill -0 "$PID" 2>/dev/null; then
    echo "[server] Stopping PID $PID..."
    kill "$PID"
    # Wait up to 5s for clean exit
    for i in $(seq 1 10); do
      sleep 0.5
      kill -0 "$PID" 2>/dev/null || break
    done
    kill -0 "$PID" 2>/dev/null && kill -9 "$PID" || true
    echo "[server] Stopped."
  else
    echo "[server] Process $PID not found, removing stale PID file."
  fi
  rm -f "$PID_FILE"
}

install_deps() {
  cd "$SCRIPT_DIR"
  if [ ! -d "node_modules" ] || [ "package.json" -nt "node_modules/.package-lock.json" ]; then
    echo "[install] Installing dependencies..."
    npm install
    chmod +x node_modules/node-pty/prebuilds/darwin-arm64/spawn-helper 2>/dev/null || true
    chmod +x node_modules/node-pty/prebuilds/darwin-x64/spawn-helper 2>/dev/null || true
    echo "[install] Done."
  fi
}

case "$CMD" in
  start)
    install_deps
    cd "$SCRIPT_DIR"
    echo "[server] Starting..."
    node server/index.js
    ;;
  stop)
    stop_server
    ;;
  restart)
    stop_server
    install_deps
    cd "$SCRIPT_DIR"
    echo "[server] Starting..."
    node server/index.js
    ;;
  *)
    echo "Usage: $0 [start|stop|restart]"
    exit 1
    ;;
esac
