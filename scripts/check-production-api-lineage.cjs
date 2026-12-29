const { readFileSync } = require('node:fs')
const { spawnSync } = require('node:child_process')

function check(active, candidate) {
  const sha = /^[0-9a-f]{40}$/
  const current = active?.runtime?.commit
  if (active?.status !== 'ready' || active.runtime?.identityStatus !== 'loaded' ||
      !sha.test(current ?? '') || active.release?.commit !== current) {
    throw new Error('无法确认正式 API 的运行提交')
  }
  if (!sha.test(candidate ?? '')) throw new Error('无法确认候选提交')

  const ancestry = spawnSync('git', ['--no-replace-objects', 'merge-base', '--is-ancestor', current, candidate])
  if (ancestry.status === 1) throw new Error(`候选 ${candidate} 未包含正式 API ${current}`)
  if (ancestry.status !== 0) throw new Error(`本地仓库无法验证正式 API ${current} 与候选 ${candidate} 的历史，请先同步提交`)
  console.log(`正式 API 版本保护通过：${current} -> ${candidate}`)
}

try {
  check(JSON.parse(readFileSync(0, 'utf8')), process.argv[2])
} catch (error) {
  console.error(error instanceof SyntaxError ? '正式 API readiness 返回无效' : error.message)
  process.exitCode = 1
}
