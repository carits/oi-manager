import { createHash, randomUUID } from 'node:crypto'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import type { Server } from 'node:http'
import { chromium, firefox, expect as browserExpect } from '@playwright/test'
import { describe, expect, it } from 'vitest'
import { JUDGE_CAPABILITIES } from '@carits/oi-manager-judge-protocol'
import { prisma } from '../src/prisma'
import { registerReplicaNode, disconnectReplicaNode } from '../src/modules/judge/application/judge-data-replica.service'
import { createTestApp, createAuthenticatedRequest } from './helpers/testRequest'
import { createTestUser } from './helpers/testUser'
import { generateTokenFromUser } from './helpers/testToken'
import { isolatedTestTarget } from './helpers/test-database-safety'
import { ensureInitialTestSetSlots } from '../src/modules/problem/problem.testset-slot.service'
import { syncAssignmentSubmission } from '../src/modules/assignment/assignment.service'

describe('作业异步进度与语言隔离浏览器闭环', () => {
  it('双浏览器三视口保留源码并自动刷新学生进度和教师矩阵', async () => {
    if (process.env.MARKET_BROWSER_DIST !== '.next-candidate') throw new Error('必须使用专用候选 Web 构建')
    const root = isolatedTestTarget(process.env, path.resolve(__dirname, '..')).storage.TESTDATA_DIR
    const password = 'BrowserTest123!'
    const teacher = await createTestUser({ password, organization: { role: 'school_principal' } })
    const organizationId = teacher.organization!.organizationId
    const learner = await createTestUser({ password, organization: { role: 'student', organizationId } })
    const problem = await prisma.problem.create({ data: {
      title: '作业异步求和', platform: 'carits', problemId: 'ASBROWSER', ownerId: teacher.user.id,
      status: 'published', visibility: 'public', libraryScope: 'platform', libraryKey: 'platform',
      allowedLanguages: '["cpp20","rust"]', judgeConfig: 'mode: acm\ncases:\n  - input: 1.in\n    output: 1.out\n',
    } })
    const directory = path.join(root, String(problem.id))
    const judgeId = 'assignment-browser-' + randomUUID()
    let connectionId: string | undefined
    let server: Server | undefined
    let web: ReturnType<typeof spawn> | undefined
    try {
      await fs.promises.mkdir(directory, { recursive: true })
      for (const [filename, content] of [['1.in', '1 2\n'], ['1.out', '3\n']]) {
        await fs.promises.writeFile(path.join(directory, filename), content)
        await prisma.testdataFile.create({ data: { problemId: problem.id, filename, size: Buffer.byteLength(content),
          md5: createHash('md5').update(content).digest('hex'), sha256: createHash('sha256').update(content).digest('hex') } })
      }
      await prisma.problemStatement.create({ data: { id: randomUUID(), problemId: problem.id, type: 'statement',
        format: 'markdown', language: 'zh-CN', content: '计算两个整数的和，并在当前作业提交。', isVisible: true } })
      await ensureInitialTestSetSlots(problem.id, String(teacher.user.id))
      connectionId = await registerReplicaNode({ judgeId, judgeVersion: '3.0.6', protocolVersion: 3,
        processBootId: randomUUID(), capabilities: [...JUDGE_CAPABILITIES], languages: ['cpp20', 'python3'] }, () => {})
      const app = createTestApp()
      const request = createAuthenticatedRequest(app, generateTokenFromUser(teacher.user))
      const now = Date.now()
      const created = await request.post('/api/assignments').send({ organizationId: String(organizationId), title: '自动同步验收作业',
        openAt: new Date(now - 60_000), dueAt: new Date(now + 3_600_000), closeAt: new Date(now + 7_200_000) })
      expect(created.status, created.body.message).toBe(201)
      const id = created.body.data.id as number
      const added = await request.put('/api/assignments/' + id + '/problems').send({
        expectedRevision: 0, problems: [{ problemId: problem.id, maxScore: 100, targetScore: 100 }],
      })
      expect(added.status, added.body.message).toBe(200)
      const assignmentProblemId = added.body.data.Problems[0].id as number
      expect((await request.put('/api/assignments/' + id + '/roster').send({ expectedRevision: 1, userIds: [learner.user.id] })).status).toBe(200)
      expect((await request.post('/api/assignments/' + id + '/publish').send({ expectedRevision: 2 })).status).toBe(200)
      server = await new Promise<Server>((resolve, reject) => {
        const instance = app.listen(3102, '127.0.0.1', () => resolve(instance)); instance.once('error', reject)
      })
      web = spawn(process.execPath, [require.resolve('next/dist/bin/next', { paths: [path.resolve(__dirname, '../../web')] }),
        'start', '-H', '127.0.0.1', '-p', '3100'], { cwd: path.resolve(__dirname, '../../web'), stdio: 'ignore',
        env: { ...process.env, NODE_ENV: 'production', APP_ENV: 'test', BACKEND_URL: 'http://127.0.0.1:3102', NEXT_DIST_DIR: process.env.MARKET_BROWSER_DIST } })
      const deadline = Date.now() + 20000
      for (;;) {
        if (web.exitCode !== null) throw new Error('候选 Web 启动失败')
        try { if ((await fetch('http://127.0.0.1:3100/login', { signal: AbortSignal.timeout(1000) })).ok) break } catch { /* 有界就绪探针 */ }
        if (Date.now() > deadline) throw new Error('候选 Web 就绪超时')
        await new Promise(resolve => setTimeout(resolve, 200))
      }
      let sequence = 0
      for (const [name, engine] of [['chromium', chromium], ['firefox', firefox]] as const) {
        const browser = await engine.launch({ headless: true })
        try {
          const studentContext = await browser.newContext({ baseURL: 'http://127.0.0.1:3100' })
          const teacherContext = await browser.newContext({ baseURL: 'http://127.0.0.1:3100' })
          for (const [context, account] of [[studentContext, learner], [teacherContext, teacher]] as const) {
            const workspaceMode = account === teacher ? 'work' : 'personal'
            const login = await context.request.post('/api/auth/login', { data: { username: account.user.username, password, workspaceMode } })
            expect(login.status(), account.user.username + ' (' + workspaceMode + '): ' + await login.text()).toBe(200)
          }
          const page = await studentContext.newPage(), manager = await teacherContext.newPage()
          const errors: string[] = []
          page.on('pageerror', error => errors.push(error.name)); manager.on('pageerror', error => errors.push(error.name))
          const font = process.env.MARKET_BROWSER_FONT ? fs.readFileSync(process.env.MARKET_BROWSER_FONT) : null
          if (!font) throw new Error('缺少中文验收字体')
          for (const context of [studentContext, teacherContext]) await context.route('**/__assignment_test_font', route => route.fulfill({ contentType: 'font/ttf', body: font }))
          const url = '/org/' + organizationId + '/homeworks/' + id
          for (const width of [1440, 1920, 390]) {
            sequence += 1
            // 每轮刷新节点心跳；实际提交使用真实 API，评测终态只作为投影夹具，不冒充真实沙箱。
            await prisma.judgeNode.update({ where: { judgeId }, data: { lastSeenAt: new Date() } })
            await page.setViewportSize({ width, height: width === 390 ? 844 : width === 1920 ? 1080 : 900 }); await manager.setViewportSize({ width, height: width === 390 ? 844 : width === 1920 ? 1080 : 900 })
            await manager.goto(url)
            await browserExpect(manager.getByRole('heading', { name: '完成情况', exact: true })).toBeVisible()
            await browserExpect(manager.getByText('作业控制', { exact: true })).toHaveCount(0)
            await browserExpect(manager.getByText('进入批改', { exact: true })).toHaveCount(0)
            if (sequence === 1) {
              await browserExpect(manager.getByText('暂无学生提交', { exact: true })).toBeVisible()
              await browserExpect(manager.getByRole('table', { name: '学生完成情况', exact: true })).toHaveCount(0)
              await manager.getByRole('button', { name: '查看未提交学生', exact: true }).click()
              const roster = manager.getByRole('table', { name: '学生完成情况', exact: true })
              await browserExpect(roster).toBeVisible()
              await browserExpect(roster.getByRole('cell', { name: '未开始', exact: true })).toHaveCount(0)
              await browserExpect(roster.getByRole('checkbox')).toHaveCount(0)
              await manager.getByRole('tab', { name: /^已提交/ }).click()
            }
            await manager.getByRole('tab', { name: '题目', exact: true }).click()
            await manager.getByRole('button', { name: '查看题目', exact: true }).click()
            await browserExpect(manager.getByRole('dialog').getByText('计算两个整数的和，并在当前作业提交。', { exact: true })).toBeVisible()
            await manager.keyboard.press('Escape')
            await manager.getByRole('tab', { name: '完成情况', exact: true }).click()
            await page.goto(url + '?problem=' + assignmentProblemId)
            const dialog = page.getByRole('dialog')
            await browserExpect(dialog.getByText('计算两个整数的和，并在当前作业提交。', { exact: true })).toBeVisible()
            await browserExpect(dialog.getByLabel('语言', { exact: true })).toHaveValue('cpp20')
            expect(await dialog.getByLabel('语言', { exact: true }).locator('option').evaluateAll(options => options.map(option => (option as HTMLOptionElement).value))).toEqual(['cpp20'])
            const editor = dialog.locator('.cm-content')
            const code = 'int main(){return ' + sequence + ';}'
            await editor.fill(code)
            // 刷新后仍回到原题，当前账户/作业/题目/语言的源码草稿不能丢失。
            await page.waitForTimeout(650)
            await page.reload()
            await browserExpect(dialog.locator('.cm-content')).toHaveText(code)
            const submitted = page.waitForResponse(response => response.url().endsWith('/api/assignments/' + id + '/submit') && response.request().method() === 'POST')
            await dialog.getByRole('button', { name: '提交评测', exact: true }).click()
            const response = await submitted
            expect(response.status()).toBe(201)
            const submissionId = (await response.json()).data.id as number
            const stored = await prisma.submission.findUniqueOrThrow({ where: { id: submissionId } })
            expect(stored).toMatchObject({ userId: learner.user.id, submitScope: 'assignment', assignmentId: id, assignmentProblemId })
            await browserExpect(page.getByText('评测中，结果将自动更新到作业', { exact: true })).toBeVisible({ timeout: 10000 })
            const score = (sequence - 1) * 10
            await prisma.judgeRun.update({ where: { id: stored.currentJudgeRunId! },
              data: { status: 'FINALIZED', result: 'wrong_answer', score, finalizedAt: new Date() } })
            await browserExpect(page.getByText('评测已结束，正在记入作业进度', { exact: true })).toBeVisible({ timeout: 10000 })
            await syncAssignmentSubmission(stored)
            await browserExpect(page.getByText('评测已结束，正在记入作业进度', { exact: true })).toHaveCount(0, { timeout: 10000 })
            // 窄屏点击底部提交后编辑区可能离开可见区域，先滚回再核对虚拟渲染的代码。
            await dialog.locator('.cm-content').scrollIntoViewIfNeeded()
            await browserExpect(dialog.locator('.cm-content')).toHaveText(code)
            const scoreButton = manager.getByRole('button', { name: new RegExp(' A ' + score + ' 分$') })
            await browserExpect(scoreButton).toBeVisible({ timeout: 25000 })
            await scoreButton.click()
            await browserExpect(manager.getByRole('button', { name: '保存反馈', exact: true })).toHaveCount(0)
            await manager.getByRole('button', { name: '查看提交 #' + submissionId, exact: true }).click()
            await browserExpect(manager.getByRole('dialog')).toHaveCount(1)
            await browserExpect(manager.getByRole('dialog').getByText(code, { exact: false }).first()).toBeVisible()
            await manager.keyboard.press('Escape')
            await manager.getByRole('button', { name: '批量操作', exact: true }).click()
            await browserExpect(manager.getByRole('table').getByRole('checkbox')).toHaveCount(2)
            await manager.getByRole('checkbox', { name: '选择本页学生', exact: true }).check()
            await browserExpect(manager.getByRole('button', { name: '布置原题订正', exact: true })).toBeEnabled()
            const selectionWidth = await manager.getByRole('table').locator('thead th').first().evaluate(element => element.getBoundingClientRect().width)
            expect(selectionWidth).toBeLessThanOrEqual(48)
            await manager.getByRole('button', { name: '退出批量操作', exact: true }).click()
            await browserExpect(manager.getByRole('table').getByRole('checkbox')).toHaveCount(0)
            // 打开弹窗期间及关闭后均不得产生页面横向溢出。
            const batchBounds = await manager.getByRole('button', { name: '批量操作', exact: true }).boundingBox()
            expect(batchBounds).not.toBeNull()
            expect(batchBounds!.x + batchBounds!.width).toBeLessThanOrEqual(width)
            const scrollBounds = await manager.getByRole('region', { name: '学生完成情况表格', exact: true }).boundingBox()
            expect(scrollBounds).not.toBeNull()
            expect(scrollBounds!.x + scrollBounds!.width).toBeLessThanOrEqual(width)
            for (const active of [page, manager]) {
              await active.addStyleTag({ content: '@font-face { font-family: "作业验收字体"; src: url("/__assignment_test_font"); } :root { --font-ui: "作业验收字体", sans-serif; } body, button { font-family: var(--font-ui); }' })
              await active.evaluate(() => document.fonts.ready)
              expect(await active.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth)).toBe(false)
            }
            await page.keyboard.press('Escape')
            await browserExpect(page.getByRole('dialog', { name: '放弃未保存的修改？', exact: true })).toBeVisible()
            await page.getByRole('button', { name: '放弃修改', exact: true }).click()
            await browserExpect(dialog).toHaveCount(0)
            await browserExpect(page.getByText(score + ' 分', { exact: true })).toBeVisible()
            if (process.env.MARKET_BROWSER_SCREENSHOTS) {
              fs.mkdirSync(process.env.MARKET_BROWSER_SCREENSHOTS, { recursive: true })
              for (const [role, active] of [['student', page], ['teacher', manager]] as const) {
                await active.screenshot({ path: path.join(process.env.MARKET_BROWSER_SCREENSHOTS, name + '-assignment-' + role + '-' + width + '.png'), fullPage: false })
              }
            }
            await manager.goto('/org/' + organizationId + '/learners/' + learner.organization!.membershipId)
            await browserExpect(manager.getByRole('heading', { name: '教学与活动', exact: true })).toBeVisible()
            const action = manager.getByRole('link', { name: '自动同步验收作业', exact: true })
            await browserExpect(action).toHaveAttribute('href', url)
            expect(await manager.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth)).toBe(false)
            if (process.env.MARKET_BROWSER_SCREENSHOTS) {
              await manager.screenshot({ path: path.join(process.env.MARKET_BROWSER_SCREENSHOTS, name + '-learner-actions-' + width + '.png'), fullPage: false })
            }
            await action.focus(); await manager.keyboard.press('Enter')
            await browserExpect(manager.getByRole('heading', { name: '完成情况', exact: true })).toBeVisible()
          }
          expect(errors).toEqual([])
          await studentContext.close(); await teacherContext.close()
        } finally { await browser.close() }
      }
    } finally {
      if (web && web.exitCode === null) {
        const exited = new Promise<void>(resolve => web!.once('exit', () => resolve())); web.kill('SIGTERM'); await exited
      }
      if (server) await new Promise<void>((resolve, reject) => server!.close(error => error ? reject(error) : resolve()))
      if (connectionId) await disconnectReplicaNode(judgeId, connectionId)
      if (path.dirname(directory) !== root || !/^[1-9]\d*$/.test(path.basename(directory))) throw new Error('作业浏览器夹具清理路径越界')
      const [realRoot, realDirectory] = await Promise.all([fs.promises.realpath(root), fs.promises.realpath(directory)])
      if (realDirectory !== directory || !realDirectory.startsWith(realRoot + path.sep)) throw new Error('作业浏览器夹具存在符号链接或越界引用')
      await fs.promises.rm(directory, { recursive: true, force: true })
    }
  })
})
