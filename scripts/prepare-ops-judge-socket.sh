#!/usr/bin/env bash
set -euo pipefail

# The application also probes stale sockets at runtime. This systemd pre-start
# guard covers abrupt host/process termination before the application starts.
socket="${OPS_JUDGE_CONTROL_SOCKET:-}"
[[ -z "$socket" ]] && exit 0

case "$socket" in
  /var/lib/oi-manager-runtime/metrics/api-[0-9]*.ops.sock) ;;
  *) echo "拒绝处理不受信任的 Judge control socket 路径" >&2; exit 1 ;;
esac

[[ ! -e "$socket" && ! -L "$socket" ]] && exit 0
[[ -S "$socket" && ! -L "$socket" ]] || {
  echo "Judge control socket 路径不是 Unix socket：$socket" >&2
  exit 1
}

# Do not unlink a socket while another process is listening on it.
if ! command -v ss >/dev/null 2>&1; then
  echo "找不到 ss，拒绝在无法确认监听状态时清理 Judge control socket" >&2
  exit 1
fi
if ss -xlH | grep -Fq -- "$socket"; then
  echo "Judge control socket 仍被进程监听：$socket" >&2
  exit 1
fi

rm -f -- "$socket"
