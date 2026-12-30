param(
  [ValidateSet('120.48.150.34')][string]$BoeHost = '120.48.150.34',
  [ValidatePattern('^[A-Za-z0-9_-]+$')][string]$BoeUser = 'root',
  [ValidateSet('develop')][string]$Branch = 'develop',
  [ValidatePattern('^[A-Za-z0-9_./-]+$')][string]$Ref = 'develop',
  [ValidatePattern('^/opt/(oi-manager|oi-manager-judge)/releases/judge-[a-f0-9]{12}-[0-9]{14}$')][string]$JudgeRelease,
  [ValidatePattern('^/data/oi-manager/[A-Za-z0-9_./-]+$')][string]$JudgeSource,
  [ValidatePattern('^[a-f0-9]{40}$')][string]$JudgeCommit,
  [ValidatePattern('^[a-f0-9]{64}$')][string]$PrepareJudgeData,
  [switch]$Full,
  [switch]$Force,
  [switch]$Plan,
  [switch]$SyncOnly
)

$ErrorActionPreference = 'Stop'
$sshOpts = @('-o', 'StrictHostKeyChecking=yes', '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=15', '-o', 'ServerAliveInterval=15')
$target = "${BoeUser}@${BoeHost}"
$remoteRepo = '/data/oi-manager/develop'
$shaPattern = '^[a-f0-9]{40}$'
if ($PrepareJudgeData -and ($Plan -or $SyncOnly -or $Force -or $Full -or $JudgeSource -or $JudgeRelease)) {
  throw '数据准备须单独执行，不能同时切换制品。'
}
if ($Plan -and $SyncOnly) { throw '请选择演练或同步源码。' }
if ($Force -and ($Plan -or $SyncOnly)) { throw 'Force 仅适用于发布。' }
if (($JudgeSource -and -not $JudgeCommit) -or ($JudgeCommit -and -not $JudgeSource) -or ($JudgeRelease -and $JudgeSource)) {
  throw '请选择已构建 Judge 制品，或同时指定 Judge 源码目录与提交。'
}

$remoteCommit = ssh @sshOpts $target "git -C $remoteRepo rev-parse --verify HEAD"
if ($LASTEXITCODE -ne 0 -or $remoteCommit -notmatch $shaPattern) { throw '无法读取 BOE 部署源码身份。' }
$localCommit = $remoteCommit
$syncCommand = ''
$bundlePath = $null
$incoming = $null
try {
  if (-not $Plan -and -not $PrepareJudgeData) {
    $sourceRef = git rev-parse --symbolic-full-name --verify "refs/heads/$Ref"
    if ($LASTEXITCODE -ne 0 -or $sourceRef -ne "refs/heads/$Ref") { throw '发布来源必须是本地分支。' }
    $localCommit = git rev-parse --verify "$sourceRef^{commit}"
    if ($LASTEXITCODE -ne 0 -or $localCommit -notmatch $shaPattern) { throw '无法读取发布提交。' }
    if ($localCommit -ne $remoteCommit) {
      git merge-base --is-ancestor $remoteCommit $localCommit
      if ($LASTEXITCODE -ne 0) { throw '目标源码遗漏 BOE 当前部署树提交，无法安全快进。' }
      $bundlePath = Join-Path ([IO.Path]::GetTempPath()) ("oi-boe-" + [guid]::NewGuid().ToString('N') + '.bundle')
      git bundle create $bundlePath $sourceRef "^$remoteCommit"
      if ($LASTEXITCODE -ne 0) { throw '无法打包 BOE 源码增量。' }
      $incoming = ssh @sshOpts $target 'mktemp -d /tmp/oi-manager-boe.XXXXXXXX'
      if ($LASTEXITCODE -ne 0 -or $incoming -notmatch '^/tmp/oi-manager-boe\.[A-Za-z0-9]{8}$') { throw '无法建立 BOE 私有传输目录。' }
      scp @sshOpts $bundlePath "${target}:${incoming}/source.bundle"
      if ($LASTEXITCODE -ne 0) { throw 'BOE 源码上传失败。' }
      $syncCommand = @"
flock -n /run/lock/oi-manager-production-deploy.lock bash -c '
  set -euo pipefail
  test "`$(git branch --show-current)" = "$Branch"
  test -z "`$(git status --porcelain --untracked-files=normal)"
  test "`$(git rev-parse HEAD)" = "$remoteCommit"
  git fetch "$incoming/source.bundle" "$sourceRef"
  test "`$(git rev-parse FETCH_HEAD)" = "$localCommit"
  git merge --ff-only "$localCommit"
'
"@
    }
  }
  $options = '--boe-coordinated --expect-commit ' + $localCommit
  $options += if ($Full) { ' --full' } else { ' --fast' }
  if ($Plan) { $options += ' --dry-run' }
  if ($PrepareJudgeData) { $options += " --boe-prepare-data '$PrepareJudgeData'" }
  if ($JudgeRelease) { $options += " --boe-judge-release '$JudgeRelease'" }
  if ($JudgeSource) { $options += " --boe-judge-source '$JudgeSource' --boe-judge-commit '$JudgeCommit'" }
  $publish = "OI_MANAGER_ROOT=$remoteRepo OI_MANAGER_DEPLOY_BRANCH=$Branch OI_MANAGER_DB_CONTAINER=oi-postgres bash scripts/deploy-production.sh $options"
  if ($SyncOnly) { $publish = 'git rev-parse HEAD' }
  $remoteScript = @"
set -euo pipefail
cd '$remoteRepo'
$syncCommand
$publish
"@ -replace "`r", ''
  $remoteScript | ssh @sshOpts $target "tr -d '\r' | bash -s"
  if ($LASTEXITCODE -ne 0) { throw 'BOE 操作未成功，请查看上面的阶段错误。' }
} finally {
  if ($bundlePath -and (Test-Path -LiteralPath $bundlePath)) { Remove-Item -LiteralPath $bundlePath -Force }
  if ($incoming -match '^/tmp/oi-manager-boe\.[A-Za-z0-9]{8}$') {
    ssh @sshOpts $target "rm -f -- '$incoming/source.bundle' && rmdir -- '$incoming'" | Out-Null
  }
}
