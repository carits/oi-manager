#!/usr/bin/env bash
set -euo pipefail
: "${JUDGE_ROOT:?专项执行检查必须指定独立 oi-manager-judge 仓库的 JUDGE_ROOT}"
[[ -f "$JUDGE_ROOT/package.json" && -d "$JUDGE_ROOT/src" ]] || { echo "JUDGE_ROOT 不是 Judge 仓库" >&2; exit 1; }
cd "$JUDGE_ROOT"
exec pnpm run "$@"
