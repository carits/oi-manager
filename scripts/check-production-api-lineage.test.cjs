const assert = require('node:assert/strict')
const { execFileSync, spawnSync } = require('node:child_process')
const { mkdtempSync, rmSync } = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const test = require('node:test')

test('发布只接受包含当前正式 API 提交的候选', (t) => {
  const cwd = mkdtempSync(path.join(os.tmpdir(), 'oi-api-lineage-'))
  t.after(() => rmSync(cwd, { recursive: true, force: true }))
  const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
  git('init', '--quiet')
  const commit = (message) => {
    git('-c', 'user.name=Release Test', '-c', 'user.email=release-test@example.invalid',
      '-c', 'commit.gpgsign=false', 'commit', '--quiet', '--allow-empty', '-m', message)
    return git('rev-parse', 'HEAD')
  }
  const oldMain = commit('旧主线')
  const activeCommit = commit('线上评测修复')
  const candidate = commit('后续发布')
  const active = {
    status: 'ready',
    runtime: { identityStatus: 'loaded', commit: activeCommit },
    release: { commit: activeCommit },
  }
  const run = (target, readiness = active) => spawnSync(process.execPath, [
    path.join(__dirname, 'check-production-api-lineage.cjs'), target,
  ], { cwd, input: JSON.stringify(readiness), encoding: 'utf8' })

  assert.equal(run(candidate).status, 0)
  assert.equal(run(activeCommit).status, 0)
  const rollback = run(oldMain)
  assert.equal(rollback.status, 1)
  assert.match(rollback.stderr, /未包含正式 API/)

  git('checkout', '--quiet', '--detach', oldMain)
  const otherBranch = commit('不含线上修复的分支')
  assert.match(run(otherBranch).stderr, /未包含正式 API/)
  assert.match(run(candidate, { ...active, release: { commit: oldMain } }).stderr, /无法确认正式 API/)
  const unknownCommit = 'a'.repeat(40)
  assert.match(run(candidate, {
    ...active, runtime: { ...active.runtime, commit: unknownCommit }, release: { commit: unknownCommit },
  }).stderr, /本地仓库无法验证/)
})
