#!/usr/bin/env bash
set -Eeuo pipefail
umask 077

[[ "$(id -u)" = 0 ]] || { echo '请以 root 安装只读数据同步账户' >&2; exit 2; }
SYNC_USER="${SYNC_USER:-oi-testdata-sync}"
CANONICAL_ROOT="${CANONICAL_ROOT:?必须指定独立 canonical testdata 根目录}"
JUDGE_IP="${JUDGE_IP:?必须指定目标 Judge IP}"
PUBLIC_KEY_FILE="${PUBLIC_KEY_FILE:?必须指定该节点独立公钥文件}"
[[ "$SYNC_USER" =~ ^oi-testdata-sync[a-z0-9-]*$ ]] || { echo '同步账户名不合法' >&2; exit 2; }
[[ "$JUDGE_IP" =~ ^[0-9a-fA-F:.]+$ ]] || { echo 'Judge IP 不合法' >&2; exit 2; }
[[ "$CANONICAL_ROOT" =~ ^/data/[a-zA-Z0-9/_-]+$ ]] || { echo '数据源必须是 /data 下的独立目录' >&2; exit 2; }
CANONICAL_ROOT="$(realpath -e -- "$CANONICAL_ROOT")"
[[ -d "$CANONICAL_ROOT" && "$CANONICAL_ROOT" != /data ]] || exit 2
RRSYNC="$(command -v rrsync)" || { echo '请先安装系统 rsync 提供的 rrsync' >&2; exit 2; }
[[ "$RRSYNC" =~ ^/[a-zA-Z0-9/_-]+$ ]] || exit 2
read -r key_type key_material key_comment < "$PUBLIC_KEY_FILE"
[[ "$key_type" = ssh-ed25519 && "$key_material" =~ ^[A-Za-z0-9+/]+={0,2}$ ]] || { echo '仅接受单节点 ed25519 公钥' >&2; exit 2; }
[[ "$(grep -c . "$PUBLIC_KEY_FILE")" = 1 ]] || { echo '公钥文件只能含一个公钥' >&2; exit 2; }
id "$SYNC_USER" >/dev/null 2>&1 || useradd --create-home --shell /bin/sh "$SYNC_USER"
[[ "$(id -u "$SYNC_USER")" != 0 ]] || { echo '同步账户不能拥有 root 身份' >&2; exit 2; }
case " $(id -nG "$SYNC_USER") " in *" sudo "*|*" wheel "*|*" admin "*) echo '同步账户不能属于特权组' >&2; exit 2;; esac
passwd -l "$SYNC_USER" >/dev/null
home="$(getent passwd "$SYNC_USER" | cut -d: -f6)"
[[ -n "$home" && "$home" != / ]] || exit 2
install -d -m 700 -o "$SYNC_USER" -g "$SYNC_USER" "$home/.ssh"
target="$home/.ssh/authorized_keys"
touch "$target"
entry="from=\"$JUDGE_IP\",restrict,command=\"$RRSYNC -ro $CANONICAL_ROOT\" $key_type $key_material"
if [[ -s "$target" ]]; then
  [[ "$(grep -cv '^$' "$target")" = 1 ]] && grep -Fxq -- "$entry" "$target" || { echo '既有同步密钥限制不一致，拒绝沿用不受限权限' >&2; exit 2; }
else
  printf '%s\n' "$entry" >> "$target"
fi
chmod 600 "$target"
chown "$SYNC_USER:$SYNC_USER" "$target"
# 不递归修改数据源权限；管理者须为同步账户提供只读目录访问。
runuser -u "$SYNC_USER" -- test -r "$CANONICAL_ROOT" || { echo '同步账户尚无数据源只读权限' >&2; exit 2; }
printf '只读 rsync 账户已配置；无交互 shell、PTY、转发或 sudo 权限。\n'
