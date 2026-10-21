#!/usr/bin/env bash
set -euo pipefail

# Synchronize one immutable STABLE/Evolving slot to every legacy_local Judge.
# Run from the deployment controller, where the three SSH keys are available.
# The source host remains the only writer; each Judge receives an atomic copy.

usage() {
  echo "usage: $0 <problem-id> <stable|evolving> [judge-hosts]" >&2
  exit 2
}

problem_id=${1:-}
slot=${2:-}
judge_hosts=${3:-${JUDGE_HOSTS:-8.149.141.112,122.51.82.44}}
[[ "$problem_id" =~ ^[0-9]+$ ]] || usage
[[ "$slot" == stable || "$slot" == evolving ]] || usage

main_host=${MAIN_HOST:-121.43.231.173}
main_user=${MAIN_SSH_USER:-root}
main_key=${MAIN_SSH_KEY:?set MAIN_SSH_KEY}
judge_user=${JUDGE_SSH_USER:-root}
judge_key=${JUDGE_SSH_KEY:?set JUDGE_SSH_KEY}
storage_root=${TESTDATA_ROOT:-/data/oi-manager/storage/testdata}
remote_root="$storage_root/$problem_id/slots/$slot"
stamp=$(date -u +%Y%m%dT%H%M%SZ)

ssh_opts=(-o BatchMode=yes -o StrictHostKeyChecking=yes -o UserKnownHostsFile="${SSH_KNOWN_HOSTS:-$HOME/.ssh/known_hosts}")

echo "checking source $main_host:$remote_root"
ssh "${ssh_opts[@]}" -i "$main_key" "$main_user@$main_host" \
  "test -d '$remote_root' && test -f '$remote_root/.slot-manifest.json'"

IFS=',' read -r -a hosts <<< "$judge_hosts"
for host in "${hosts[@]}"; do
  [[ -n "$host" ]] || continue
  stage="/data/oi-manager/storage/testdata/.sync-${problem_id}-${slot}-${stamp}"
  target="/data/oi-manager/storage/testdata/$problem_id/slots/$slot"
  echo "syncing $problem_id/$slot -> $host"
  ssh "${ssh_opts[@]}" -i "$judge_key" "$judge_user@$host" \
    "sudo mkdir -p '$stage' '$target'"
  # Pull from the source through a temporary local archive. This keeps the
  # target unavailable until the complete manifest and all files are present.
  tmp=$(mktemp -d)
  trap 'rm -rf "$tmp"' EXIT
  rsync -a --checksum --delete \
    -e "ssh ${ssh_opts[*]} -i $main_key" \
    "$main_user@$main_host:$remote_root/" "$tmp/slot/"
  rsync -a --checksum --delete \
    -e "ssh ${ssh_opts[*]} -i $judge_key" \
    "$tmp/slot/" "$judge_user@$host:$stage/"
  ssh "${ssh_opts[@]}" -i "$judge_key" "$judge_user@$host" \
    "sudo chown -R oi-manager:oi-manager '$stage' && sudo chmod -R a+rX '$stage' && sudo rm -rf '${target}.previous' && if [ -d '$target' ]; then sudo mv '$target' '${target}.previous'; fi && sudo mv '$stage' '$target' && sudo rm -rf '${target}.previous'"
  rm -rf "$tmp"
  trap - EXIT
  ssh "${ssh_opts[@]}" -i "$judge_key" "$judge_user@$host" \
    "test -f '$target/.slot-manifest.json' && sudo find '$target' -type f | wc -l"
done

echo "sync complete: problem=$problem_id slot=$slot hosts=$judge_hosts"
