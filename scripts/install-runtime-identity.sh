#!/usr/bin/env bash
set -euo pipefail
# 仅安装可信清单与实例配置；不构建、不重启服务、不执行迁移。
[[ "$(id -u)" == 0 ]] || { echo "请使用 sudo 安装"; exit 1; }
[[ $# == 4 ]] || { echo "用法: root component instance manifest"; exit 1; }
ROOT="$(realpath "$1")"
COMPONENT="$2"
INSTANCE="$3"
MANIFEST="$(realpath "$4")"
case "$COMPONENT:$INSTANCE" in
  api:3302|api:3303) UNIT="oi-manager-server@$INSTANCE.service";;
  api:legacy) UNIT="oi-manager-server.service";;
  web:3000|web:3001)
    if [[ -f /etc/systemd/system/oi-manager-web@.service ]]; then
      UNIT="oi-manager-web@$INSTANCE.service"
    elif [[ "$INSTANCE" == 3000 ]]; then
      UNIT="oi-manager-web.service"
    else
      echo "未安装 oi-manager-web@.service，无法启用双槽位实例 $INSTANCE" >&2
      exit 1
    fi
    ;;
  web:legacy) UNIT="oi-manager-web.service";;
  worker:singleton) UNIT="oi-manager-worker.service";;
  executor:[1-9]*) [[ "$INSTANCE" =~ ^[1-9][0-9]*$ ]] || exit 1; UNIT="oi-manager-executor@$INSTANCE.service";;
  judge:local) UNIT="oi-manager-judge.service";;
  *) echo "非法组件或实例"; exit 1;;
esac
ENTRY="$(node -p 'JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")).entry' "$MANIFEST")"
node --input-type=module - "$ROOT" "$MANIFEST" "$COMPONENT" "$ENTRY" <<'NODE'
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
const [root, file, component, entry] = process.argv.slice(2);
const { validateManifest } = await import(pathToFileURL(root + '/scripts/lib/runtime-identity.mjs'));
validateManifest(JSON.parse(readFileSync(file, 'utf8')), root, component, entry);
NODE
[[ "$ROOT" =~ ^/[a-zA-Z0-9_./-]+$ ]] || { echo "非法制品目录"; exit 1; }
COMMIT="$(node -p 'JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")).commit' "$MANIFEST")"
TRUSTED="/etc/oi-manager/releases/$COMMIT/$COMPONENT.json"
install -d -o root -g root -m 0755 "$(dirname "$TRUSTED")"
if [[ -f "$TRUSTED" ]]; then
  cmp -s "$MANIFEST" "$TRUSTED" || { echo "该提交已有不同制品；拒绝覆盖清单"; exit 1; }
else
  install -o root -g root -m 0444 "$MANIFEST" "$TRUSTED"
fi
SHA="$(sha256sum "$TRUSTED" | cut -d' ' -f1)"
RUNTIME_USER="${RUNTIME_USER:-oi-manager}"
RUNTIME_GROUP="${RUNTIME_GROUP:-$RUNTIME_USER}"
if [[ -n "${OI_MANAGER_NODE_BIN:-}" ]]; then
  RUNTIME_NODE_BIN="$OI_MANAGER_NODE_BIN"
else
  RUNTIME_NODE_BIN="$(command -v node || true)"
fi
[[ -n "$RUNTIME_NODE_BIN" && -x "$RUNTIME_NODE_BIN" ]] || { echo "找不到可执行的 Node" >&2; exit 1; }
id "$RUNTIME_USER" >/dev/null 2>&1 || { echo "运行用户不存在：$RUNTIME_USER"; exit 1; }
install -d -o "$RUNTIME_USER" -g "$RUNTIME_GROUP" -m 0700 "$ROOT/.run"
install -d -o "$RUNTIME_USER" -g "$RUNTIME_GROUP" -m 0700 "$ROOT/.run/runtime-identities"
START_ENV=""
START_ARGS=""
case "$COMPONENT" in
  api) WORK_DIR="$ROOT/apps/server"; START_ENV="PORT=$INSTANCE API_HOST=127.0.0.1 SKIP_JUDGE_RECOVERY=true DISABLE_BACKGROUND_JOBS=true";;
  worker|executor) WORK_DIR="$ROOT/apps/server";;
  web) WORK_DIR="$ROOT/apps/web"; WEB_PORT="$INSTANCE"; [[ "$WEB_PORT" == legacy ]] && WEB_PORT=3000; START_ARGS="start -H 127.0.0.1 -p $WEB_PORT";;
  judge) WORK_DIR="$ROOT";;
esac
[[ "$ENTRY" =~ ^[a-zA-Z0-9_./-]+$ ]] || { echo "非法入口"; exit 1; }
DROPIN="/etc/systemd/system/$UNIT.d"
install -d -o root -g root -m 0755 "$DROPIN"
if [[ "$COMPONENT" == api || "$COMPONENT" == worker || "$COMPONENT" == executor ]]; then
  guard_dir=/usr/local/lib/oi-manager
  install -d -o root -g root -m 0755 "$guard_dir"
  guard_tmp="$(mktemp "$guard_dir/check-library-runtime.XXXXXXXX")"
  install -o root -g root -m 0444 "$ROOT/scripts/check-library-runtime.cjs" "$guard_tmp"
  mv -f -- "$guard_tmp" "$guard_dir/check-library-runtime.cjs"
  # This separate drop-in survives restoring the previous release's runtime-identity.conf.
  printf '[Service]\nExecStartPre="%s" "%s/check-library-runtime.cjs"\n' "$RUNTIME_NODE_BIN" "$guard_dir" > "$DROPIN/library-compatibility.conf.next"
  mv -f -- "$DROPIN/library-compatibility.conf.next" "$DROPIN/library-compatibility.conf"
fi
cat > "$DROPIN/runtime-identity.conf" <<EOF
[Service]
Environment=RUNTIME_COMPONENT=$COMPONENT
Environment=RUNTIME_ARTIFACT_ROOT=$ROOT
Environment=RUNTIME_MANIFEST_PATH=$TRUSTED
Environment=RUNTIME_MANIFEST_SHA256=$SHA
Environment=RUNTIME_IDENTITY_FILE=$ROOT/.run/runtime-identities/$COMPONENT-$INSTANCE.json
ExecStart=
WorkingDirectory=$WORK_DIR
ExecStart=/usr/bin/env $START_ENV $RUNTIME_NODE_BIN "$ROOT/scripts/start-with-runtime-identity.mjs" $ENTRY $START_ARGS
ReadWritePaths=$ROOT/.run
EOF
if [[ "$COMPONENT" == web ]]; then
  install -d -o "$RUNTIME_USER" -g "$RUNTIME_GROUP" -m 0750 "$ROOT/apps/web/.next-current/cache"
  printf 'Environment=NEXT_DIST_DIR=.next-current\nReadWritePaths=%s/apps/web/.next-current\n' "$ROOT" >> "$DROPIN/runtime-identity.conf"
fi
if [[ "${DEPLOY_BOE_COORDINATED:-false}" == true && "${BOE_DATA_MODE:-}" == single_home_local ]]; then
  case "$COMPONENT" in
    api|worker|executor) printf 'InaccessiblePaths=/data/oi-judge/data\n' >> "$DROPIN/runtime-identity.conf" ;;
  esac
fi
chmod 0644 "$DROPIN/runtime-identity.conf"
systemctl daemon-reload
echo "已安装 $UNIT 的启动身份；尚未重启"
