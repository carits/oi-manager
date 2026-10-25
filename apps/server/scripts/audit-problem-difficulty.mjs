import { readFile } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'

export function selectDifficultyPilot(problems, limit = 100) {
  const buckets = new Map()
  for (const problem of [...problems].sort((a, b) => a.id - b.id)) {
    if (problem.status !== 'published' || problem.libraryScope !== 'platform') continue
    const key = [problem.platform, problem.difficulty || '待评定', /mode:\s*oi/i.test(problem.judgeConfig || '') ? 'oi' : 'acm'].join('|')
    if (!buckets.has(key)) buckets.set(key, [])
    buckets.get(key).push(problem)
  }
  const result = []
  while (result.length < limit && [...buckets.values()].some(items => items.length)) {
    for (const items of buckets.values()) if (items.length && result.length < limit) result.push(items.shift())
  }
  return result
}
async function main() {
  const origin = new URL(process.env.OI_ORIGIN || 'http://120.48.150.34').origin
  if (!process.env.OI_USERNAME || !process.env.OI_PASSWORD) throw new Error('请通过环境变量提供 OI_USERNAME / OI_PASSWORD')
  const apply = process.argv.includes('--apply')
  const beforeMigration = process.argv.includes('--before-migration')
  if (apply && beforeMigration) throw new Error('迁移前审计只允许读取，不能同时 --apply')
  const inputPath = process.argv.find(item => item.startsWith('--evaluations='))?.slice('--evaluations='.length)
  if (apply && !inputPath) throw new Error('写入必须提供已核实评定文件 --evaluations=，不自动换算旧难度')
  let cookie = ''
  async function api(route, body) {
    const response = await fetch(origin + route, { method: body ? 'POST' : 'GET', headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(30000) })
    if (route === '/api/auth/login') cookie = response.headers.getSetCookie().map(item => item.split(';')[0]).join('; ')
    const result = await response.json()
    if (!response.ok || result.success === false) throw new Error(`${route}: HTTP ${response.status} ${result.code || ''}`)
    return result.data
  }
  await api('/api/auth/login', { username: process.env.OI_USERNAME, password: process.env.OI_PASSWORD })
  const problems = []
  for (let page = 1; ; page++) {
    const result = await api(`/api/problems?library=platform&page=${page}&pageSize=100`)
    const rows = result.data || result.items || []
    if (!Array.isArray(rows)) throw new Error('题库分页响应不符合预期')
    problems.push(...rows)
    if (page * (result.pageSize || 100) >= result.total || rows.length === 0) break
  }
  const report = { mode: apply ? 'apply-via-api' : 'read-only', standard: beforeMigration ? { status: 'NOT_INSTALLED', calibration: '未执行，不推测等级' } : await api('/api/problem-difficulty/standard'), total: problems.length, distributions: {}, anomalies: [], pilot: [], applied: [] }
  // 分布包含全量可管理题目，逐题读取受保护原值；不通过默认库旁路审计。
  for (const problem of problems) {
    const current = beforeMigration ? { legacyValue: problem.difficulty ?? null, difficulty: null, status: 'PENDING' } : await api(`/api/problems/${problem.id}/difficulty`)
    const key = current.legacyValue || '无历史难度'
    report.distributions[key] = (report.distributions[key] || 0) + 1
    problem.legacyValue = current.legacyValue; problem.difficultyState = current
    if (current.difficulty !== null && !/^D([0-9]|1[0-4])$/.test(current.difficulty)) report.anomalies.push({ problemId: problem.id, reason: '返回了非法平台等级' })
  }
  for (const problem of selectDifficultyPilot(problems.map(row => ({ ...row, difficulty: row.legacyValue || row.difficulty })))) {
    report.pilot.push({ problemId: problem.id, title: problem.title, platform: problem.platform, sourceProblemId: problem.problemId, current: problem.difficultyState, note: '待两名评定者独立阅读题面、代表解法与约束；不按旧值或来源直接换算等级' })
  }
  if (inputPath) {
    const entries = JSON.parse(await readFile(inputPath, 'utf8'))
    if (!Array.isArray(entries)) throw new Error('评定文件必须是数组')
    for (const entry of entries) {
      if (!Number.isSafeInteger(entry.problemId) || !entry.evaluation || !entry.evaluation.idempotencyKey || !entry.evaluation.expectedBasisHash || !Number.isInteger(entry.evaluation.expectedRevision)) throw new Error('评定缺少题目、原编辑基准或稳定幂等编号')
      const problem = problems.find(item => item.id === entry.problemId)
      if (!problem || problem.status !== 'published') throw new Error(`题目 ${entry.problemId} 不在当前已发布平台题库范围内`)
      if (!apply) { report.applied.push({ problemId: entry.problemId, status: '仅预览，不写入' }); continue }
      const current = await api(`/api/problems/${entry.problemId}/difficulty/evaluations`, entry.evaluation)
      report.applied.push({ problemId: entry.problemId, current })
    }
  }
  console.log(JSON.stringify(report, null, 2))
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main().catch(error => { console.error(error.message); process.exitCode = 1 })
