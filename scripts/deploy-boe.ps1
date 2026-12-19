param(
  [string]$BoeHost = "120.48.150.34",
  [string]$BoeUser = "root",
  [string]$Branch = "develop",
  [switch]$Full,
  [switch]$Force
)

$ErrorActionPreference = "Stop"
$sshOpts = @("-o", "StrictHostKeyChecking=no", "-o", "BatchMode=yes", "-o", "ConnectTimeout=15", "-o", "ServerAliveInterval=15")

$repoRoot = (git rev-parse --show-toplevel).Trim()
Set-Location $repoRoot

$localCommit = (git rev-parse $Branch).Trim()
$remoteCommit = (ssh @sshOpts "${BoeUser}@${BoeHost}" "git -C /data/oi-manager/develop rev-parse HEAD").Trim()

if (-not $Force.IsPresent -and $localCommit -eq $remoteCommit) {
  Write-Host "BOE 已在最新提交 $localCommit，无需部署。"
  exit 0
}

$changedFiles = if ($localCommit -eq $remoteCommit) { @() } else { git diff --name-only "$remoteCommit..$localCommit" }
$needsAppDeploy = $Force.IsPresent -or $Full.IsPresent -or ($changedFiles | Where-Object {
  $_ -match '^(apps/web/|apps/server/|packages/|pnpm-lock\.yaml$|package\.json$|deploy/)'
}).Count -gt 0

if ($localCommit -ne $remoteCommit) {
  $bundlePath = Join-Path $env:TEMP "oi-manager-boe-$($localCommit.Substring(0, 8)).bundle"
  if (Test-Path $bundlePath) { Remove-Item -Force $bundlePath }

  Write-Host "打包增量提交：$($remoteCommit.Substring(0, 8))..$($localCommit.Substring(0, 8))"
  git bundle create $bundlePath "${remoteCommit}..${Branch}"
  if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

  scp @sshOpts $bundlePath "${BoeUser}@${BoeHost}:/tmp/develop-latest.bundle"
  if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
  Remove-Item -Force $bundlePath
}

if (-not $needsAppDeploy) {
  Write-Host "仅脚本/文档变更，按最小原则直接同步代码（不构建、不重启服务）..."
  $syncCmd = "cd /data/oi-manager/develop && git fetch /tmp/develop-latest.bundle ${Branch}:refs/tmp/develop-latest && git merge --ff-only refs/tmp/develop-latest && git update-ref -d refs/tmp/develop-latest && rm -f /tmp/develop-latest.bundle && git rev-parse --short HEAD"
  ssh @sshOpts "${BoeUser}@${BoeHost}" $syncCmd
  exit $LASTEXITCODE
}

$modeFlag = if ($Full.IsPresent) { "--full" } else { "--fast" }
$syncLines = if ($localCommit -ne $remoteCommit) {
@"
git fetch /tmp/develop-latest.bundle ${Branch}:refs/tmp/develop-latest
git merge --ff-only refs/tmp/develop-latest
git update-ref -d refs/tmp/develop-latest
rm -f /tmp/develop-latest.bundle
"@
} else {
  ""
}
Write-Host "开始最小增量部署到 BOE（模式：$modeFlag）..."
$remoteScript = @"
set -euo pipefail
REPO_DIR=/data/oi-manager/develop
cd "`$REPO_DIR"
$syncLines
OI_MANAGER_ROOT="`$REPO_DIR" \
OI_MANAGER_DEPLOY_BRANCH="${Branch}" \
OI_MANAGER_DB_CONTAINER=oi-postgres \
OI_MANAGER_KEEP_RELEASES=3 \
  bash "`$REPO_DIR/scripts/deploy-production.sh" --cleanup ${modeFlag}
"@ -replace "`r", ""

$remoteScript | ssh @sshOpts "${BoeUser}@${BoeHost}" "tr -d '\r' | bash -s"
exit $LASTEXITCODE
