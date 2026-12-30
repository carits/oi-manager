import './reject-direct-test-database'
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import path from 'node:path'
import { randomBytes } from 'node:crypto'
import { Client } from 'pg'
import { config } from 'dotenv'
import jwt from 'jsonwebtoken'
import { chromium } from 'playwright'

async function main() {
  if (!process.env.OI_SOURCE_ENV) throw new Error('必须显式指定 OI_SOURCE_ENV')
  config({ path: process.env.OI_SOURCE_ENV })
  const url = new URL(process.env.DATABASE_URL || '')
  const schema = 'e2e_difficulty_browser_' + Date.now() + '_' + process.pid
  assert.match(schema, /^e2e_difficulty_browser_\d+_\d+$/)
  url.searchParams.set('schema', schema)
  Object.assign(process.env, { DATABASE_URL: url.toString(), NODE_ENV: 'test', APP_ENV: 'test', DISABLE_BACKGROUND_JOBS: 'true', JWT_SECRET: randomBytes(32).toString('hex'), COOKIE_SECURE: 'false', PUBLIC_ORIGIN: 'http://127.0.0.1:3310' })
  mkdirSync('.run', { recursive: true })
  const baseline = spawnSync('git', ['show', 'e266ddd9:apps/server/prisma/schema.prisma'], { cwd: '../..', encoding: 'utf8' })
  assert.equal(baseline.status, 0)
  const baselinePath = path.resolve('.run/difficulty-browser-baseline.prisma')
  writeFileSync(baselinePath, baseline.stdout)
  const push = spawnSync('pnpm', ['exec', 'prisma', 'db', 'push', '--skip-generate', '--schema', baselinePath], { encoding: 'utf8', env: process.env })
  assert.equal(push.status, 0, push.stderr)
  const pgUrl = new URL(url); pgUrl.searchParams.delete('schema')
  const client = new Client({ connectionString: pgUrl.toString() })
  await client.connect()
  await client.query('SET search_path TO "' + schema + '"')
  assert.equal((await client.query('SELECT current_schema() AS scope')).rows[0].scope, schema)
  const { prisma } = await import('../src/prisma')
  let apiServer: ReturnType<import('express').Express['listen']> | undefined
  let web: ReturnType<typeof spawn> | undefined
  let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined
  try {
    assert.equal((await prisma.$queryRaw<Array<{ scope: string }>>`SELECT current_schema() AS scope`)[0].scope, schema)
    await client.query('BEGIN')
    await client.query(readFileSync('prisma/migrations/20261025180000_problem_difficulty_v1/migration.sql', 'utf8'))
    await client.query('COMMIT')
    const manager = await prisma.user.create({ data: { username: 'difficulty-browser-admin', passwordHash: 'isolated-not-login', role: 'platform_admin' } })
    const student = await prisma.user.create({ data: { username: 'difficulty-browser-student', passwordHash: 'isolated-not-login', role: 'user' } })
    const problem = await prisma.problem.create({ data: { ownerId: manager.id, platform: 'carits', problemId: '1000', title: '隔离验收：两数之和', description: '# 两数之和\n输入两个整数，输出其和。', solutionMarkdown: '读入两个整数并相加。', difficulty: '简单', difficultyLegacy: '简单', status: 'published' } })
    const privateProblem = await prisma.problem.create({ data: { ownerId: manager.id, platform: 'carits', problemId: '1001', title: '不可泄露的草稿', status: 'draft' } })
    const token = (user: typeof manager) => jwt.sign({ userId: user.id, username: user.username, accountRole: user.role, sessionVersion: user.sessionVersion }, process.env.JWT_SECRET!, { expiresIn: '15m' })
    const adminToken = token(manager), studentToken = token(student)
    const { createApplication } = await import('../src/app')
    apiServer = createApplication({ disableRateLimit: true, allowAnyCorsOrigin: true }).listen(3312, '127.0.0.1')
    await new Promise<void>(resolve => apiServer!.once('listening', resolve))
    web = spawn('pnpm', ['exec', 'next', 'start', '-H', '127.0.0.1', '-p', '3310'], { cwd: '../web', env: { ...process.env, NEXT_DIST_DIR: '.next-difficulty', BACKEND_URL: 'http://127.0.0.1:3312' }, stdio: 'ignore' })
    for (let i = 0; i < 90; i++) { try { if ((await fetch('http://127.0.0.1:3310/login')).ok) break } catch {} await new Promise(resolve => setTimeout(resolve, 500)); if (i === 89) throw new Error('候选Web未启动') }
    const endpoint = 'http://127.0.0.1:3312/api/problems/' + problem.id + '/difficulty'
    async function api(url: string, cookie: string, body?: unknown) {
      const response = await fetch(url, { method: body ? 'POST' : 'GET', headers: { cookie: cookie ? 'oi_session=' + cookie : '', 'content-type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) })
      return { status: response.status, data: await response.json() }
    }
    assert.equal((await api(endpoint, '')).status, 401)
    assert.equal((await api(endpoint + '/evaluations', studentToken)).status, 403)
    assert.equal((await api(endpoint.replace(String(problem.id) + '/difficulty', String(privateProblem.id) + '/difficulty'), studentToken)).status, 404)
    browser = await chromium.launch({ headless: true, executablePath: process.env.DIFFICULTY_BROWSER_EXECUTABLE, args: ['--no-sandbox'] })
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
    await context.addCookies([{ name: 'oi_session', value: adminToken, url: 'http://127.0.0.1:3310', httpOnly: true, sameSite: 'Lax' }])
    const page = await context.newPage()
    const pageErrors: string[] = []
    page.on('pageerror', error => pageErrors.push(error.message))
    await page.goto('http://127.0.0.1:3310/platform-admin/problems/' + problem.id + '/manage?section=tags')
    const panel = page.getByRole('region', { name: '平台统一难度', exact: true })
    await panel.getByRole('button', { name: '评定难度', exact: true }).waitFor({ timeout: 45000 })
    if (process.env.DIFFICULTY_BROWSER_FONT) {
      const font = readFileSync(process.env.DIFFICULTY_BROWSER_FONT)
      await page.route('**/__difficulty_qa_font', route => route.fulfill({ contentType: 'font/ttf', body: font }))
      await page.addStyleTag({ content: "@font-face{font-family:DifficultyQA;src:url('/__difficulty_qa_font')}body,button,select,input,textarea{font-family:DifficultyQA,sans-serif!important}" })
      await page.evaluate(() => document.fonts.load('14px DifficultyQA'))
    }
    await panel.getByRole('button', { name: '评定难度', exact: true }).click()
    await panel.locator('select').nth(0).selectOption('CONFIRM')
    await panel.locator('select').nth(1).selectOption('D1')
    const areas = panel.locator('textarea')
    const evidence = ['隔离浏览器流程验证，不是真实题校准', '整数运算', '按题意相加', '读入和输出', '读入a与b，输出a+b', '时间O(1)，空间O(1)']
    for (let i = 0; i < evidence.length; i++) await areas.nth(i).fill(evidence[i])
    await panel.getByText('已核查更简单的替代解法', { exact: true }).click()
    await panel.getByRole('button', { name: '提交难度评价', exact: true }).click()
    await page.waitForFunction(() => document.querySelector('[aria-label="平台统一难度"]')?.textContent?.includes('D1 · 入门') && !document.querySelector('[aria-label="平台统一难度"] textarea'))
    const current = await api(endpoint, adminToken)
    assert.equal(current.data.data.difficulty, 'D1')
    assert.equal(await prisma.problemDifficultyEvaluation.count({ where: { problemId: problem.id } }), 1)
    const filtered = await api('http://127.0.0.1:3312/api/problems?library=platform&difficultyMin=D1&difficultyMax=D1', adminToken)
    assert.equal(filtered.status, 200)
    assert.equal(filtered.data.data.total, 1)
    assert.equal(filtered.data.data.data[0].id, problem.id)
    // 另一个页面修改后，刷新不能偷换本页正在填写的编辑基准。
    await panel.getByRole('button', { name: '评定难度', exact: true }).click()
    await panel.locator('textarea').first().fill('保留的本地输入')
    const concurrent = await api(endpoint + '/evaluations', adminToken, { action: 'REVIEW_REQUIRED', level: null, expectedRevision: current.data.data.revision, expectedBasisHash: current.data.data.basisHash, reason: '隔离并发验收', evidence: { knowledge: '运算', modeling: '相加', implementation: '读写', representativeSolution: '相加', complexity: 'O(1)', simplerAlternativeChecked: true }, method: 'MANUAL', idempotencyKey: 'difficulty-browser-concurrent' })
    assert.equal(concurrent.status, 200)
    await panel.getByRole('button', { name: '刷新难度', exact: true }).click()
    await page.waitForTimeout(500)
    assert.equal(await panel.locator('textarea').first().inputValue(), '保留的本地输入')
    assert.equal(await panel.getByRole('button', { name: '提交难度评价', exact: true }).isDisabled(), true)
    await panel.getByRole('button', { name: '结束本次填写', exact: true }).click()
    const screenshots = path.resolve('../../test-results/difficulty-browser')
    mkdirSync(screenshots, { recursive: true })
    for (const [width, height] of [[1440, 900], [1920, 1080], [390, 844]]) {
      await page.setViewportSize({ width, height })
      await panel.scrollIntoViewIfNeeded()
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, '页面横向溢出：' + width)
      await page.screenshot({ path: screenshots + '/difficulty-' + width + '.png', fullPage: true })
    }
    await prisma.problemContributorGrant.create({ data: { problemId: problem.id, userId: student.id, grantedBy: manager.id, preset: 'data_contributor' } })
    const contributorState = await api(endpoint, studentToken)
    assert.equal(contributorState.data.data.canSuggest, true)
    assert.equal(contributorState.data.data.canEvaluate, false)
    const studentContext = await browser.newContext({ viewport: { width: 1440, height: 900 } })
    await studentContext.addCookies([{ name: 'oi_session', value: studentToken, url: 'http://127.0.0.1:3310', httpOnly: true, sameSite: 'Lax' }])
    const studentPage = await studentContext.newPage()
    await studentPage.goto('http://127.0.0.1:3310/personal/problems/' + problem.id + '?tab=tags')
    const contributorPanel = studentPage.getByRole('region', { name: '平台统一难度', exact: true })
    await contributorPanel.getByRole('button', { name: '建议难度', exact: true }).waitFor({ timeout: 45000 })
    await contributorPanel.getByRole('button', { name: '建议难度', exact: true }).click()
    assert.deepEqual(await contributorPanel.locator('select').first().locator('option').evaluateAll(items => items.map(item => (item as HTMLOptionElement).value)), ['SUGGEST'])
    await contributorPanel.getByRole('button', { name: '结束本次填写', exact: true }).click()
    await studentContext.close()
    assert.deepEqual(pageErrors, [])
    assert.equal((await api('http://127.0.0.1:3312/api/problem-difficulty/standard', adminToken)).data.data.status, 'DRAFT')
    assert.equal(await prisma.judgeRun.count(), 0)
    console.log(JSON.stringify({ passed: true, schema, screenshots, checks: ['真实HTTP权限', '真实Web读取和保存', '单档过滤分页前生效', '贡献者真实建议入口', '并发编辑输入保护', '不可伪造发布', '三视口无溢出', '无浏览器未处理异常', '无评测任务'] }))
  } catch (error) {
    const page = browser?.contexts()[0]?.pages()[0]
    if (page) {
      mkdirSync('../../test-results/difficulty-browser', { recursive: true })
      await page.screenshot({ path: '../../test-results/difficulty-browser/failure.png', fullPage: true }).catch(() => {})
      console.error('候选失败页面', page.url(), (await page.locator('body').innerText().catch(() => '')).slice(-2500))
    }
    throw error
  } finally {
    await browser?.close()
    web?.kill('SIGTERM')
    if (apiServer) await new Promise<void>(resolve => apiServer!.close(() => resolve()))
    await prisma.$disconnect()
    assert.match(schema, /^e2e_difficulty_browser_\d+_\d+$/)
    await client.query('DROP SCHEMA "' + schema + '" CASCADE')
    await client.end()
  }
}
main().then(() => process.exit(0)).catch(error => { console.error(error); process.exit(1) })
