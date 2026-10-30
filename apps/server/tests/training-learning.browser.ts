import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import type { Server } from 'node:http'
import { chromium, firefox, expect as browserExpect } from '@playwright/test'
import { describe, expect, it } from 'vitest'
import { prisma } from '../src/prisma'
import { createTestApp, createAuthenticatedRequest } from './helpers/testRequest'
import { createTestSchoolWithPrincipal, createTestUser } from './helpers/testUser'
import { generateTestToken } from './helpers/testToken'
import { isolatedTestTarget } from './helpers/test-database-safety'
import { ensureInitialTestSetSlots } from '../src/modules/problem/problem.testset-slot.service'
import { syncTrainingEngineSubmission } from '../src/modules/training-engine/training-engine.service'
import { createContestProblemTx } from '../src/modules/contest/contest-command.service'

describe('训练待办隔离浏览器闭环', () => {
  it('双浏览器桌面、平板、手机进入原题并核对提交与结果归属', async () => {
    if (!['.next-quality-learning', '.next-quality-market'].includes(process.env.LEARNING_BROWSER_DIST || '')) throw new Error('必须使用专用候选 Web 构建')
    const testdataRoot = isolatedTestTarget(process.env, path.resolve(__dirname, '..')).storage.TESTDATA_DIR
    const school = await createTestSchoolWithPrincipal('训练待办验收组织')
    const password = randomBytes(20).toString('hex')
    const learner = await createTestUser({ password, organization: { role: 'student', organizationId: school.school.id } })
    const problem = await prisma.problem.create({ data: { title: '训练原题快照', platform: 'carits', problemId: 'TRAINLEARN1', ownerId: school.principal.userId,
      status: 'published', visibility: 'public', libraryScope: 'platform', libraryKey: 'platform',
      judgeConfig: 'mode: acm\ncases:\n  - input: 1.in\n    output: 1.out\n' } })
    const directory = path.join(testdataRoot, String(problem.id))
    let server: Server | undefined
    let web: ReturnType<typeof spawn> | undefined
    try {
      await fs.promises.mkdir(directory, { recursive: true })
      for (const [filename, content] of [['1.in', '1 2\n'], ['1.out', '3\n']]) {
        await fs.promises.writeFile(path.join(directory, filename), content)
        await prisma.testdataFile.create({ data: { problemId: problem.id, filename, size: Buffer.byteLength(content), md5: createHash('md5').update(content).digest('hex'), sha256: createHash('sha256').update(content).digest('hex') } })
      }
      await prisma.problemStatement.create({ data: { id: randomUUID(), problemId: problem.id, type: 'statement', format: 'markdown', language: 'zh', content: '请在原训练中完成求和。', isVisible: true } })
      await ensureInitialTestSetSlots(problem.id, String(school.principal.userId))
      const app = createTestApp()
      const teacher = createAuthenticatedRequest(app, generateTestToken({ userId: school.principal.userId, username: school.principal.username, accountRole: 'user', workspaceMode: 'work' }), { organizationId: String(school.school.id) })
      const created = await teacher.post('/api/training-sessions').send({ title: '个人待办训练闭环', organizationId: String(school.school.id), startImmediately: true, idempotencyKey: randomUUID(),
        stage: { name: '当前训练阶段', durationSeconds: 3600, groups: [{ name: '本人训练组', format: 'ACM', members: [{ userId: String(learner.user.id), requestedAction: 'DIRECT' }], problems: [{ problemId: String(problem.id), alias: '求和热身' }] }] } })
      expect(created.status, created.body.message).toBe(201)
      const sessionId = created.body.data.id as string
      const stageId = created.body.data.currentRoundId as string
      const stage = created.body.data.currentRound
      const groupId = stage.Groups[0].id as string
      const sessionProblemId = stage.Assignments[0].sessionProblemId as string
      server = await new Promise<Server>((resolve, reject) => {
        const instance = app.listen(3102, '127.0.0.1', () => resolve(instance))
        instance.once('error', reject)
      })
      web = spawn(process.execPath, [require.resolve('next/dist/bin/next', { paths: [path.resolve(__dirname, '../../web')] }), 'start', '-H', '127.0.0.1', '-p', '3100'], {
        cwd: path.resolve(__dirname, '../../web'), stdio: 'ignore',
        env: { ...process.env, NODE_ENV: 'production', APP_ENV: 'test', BACKEND_URL: 'http://127.0.0.1:3102', NEXT_DIST_DIR: process.env.LEARNING_BROWSER_DIST },
      })
      const deadline = Date.now() + 20000
      for (;;) {
        if (web.exitCode !== null) throw new Error('候选 Web 启动失败')
        try { if ((await fetch('http://127.0.0.1:3100/login', { signal: AbortSignal.timeout(1000) })).ok) break } catch { /* 有界等待候选服务 */ }
        if (Date.now() >= deadline) throw new Error('候选 Web 就绪超时')
        await new Promise(resolve => setTimeout(resolve, 200))
      }
      for (const [name, engine] of [['chromium', chromium], ['firefox', firefox]] as const) {
        const browser = await engine.launch({ headless: true })
        try {
          const context = await browser.newContext({ baseURL: 'http://127.0.0.1:3100' })
          const learnerLogin = await context.request.post('/api/auth/login', { data: { username: learner.user.username, password, workspaceMode: 'work' } })
          expect(learnerLogin.status(), await learnerLogin.text()).toBe(200)
          const page = await context.newPage()
          const errors: string[] = []
          page.on('pageerror', error => errors.push(error.name))
          const font = process.env.LEARNING_BROWSER_FONT ? fs.readFileSync(process.env.LEARNING_BROWSER_FONT) : null
          if (font) await context.route('**/__learning_test_font', route => route.fulfill({ contentType: 'font/ttf', body: font }))
          for (const width of [1440, 800, 390]) {
            await page.setViewportSize({ width, height: 900 })
            await page.goto('/personal')
            const link = page.getByRole('region', { name: '接下来要做', exact: true }).getByRole('link', { name: /进入训练/ })
            const href = `/org/${school.school.id}/training-sessions/${sessionId}?problem=${sessionProblemId}&stage=${stageId}&group=${groupId}&tab=problems`
            await browserExpect(link).toHaveAttribute('href', href)
            await link.focus()
            await page.keyboard.press('Enter')
            await browserExpect(page).toHaveURL(url => url.pathname === `/org/${school.school.id}/training-sessions/${sessionId}` && url.searchParams.get('problem') === sessionProblemId && url.searchParams.get('stage') === stageId && url.searchParams.get('group') === groupId && url.searchParams.get('tab') === 'problems')
            await browserExpect(page.getByText('请在原训练中完成求和。', { exact: true })).toBeVisible()
            expect(await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth)).toBe(false)
            await page.getByRole('button', { name: '提交代码', exact: true }).click()
            const dialog = page.getByRole('dialog')
            const editor = dialog.locator('.cm-content')
            await browserExpect(editor).toBeVisible()
            // 不保存到服务器，旧草稿只恢复代码、语言及作用域，不恢复文件 IO。
            await dialog.locator('select').first().selectOption('python3')
            await editor.fill('print(3) # 未保存的本地修改')
            await browserExpect(dialog.locator('select')).toHaveCount(1)
            await page.evaluate(() => {
              const key = Object.keys(localStorage).find(item => item.startsWith('training-local-draft:v1:'))!
              const old = JSON.parse(localStorage.getItem(key)!)
              localStorage.setItem(key, JSON.stringify({ ...old, io: { inputFilename: 'sum.in', outputFilename: 'sum.out' } }))
            })
            await page.keyboard.press('Escape')
            const draftPath = `**/api/training-sessions/${sessionId}/drafts/${sessionProblemId}`
            let releaseDraft = () => {}
            const resumeDraft = new Promise<void>(resolve => { releaseDraft = resolve })
            await page.route(draftPath, async route => {
              const older = await route.fetch()
              await resumeDraft
              await route.fulfill({ response: older })
            })
            await page.reload()
            await browserExpect(page).toHaveURL(url => url.searchParams.get('problem') === sessionProblemId && url.searchParams.get('stage') === stageId && url.searchParams.get('group') === groupId && url.searchParams.get('tab') === 'problems')
            await page.getByRole('button', { name: '提交代码', exact: true }).click()
            await browserExpect(editor).toHaveText('print(3) # 未保存的本地修改')
            const loadedDraft = page.waitForResponse(response => response.url().endsWith(`/api/training-sessions/${sessionId}/drafts/${sessionProblemId}`) && response.request().method() === 'GET')
            releaseDraft()
            await loadedDraft
            await page.unroute(draftPath)
            await browserExpect(dialog.locator('select').first()).toHaveValue('python3')
            await browserExpect(dialog.getByLabel('输入文件名', { exact: true })).toHaveCount(0)
            await browserExpect(dialog.getByLabel('输出文件名', { exact: true })).toHaveCount(0)
            await browserExpect(editor).toHaveText('print(3) # 未保存的本地修改')
            await dialog.locator('select').first().selectOption('cpp17')
            await editor.fill('int main(){}')
            const submitPath = `**/api/training-sessions/${sessionId}/submit`
            await page.route(submitPath, route => route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ ok: false, error: { code: 'SERVICE_UNAVAILABLE', message: '提交暂时不可用' } }) }))
            const failed = page.waitForResponse(response => response.url().endsWith(`/api/training-sessions/${sessionId}/submit`) && response.status() === 503)
            await dialog.getByRole('button', { name: '提交评测', exact: true }).click()
            await failed
            await browserExpect(dialog).toHaveCount(1)
            await browserExpect(editor).toHaveText('int main(){}')
            await browserExpect(dialog.getByRole('button', { name: '提交评测', exact: true })).toBeEnabled()
            await browserExpect(dialog.getByRole('region', { name: '源代码', exact: true })).toHaveCount(0)
            await page.unroute(submitPath)
            const submitted = page.waitForResponse(response => response.url().endsWith(`/api/training-sessions/${sessionId}/submit`) && response.request().method() === 'POST')
            await dialog.getByRole('button', { name: '提交评测', exact: true }).click()
            const response = await submitted
            expect(response.status()).toBe(201)
            const id = (await response.json()).data.id as number
            await browserExpect(dialog).toHaveCount(1)
            await browserExpect(dialog.getByRole('region', { name: '源代码', exact: true })).toContainText('int main(){}')
            await browserExpect(dialog.getByRole('button', { name: '提交评测', exact: true })).toHaveCount(0)
            await browserExpect(dialog).toContainText('#' + id)
            expect(await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth)).toBe(false)
            if (font) {
              await page.addStyleTag({ content: '@font-face { font-family: "学习验收字体"; src: url("/__learning_test_font"); } :root { --font-ui: "学习验收字体", sans-serif; } body, button { font-family: var(--font-ui); }' })
              await page.evaluate(() => document.fonts.ready)
              await browserExpect(dialog.getByRole('region', { name: '源代码', exact: true })).toContainText('int main(){}')
            }
            if (process.env.LEARNING_BROWSER_SCREENSHOTS) {
              fs.mkdirSync(process.env.LEARNING_BROWSER_SCREENSHOTS, { recursive: true })
              await page.screenshot({ path: path.join(process.env.LEARNING_BROWSER_SCREENSHOTS, name + '-training-auto-detail-' + width + '.png') })
            }
            const stored = await prisma.submission.findUniqueOrThrow({ where: { id } })
            expect(stored).toMatchObject({ userId: learner.user.id, submitScope: 'training_engine', organizationId: school.school.id, trainingSessionId: Number(sessionId), trainingSessionProblemId: Number(sessionProblemId), trainingRoundId: Number(stageId), assignmentId: null })
            // 只模拟评测终态来检查界面投影，不声称执行过真实沙箱。
            await prisma.judgeRun.update({ where: { id: stored.currentJudgeRunId! }, data: { status: 'FINALIZED', result: 'accepted', score: 100, finalizedAt: new Date() } })
            await syncTrainingEngineSubmission({ ...stored, result: 'accepted', score: 100 })
            await page.keyboard.press('Escape')
            await browserExpect(dialog).toHaveCount(0)
            await page.getByRole('button', { name: '提交代码', exact: true }).click()
            await browserExpect(editor).toHaveText('int main(){}')
            await browserExpect(dialog.locator('select').first()).toHaveValue('cpp17')
            await browserExpect(dialog.locator('select')).toHaveCount(1)
            await page.keyboard.press('Escape')
            await browserExpect(dialog).toHaveCount(0)
            await page.getByRole('button', { name: '查看提交记录', exact: true }).click()
            const record = page.locator('button[aria-label="查看评测详情 #' + id + '"]').first()
            await browserExpect(record).toBeVisible()
            await browserExpect(record.locator('xpath=ancestor::tr')).toContainText('Accepted')
            const counted = await prisma.submission.findFirstOrThrow({ where: { userId: learner.user.id, trainingSessionId: Number(sessionId), trainingSessionProblemId: Number(sessionProblemId), CurrentJudgeRun: { status: 'FINALIZED', result: 'accepted' } }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] })
            // ACM 沿用首次通过；后续重复通过不能冒充新的计分提交。
            // 训练列表只展示评测结果；“计入当前成绩”属于内部计分事实，不重复放在列表中。
            await browserExpect(page.locator('button[aria-label="查看评测详情 #' + counted.id + '"]').first().locator('xpath=ancestor::tr')).not.toContainText('计入当前成绩')
            if (counted.id !== id) await browserExpect(record.locator('xpath=ancestor::tr')).not.toContainText('计入当前成绩')
            expect(await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth)).toBe(false)
            await record.click()
            await browserExpect(page.getByRole('dialog')).toHaveCount(1)
            await browserExpect(page.getByRole('dialog').getByRole('region', { name: '源代码', exact: true })).toContainText('int main(){}')
            await page.keyboard.press('Escape')
            await page.getByRole('tab', { name: '排名', exact: true }).click()
            await browserExpect(page).toHaveURL(url => url.searchParams.get('tab') === 'ranking')
            const rankingUrl = page.url()
            await page.getByRole('table').getByRole('button', { name: /已通过/ }).click()
            const submissionsDialog = page.getByRole('dialog')
            await browserExpect(submissionsDialog).toHaveCount(1)
            await browserExpect(submissionsDialog).toContainText('求和热身')
            await browserExpect(submissionsDialog.locator('button[aria-label="查看评测详情 #' + id + '"]').first()).toBeVisible()
            expect(page.url()).toBe(rankingUrl)
            await submissionsDialog.locator('button[aria-label="查看评测详情 #' + id + '"]').first().click()
            await browserExpect(page.getByRole('dialog')).toHaveCount(1)
            await browserExpect(page.getByRole('dialog').getByRole('region', { name: '源代码', exact: true })).toContainText('int main(){}')
            expect(await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth)).toBe(false)
            if (process.env.LEARNING_BROWSER_SCREENSHOTS) {
              fs.mkdirSync(process.env.LEARNING_BROWSER_SCREENSHOTS, { recursive: true })
              await page.screenshot({ path: path.join(process.env.LEARNING_BROWSER_SCREENSHOTS, name + '-training-code-detail-' + width + '.png') })
            }
            await page.keyboard.press('Escape')
            await page.getByRole('tab', { name: '题目', exact: true }).click()
            await page.getByRole('button', { name: '查看 #' + id, exact: true }).click()
            await browserExpect(page.getByRole('dialog')).toHaveCount(1)
            await browserExpect(page.getByRole('dialog').getByRole('region', { name: '源代码', exact: true })).toContainText('int main(){}')
            await page.keyboard.press('Escape')
            await page.getByRole('button', { name: '查看提交记录', exact: true }).click()
            if (font) {
              await page.addStyleTag({ content: '@font-face { font-family: "学习验收字体"; src: url("/__learning_test_font"); } :root { --font-ui: "学习验收字体", sans-serif; } body, button { font-family: var(--font-ui); }' })
              await page.evaluate(() => document.fonts.ready)
              expect(await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth)).toBe(false)
            }
            if (process.env.LEARNING_BROWSER_SCREENSHOTS) {
              fs.mkdirSync(process.env.LEARNING_BROWSER_SCREENSHOTS, { recursive: true })
              await page.screenshot({ path: path.join(process.env.LEARNING_BROWSER_SCREENSHOTS, name + '-training-result-' + width + '.png'), fullPage: false })
            }
          }
          expect(errors).toEqual([])
          await context.request.post('/api/auth/logout')
          await context.close()
          const teacherContext = await browser.newContext({ baseURL: 'http://127.0.0.1:3100' })
          if (font) await teacherContext.route('**/__learning_test_font', route => route.fulfill({ contentType: 'font/ttf', body: font }))
          expect((await teacherContext.request.post('/api/auth/login', { data: { username: school.principal.username, password: 'test123456' } })).status()).toBe(200)
          const teacherPage = await teacherContext.newPage()
          await teacherPage.goto(`/org/${school.school.id}/training-sessions/${sessionId}`)
          await teacherPage.getByRole('tab', { name: '排名', exact: true }).click()
          await browserExpect(teacherPage).toHaveURL(url => url.searchParams.get('tab') === 'ranking')
          const teacherRankingUrl = teacherPage.url()
          await teacherPage.getByRole('table').getByRole('button', { name: /已通过/ }).click()
          const teacherSubmissions = teacherPage.getByRole('dialog')
          await browserExpect(teacherSubmissions).toHaveCount(1)
          expect(teacherPage.url()).toBe(teacherRankingUrl)
          await teacherSubmissions.locator('button[aria-label^="查看评测详情 #"]').first().click()
          await browserExpect(teacherPage.getByRole('dialog')).toHaveCount(1)
          await browserExpect(teacherPage.getByRole('dialog').getByRole('region', { name: '源代码', exact: true })).toContainText('int main(){}')
          if (process.env.LEARNING_BROWSER_SCREENSHOTS) {
            await teacherPage.screenshot({ path: path.join(process.env.LEARNING_BROWSER_SCREENSHOTS, name + '-training-teacher-code.png') })
          }
          await teacherPage.keyboard.press('Escape')
          await browserExpect(teacherPage.getByRole('dialog')).toHaveCount(0)
          await teacherPage.getByRole('button', { name: '设置', exact: true }).click()
          const stageDialog = teacherPage.getByRole('dialog')
          await browserExpect(stageDialog).toContainText('赛制')
          expect(await stageDialog.locator('select').evaluateAll(selects => selects.some(select => Array.from(select.options).some(option => option.value === 'OI')))).toBe(false)
          await stageDialog.getByRole('button', { name: '添加分组', exact: true }).click()
          expect(await stageDialog.locator('select').evaluateAll(selects => selects.some(select => Array.from(select.options).some(option => option.value === 'OI')))).toBe(false)
          if (process.env.LEARNING_BROWSER_SCREENSHOTS) {
            await teacherPage.screenshot({ path: path.join(process.env.LEARNING_BROWSER_SCREENSHOTS, name + '-training-locked-format.png') })
          }
          await teacherPage.keyboard.press('Escape')
          const start = new Date(Date.now() + 3600000)
          const ioContest = await prisma.contest.create({ data: { title: 'OI 文件 IO 验收', organizationId: school.school.id,
            createdBy: String(school.principal.userId), type: 'judged', scope: 'campus', status: 'upcoming', format: 'oi',
            contestDate: start, startAt: start, endAt: new Date(start.getTime() + 3600000),
          } })
          const ioProblem = await prisma.$transaction(tx => createContestProblemTx(tx, ioContest.id, { problemId: problem.id, alias: 'OI 求和' }))
          const ioUrl = `/org/${school.school.id}/contests/${ioContest.id}?tab=problems&problem=${ioProblem.problem!.id}`
          await teacherPage.goto(ioUrl)
          await teacherPage.getByRole('button', { name: '输入输出设置', exact: true }).click()
          const ioDialog = teacherPage.getByRole('dialog')
          await ioDialog.locator('select').nth(0).selectOption('file')
          await ioDialog.getByLabel('输入文件名', { exact: true }).fill('sum.in')
          await ioDialog.locator('select').nth(1).selectOption('file')
          await ioDialog.getByLabel('输出文件名', { exact: true }).fill('sum.out')
          await ioDialog.getByRole('button', { name: '保存', exact: true }).click()
          await browserExpect(ioDialog).toHaveCount(0)
          await browserExpect(teacherPage.getByText('sum.in', { exact: true })).toBeVisible()
          await browserExpect(teacherPage.getByText('sum.out', { exact: true })).toBeVisible()
          await prisma.contest.update({ where: { id: ioContest.id }, data: { startAt: new Date(Date.now() - 60000), status: 'ongoing' } })
          for (const width of [1440, 390]) {
            await teacherPage.setViewportSize({ width, height: width === 390 ? 844 : 900 })
            await teacherPage.reload()
            await browserExpect(teacherPage.getByText('sum.in', { exact: true })).toBeVisible()
            await browserExpect(teacherPage.getByRole('button', { name: '输入输出设置', exact: true })).toHaveCount(0)
            await teacherPage.getByRole('button', { name: /提交代码/ }).click()
            const oiSubmit = teacherPage.getByRole('dialog')
            await browserExpect(oiSubmit.getByRole('definition')).toHaveText(['sum.in', 'sum.out'])
            await browserExpect(oiSubmit.locator('select')).toHaveCount(1)
            await browserExpect(oiSubmit.getByLabel('输入文件名', { exact: true })).toHaveCount(0)
            expect(await teacherPage.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth)).toBe(false)
            if (font) {
              await teacherPage.addStyleTag({ content: '@font-face { font-family: "学习验收字体"; src: url("/__learning_test_font"); } body, button { font-family: "学习验收字体", sans-serif; }' })
              await teacherPage.evaluate(() => document.fonts.ready)
            }
            if (process.env.LEARNING_BROWSER_SCREENSHOTS) await teacherPage.screenshot({ path: path.join(process.env.LEARNING_BROWSER_SCREENSHOTS, name + '-oi-io-readonly-' + width + '.png') })
            await teacherPage.keyboard.press('Escape')
          }
          await teacherPage.goto(`/org/${school.school.id}/problems/${problem.id}`)
          await teacherPage.getByRole('button', { name: '提交代码', exact: true }).click()
          await browserExpect(teacherPage.getByRole('dialog').getByRole('region', { name: '程序输入输出方式' })).toHaveCount(0)
          await teacherContext.close()
        } finally { await browser.close() }
      }
    } finally {
      if (web && web.exitCode === null) {
        const exited = new Promise<void>(resolve => web!.once('exit', () => resolve()))
        web.kill('SIGTERM')
        await exited
      }
      if (server) await new Promise<void>((resolve, reject) => server!.close(error => error ? reject(error) : resolve()))
      // 不能沿符号链接删除文件，也不能删除隔离存储根目录。
      if (path.dirname(directory) !== testdataRoot || !/^[1-9]\d*$/.test(path.basename(directory))) throw new Error('训练浏览器夹具清理路径越界')
      const [realRoot, realDirectory] = await Promise.all([fs.promises.realpath(testdataRoot), fs.promises.realpath(directory)])
      if (realDirectory !== directory || !realDirectory.startsWith(realRoot + path.sep)) throw new Error('训练浏览器夹具存在符号链接或越界引用')
      await fs.promises.rm(directory, { recursive: true, force: true })
    }
  })
})
