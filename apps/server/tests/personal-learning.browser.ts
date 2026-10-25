import { randomBytes, randomUUID, createHash } from 'node:crypto'
import { spawn } from 'node:child_process'
import { mkdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import type { Server } from 'node:http'
import { chromium, firefox, expect as browserExpect } from '@playwright/test'
import { describe, expect, it } from 'vitest'
import { prisma } from '../src/prisma'
import { createTestApp } from './helpers/testRequest'
import { createTestSchoolWithPrincipal, createTestTeam, createTestUser } from './helpers/testUser'

/** 专用配置先完成独立库与文件身份核对；这里只启动回环候选服务，不初始化 Judge 或后台调度。 */
describe('个人学习入口隔离浏览器验收', () => {
  it('双浏览器、五种视口的真实登录、任务深链与局部错误恢复', async () => {
    if (process.env.LEARNING_BROWSER_DIST !== '.next-quality-learning') throw new Error('必须使用专用候选 Web 构建')
    const school = await createTestSchoolWithPrincipal('学习闭环验收组织')
    const password = randomBytes(20).toString('hex')
    const learner = await createTestUser({ password, organization: { role: 'student', organizationId: school.school.id } })
    const dueAt = new Date(Date.now() + 3600000)
    const assignment = await prisma.assignment.create({ data: {
      title: '学习入口验收作业', organizationId: school.school.id, createdByMembershipId: school.principal.membershipId,
      status: 'OPEN', openAt: new Date(Date.now() - 60000), dueAt, closeAt: dueAt,
      Recipients: { create: { userId: learner.user.id, membershipId: learner.organization!.membershipId, dueAtEffective: dueAt, closeAtEffective: dueAt } },
    } })
    const problem = await prisma.problem.create({ data: { title: '原任务题面', platform: 'carits', problemId: 'LEARNING1', ownerId: school.principal.userId, status: 'published' } })
    const ap = await prisma.assignmentProblem.create({ data: {
      assignmentId: assignment.id, problemId: problem.id, orderIndex: 0,
      judgeConfigSnapshot: '{}', judgeConfigHash: createHash('sha256').update('{}').digest('hex'),
      settings: { titleSnapshot: '原任务题面', statementsSnapshot: [{ id: 'statement-fixture', format: 'markdown', language: 'zh-CN', content: '请在当前作业中完成本题。', fileUrl: null }] },
    } })
    const recipient = await prisma.assignmentRecipient.findUniqueOrThrow({ where: { assignmentId_userId: { assignmentId: assignment.id, userId: learner.user.id } } })
    await prisma.assignmentCorrection.create({ data: { assignmentId: assignment.id, assignmentProblemId: ap.id, recipientId: recipient.id, assignedBy: String(school.principal.userId), dueAt } })
    const app = createTestApp()
    const server = await new Promise<Server>((resolve, reject) => {
      const instance = app.listen(3102, '127.0.0.1', () => resolve(instance))
      instance.once('error', reject)
    })
    const web = spawn(process.execPath, [require.resolve('next/dist/bin/next', { paths: [path.resolve(__dirname, '../../web')] }), 'start', '-H', '127.0.0.1', '-p', '3100'], {
      cwd: path.resolve(__dirname, '../../web'), stdio: 'ignore',
      env: { ...process.env, NODE_ENV: 'production', APP_ENV: 'test', BACKEND_URL: 'http://127.0.0.1:3102', NEXT_DIST_DIR: process.env.LEARNING_BROWSER_DIST },
    })
    try {
      const deadline = Date.now() + 20000
      for (;;) {
        if (web.exitCode !== null) throw new Error('候选 Web 启动失败')
        try { if ((await fetch('http://127.0.0.1:3100/login', { signal: AbortSignal.timeout(1000) })).ok) break } catch { /* 有界等待候选服务就绪 */ }
        if (Date.now() >= deadline) throw new Error('候选 Web 就绪超时')
        await new Promise(resolve => setTimeout(resolve, 200))
      }
      for (const [name, engine] of [['chromium', chromium], ['firefox', firefox]] as const) {
        const browser = await engine.launch({ headless: true })
        try {
          const context = await browser.newContext({ baseURL: 'http://127.0.0.1:3100' })
          const login = await context.request.post('/api/auth/login', { data: { username: learner.user.username, password } })
          expect(login.status()).toBe(200)
          const page = await context.newPage()
          const errors: string[] = []
          page.on('pageerror', error => errors.push(error.name))
          const font = process.env.LEARNING_BROWSER_FONT ? readFileSync(process.env.LEARNING_BROWSER_FONT) : null
          if (font) await context.route('**/__learning_test_font', route => route.fulfill({ contentType: 'font/ttf', body: font }))
          for (const width of [1440, 1280, 1100, 800, 390]) {
            await page.setViewportSize({ width, height: 900 })
            await page.goto('/personal')
            const region = page.getByRole('region', { name: '接下来要做', exact: true })
            await browserExpect(region.getByRole('link', { name: /继续订正/ })).toBeVisible()
            await browserExpect(region.getByRole('link', { name: /查看作业/ })).toBeVisible()
            const href = '/org/' + school.school.id + '/homeworks/' + assignment.id + '?problem=' + ap.id
            await browserExpect(region.getByRole('link', { name: /继续订正/ })).toHaveAttribute('href', href)
            if (font) {
              await page.addStyleTag({ content: '@font-face { font-family: "学习验收字体"; src: url("/__learning_test_font"); } body, button { font-family: "学习验收字体", sans-serif; }' })
              await page.evaluate(() => document.fonts.ready)
            }
            expect(await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth)).toBe(false)
            if (process.env.LEARNING_BROWSER_SCREENSHOTS && [1440, 800, 390].includes(width)) {
              mkdirSync(process.env.LEARNING_BROWSER_SCREENSHOTS, { recursive: true })
              await page.screenshot({ path: path.join(process.env.LEARNING_BROWSER_SCREENSHOTS, name + '-learning-' + width + '.png'), fullPage: true })
            }
            const link = region.getByRole('link', { name: /继续订正/ })
            await link.focus()
            await page.keyboard.press('Enter')
            await browserExpect(page).toHaveURL(url => url.pathname === '/org/' + school.school.id + '/homeworks/' + assignment.id)
            try { await browserExpect(page.getByRole('dialog')).toBeVisible() } catch (error) {
              console.error(JSON.stringify({ phase: '作业深链', browser: name, width, url: page.url(),
                headings: await page.getByRole('heading').allTextContents(), alerts: await page.getByRole('alert').allTextContents(), errors }))
              if (process.env.LEARNING_BROWSER_SCREENSHOTS) await page.screenshot({ path: path.join(process.env.LEARNING_BROWSER_SCREENSHOTS, name + '-assignment-failure-' + width + '.png'), fullPage: true })
              throw error
            }
            await browserExpect(page.getByRole('heading', { name: 'LEARNING1 · 原任务题面', exact: true })).toBeVisible()
            await browserExpect(page.getByText('请在当前作业中完成本题。', { exact: true })).toBeVisible()
            expect(await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth)).toBe(false)
          }
          await prisma.assignmentRecipient.update({ where: { id: recipient.id }, data: { status: 'COMPLETED', completedAt: new Date() } })
          for (const width of [1440, 800, 390]) {
            await page.setViewportSize({ width, height: 900 })
            await page.goto('/org/' + school.school.id + '/homeworks/' + assignment.id)
            const correctionButton = page.getByRole('button', { name: '查看并提交订正', exact: true })
            await browserExpect(correctionButton).toBeVisible()
            await browserExpect(page.getByRole('button', { name: '查看并提交', exact: true })).toHaveCount(0)
            await correctionButton.click()
            const dialog = page.getByRole('dialog')
            await browserExpect(dialog.getByText('提交订正', { exact: true })).toBeVisible()
            await browserExpect(dialog.getByRole('button', { name: '提交评测', exact: true })).toBeDisabled()
            await browserExpect(dialog.locator('.cm-content')).toBeVisible()
            expect(await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth)).toBe(false)
            expect(await dialog.evaluate(element => element.scrollWidth > element.clientWidth)).toBe(false)
            if (font) await page.addStyleTag({ content: '@font-face { font-family: "学习验收字体"; src: url("/__learning_test_font"); } body, button { font-family: "学习验收字体", sans-serif; }' })
            if (process.env.LEARNING_BROWSER_SCREENSHOTS) await page.screenshot({ path: path.join(process.env.LEARNING_BROWSER_SCREENSHOTS, name + '-completed-correction-' + width + '.png'), fullPage: false })
          }
          await prisma.assignmentRecipient.update({ where: { id: recipient.id }, data: { status: 'ASSIGNED', completedAt: null } })
          await context.route('**/api/me/learning-tasks', route => route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ success: false, message: '服务暂时不可用，请稍后重试。' }) }))
          await page.goto('/personal')
          const region = page.getByRole('region', { name: '接下来要做', exact: true })
          await browserExpect(region.getByRole('alert')).toBeVisible()
          await browserExpect(page.getByRole('heading', { name: '比赛安排', exact: true })).toBeVisible()
          await browserExpect(region.getByText('暂无待处理的学习任务')).toHaveCount(0)
          await context.unroute('**/api/me/learning-tasks')
          await region.getByRole('button', { name: /重试/ }).click()
          await browserExpect(region.getByRole('link', { name: /继续订正/ })).toBeVisible()
          expect(errors).toEqual([])
          await context.request.post('/api/auth/logout')
          await context.close()
        } finally { await browser.close() }
      }
      const teacher = await createTestUser({ password, organization: { role: 'teacher', organizationId: school.school.id } })
      const secondLearner = await createTestUser({ password, organization: { role: 'student', organizationId: school.school.id } })
      await prisma.organizationStudentProfile.update({ where: { membershipId: learner.organization!.membershipId }, data: { name: '原题订正学员', headTeacherMembershipId: teacher.organization!.membershipId } })
      const team = await createTestTeam({ organizationId: school.school.id, ownerId: teacher.user.id, name: '章节验收团队' })
      const excludedProblem = await prisma.problem.create({ data: { title: '未选章节题', platform: 'carits', problemId: 'LEARNING2', ownerId: teacher.user.id, status: 'published' } })
      const list = await prisma.problemList.create({ data: {
        title: '章节范围验收题单', ownerId: String(teacher.user.id), organizationId: school.school.id, scope: 'campus',
        ProblemListSection: { create: [
          { title: '本次作业章节', sortOrder: 0, ProblemListEntry: { create: { id: randomUUID(), problemId: problem.id } } },
          { title: '不参与章节', sortOrder: 1, ProblemListEntry: { create: { id: randomUUID(), problemId: excludedProblem.id } } },
        ] },
      }, include: { ProblemListSection: { orderBy: { sortOrder: 'asc' }, include: { ProblemListEntry: true } } } })
      for (const [name, engine] of [['chromium', chromium], ['firefox', firefox]] as const) {
        const browser = await engine.launch({ headless: true })
        try {
          const context = await browser.newContext({ baseURL: 'http://127.0.0.1:3100' })
          expect((await context.request.post('/api/auth/login', { data: { username: teacher.user.username, password } })).status()).toBe(200)
          const page = await context.newPage()
          const errors: string[] = []
          page.on('pageerror', error => errors.push(error.name))
          const font = process.env.LEARNING_BROWSER_FONT ? readFileSync(process.env.LEARNING_BROWSER_FONT) : null
          if (font) await context.route('**/__learning_test_font', route => route.fulfill({ contentType: 'font/ttf', body: font }))
          for (const width of [1440, 800, 390]) {
            let failTeams = width === 1440
            const assignmentCount = await prisma.assignment.count()
            await page.route('**/api/teams?*', route => failTeams
              ? route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ success: false, message: '团队服务暂时不可用' }) })
              : route.continue())
            await page.setViewportSize({ width, height: 900 })
            await page.goto('/org/' + school.school.id + '/problem-lists/' + list.id)
            const createButton = page.getByRole('button', { name: '创建作业草稿', exact: true })
            try { await createButton.click() } catch (error) {
              console.error(JSON.stringify({ phase: '章节创建入口', browser: name, width,
                geometry: await createButton.evaluate(element => {
                  const result = []
                  for (let node: Element | null = element; node && result.length < 7; node = node.parentElement) {
                    const rect = node.getBoundingClientRect(), style = getComputedStyle(node)
                    result.push({ tag: node.tagName, className: node.className,
                      x: rect.x, y: rect.y, width: rect.width, height: rect.height,
                      display: style.display, flex: style.flex, wrap: style.flexWrap,
                      overflow: style.overflow, position: style.position, transform: style.transform })
                  }
                  return result
                }) }))
              if (process.env.LEARNING_BROWSER_SCREENSHOTS) await page.screenshot({ path: path.join(process.env.LEARNING_BROWSER_SCREENSHOTS, name + '-chapter-failure-' + width + '.png'), fullPage: true })
              throw error
            }
            const dialog = page.getByRole('dialog')
            await browserExpect(dialog.getByRole('heading', { name: '章节与完成要求', exact: true })).toBeVisible()
            if (failTeams) {
              await browserExpect(dialog.getByRole('heading', { name: '团队暂时无法加载', exact: true })).toBeVisible()
              await browserExpect(dialog.getByLabel('目标团队', { exact: false })).toBeDisabled()
              failTeams = false
              await dialog.getByRole('button', { name: '重试', exact: true }).click()
            }
            await browserExpect(dialog.getByRole('option', { name: '章节验收团队', exact: true })).toHaveCount(1)
            await dialog.getByRole('checkbox', { name: /不参与章节/ }).uncheck()
            await dialog.getByLabel('LEARNING1 的完成要求', { exact: true }).selectOption('OPTIONAL')
            await browserExpect(dialog.getByLabel('LEARNING2 的完成要求', { exact: true })).toHaveCount(0)
            await dialog.getByLabel('目标团队', { exact: false }).selectOption(String(team.id))
            await dialog.getByLabel('开始时间', { exact: false }).fill(new Date(Date.now() + 60000).toISOString().slice(0, 16))
            await dialog.getByLabel('结束时间', { exact: false }).fill(new Date(Date.now() + 3600000).toISOString().slice(0, 16))
            const pending = page.waitForResponse(response => response.url().endsWith('/assignment-preflight') && response.request().method() === 'POST')
            await dialog.getByRole('button', { name: '创建并配置', exact: true }).click()
            const response = await pending
            expect(response.status()).toBe(200)
            expect(response.request().postDataJSON()).toEqual({ sectionIds: [list.ProblemListSection[0].id], entryCategories: [{ entryId: list.ProblemListSection[0].ProblemListEntry[0].id, category: 'OPTIONAL' }] })
            expect((await response.json()).data).toMatchObject({ valid: false, total: 1, blocked: 1 })
            await browserExpect(dialog.getByRole('alert')).toBeVisible()
            const issueHeight = await dialog.getByRole('alert').evaluate(element => element.getBoundingClientRect().height)
            expect(issueHeight).toBeLessThan(200)
            expect(await prisma.assignment.count()).toBe(assignmentCount)
            expect(await prisma.problemTestSetSlot.count()).toBe(0)
            if (font) await page.addStyleTag({ content: '@font-face { font-family: "学习验收字体"; src: url("/__learning_test_font"); } body, button { font-family: "学习验收字体", sans-serif; }' })
            expect(await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth)).toBe(false)
            expect(await dialog.evaluate(element => element.scrollWidth > element.clientWidth)).toBe(false)
            if (process.env.LEARNING_BROWSER_SCREENSHOTS) await page.screenshot({ path: path.join(process.env.LEARNING_BROWSER_SCREENSHOTS, name + '-chapter-' + width + '.png'), fullPage: true })
            await dialog.getByRole('button', { name: '取消', exact: true }).click()
            await browserExpect(page.getByRole('heading', { name: '放弃未保存的修改？', exact: true })).toBeVisible()
            await page.getByRole('button', { name: '放弃修改', exact: true }).click()

            const remediation = await prisma.assignment.create({ data: { title: '矩阵补救验收', organizationId: school.school.id, createdByMembershipId: teacher.organization!.membershipId, status: 'OPEN', openAt: new Date(Date.now() - 60000), dueAt, closeAt: dueAt,
              Recipients: { create: [learner, secondLearner].map(student => ({ userId: student.user.id, membershipId: student.organization!.membershipId, dueAtEffective: dueAt, closeAtEffective: dueAt })) },
            }, include: { Recipients: { orderBy: { id: 'asc' } } } })
            const matrixProblem = await prisma.assignmentProblem.create({ data: { assignmentId: remediation.id, problemId: problem.id, orderIndex: 0, targetScore: 80, judgeConfigSnapshot: '{}', judgeConfigHash: 'isolated-fixture' } })
            for (const [index, row] of remediation.Recipients.entries()) await prisma.assignmentProblemProgress.create({ data: { assignmentId: remediation.id, assignmentProblemId: matrixProblem.id, recipientId: row.id, attemptCount: 1, bestScore: index ? 100 : 20, finalScore: index ? 100 : 20, learningStatus: index ? 'COMPLETED' : 'IN_PROGRESS', bestVerdict: index ? 'Accepted' : 'Wrong Answer' } })
            const matrixPath = '/org/' + school.school.id + '/homeworks/' + remediation.id
            await page.goto(matrixPath)
            await page.getByRole('combobox', { name: '筛选进度状态', exact: true }).selectOption('BELOW_TARGET')
            const learnerChoice = page.getByRole('checkbox', { name: '选择 ' + learner.user.username, exact: true })
            await browserExpect(learnerChoice).toBeEnabled()
            await browserExpect(page.getByRole('checkbox', { name: '选择 ' + secondLearner.user.username, exact: true })).toHaveCount(0)
            await learnerChoice.check()
            await page.getByRole('combobox', { name: '筛选进度状态', exact: true }).selectOption('')
            await browserExpect(page.getByRole('button', { name: '布置原题订正', exact: true })).toBeDisabled()
            await page.getByRole('combobox', { name: '筛选进度状态', exact: true }).selectOption('BELOW_TARGET')
            await browserExpect(learnerChoice).toBeEnabled()
            await learnerChoice.check()
            await page.getByRole('button', { name: '布置原题订正', exact: true }).click()
            const correctionDialog = page.getByRole('dialog')
            await correctionDialog.getByLabel('订正说明', { exact: false }).fill('请重新检查边界条件')
            await correctionDialog.getByLabel('订正达标分', { exact: false }).fill('75')
            const correctionPending = page.waitForResponse(response => response.url().endsWith('/corrections/batch') && response.request().method() === 'POST')
            await correctionDialog.getByRole('button', { name: '确认布置订正', exact: true }).click()
            expect((await correctionPending).status()).toBe(200)
            await browserExpect(correctionDialog).toHaveCount(0)
            const correctionRows = await prisma.assignmentCorrection.findMany({ where: { assignmentId: remediation.id } })
            expect(correctionRows.map(row => [row.recipientId, row.requiredScore])).toEqual([[remediation.Recipients[0].id, 75]])
            await browserExpect(learnerChoice).toBeEnabled()
            await learnerChoice.check()
            await page.getByRole('button', { name: '创建巩固草稿', exact: true }).click()
            const consolidationDialog = page.getByRole('dialog')
            await browserExpect(consolidationDialog.getByLabel('巩固作业名称', { exact: false })).toBeVisible()
            await browserExpect(consolidationDialog.getByRole('heading', { name: '创建巩固草稿', exact: true })).toBeInViewport()
            await browserExpect(consolidationDialog.getByRole('button', { name: '关闭对话框', exact: true })).toBeInViewport()
            await browserExpect(consolidationDialog.getByText('不会复制旧成绩或自动发布。', { exact: false })).toBeInViewport()
            if (font) await page.addStyleTag({ content: '@font-face { font-family: "学习验收字体"; src: url("/__learning_test_font"); } body, button { font-family: "学习验收字体", sans-serif; }' })
            expect(await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth)).toBe(false)
            expect(await consolidationDialog.evaluate(element => element.scrollWidth > element.clientWidth)).toBe(false)
            if (process.env.LEARNING_BROWSER_SCREENSHOTS) await page.screenshot({ path: path.join(process.env.LEARNING_BROWSER_SCREENSHOTS, name + '-remediation-' + width + '.png'), fullPage: false })
            const draftPending = page.waitForResponse(response => response.url().endsWith('/consolidation-draft') && response.request().method() === 'POST')
            await consolidationDialog.getByRole('button', { name: '创建并选择新题', exact: true }).click()
            const draftResponse = await draftPending
            expect(draftResponse.status()).toBe(200)
            const draftId = (await draftResponse.json()).data.assignmentId
            await browserExpect(page).toHaveURL(url => url.pathname === '/org/' + school.school.id + '/homeworks/' + draftId)
            await browserExpect(page.getByRole('heading', { name: '选择题目', exact: true })).toBeVisible()
            await browserExpect(page.getByRole('checkbox', { name: '原题订正学员', exact: true })).toBeChecked()
            await browserExpect(page.getByRole('button', { name: '保存学生名单', exact: true })).toBeDisabled()
            const draft = await prisma.assignment.findUniqueOrThrow({ where: { id: draftId }, include: { Problems: true, Recipients: true } })
            expect(draft.status).toBe('DRAFT'); expect(draft.Problems).toEqual([])
            expect(draft.Recipients.map(row => row.userId)).toEqual([learner.user.id])
            await page.getByRole('button', { name: '运行检查', exact: true }).click()
            await browserExpect(page.getByText('请至少添加一道题目。', { exact: true })).toBeVisible()
            await browserExpect(page.getByText('发布检查失败，请重试', { exact: true })).toHaveCount(0)
            expect(await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth)).toBe(false)
            await page.route('**/api/assignments/' + remediation.id + '/progress?*', route => route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ success: false, message: '矩阵暂时不可用' }) }))
            await page.goto(matrixPath)
            const errorResponse = page.waitForResponse(response => response.url().includes('/assignments/' + remediation.id + '/progress?') && response.status() === 503)
            await page.getByRole('textbox', { name: '搜索用户名', exact: true }).fill('错误恢复验收' + width)
            expect((await errorResponse).status()).toBe(503)
            const matrixError = page.getByRole('alert').filter({ hasText: '服务暂时不可用，请稍后重试。' })
            await browserExpect(matrixError).toBeVisible()
            await browserExpect(page.getByText('当前筛选下没有学生进度。', { exact: true })).toHaveCount(0)
            await browserExpect(page.getByRole('button', { name: '创建巩固草稿', exact: true })).toHaveCount(0)
            await page.unroute('**/api/assignments/' + remediation.id + '/progress?*')
            await matrixError.getByRole('button', { name: '重试', exact: true }).click()
            await browserExpect(page.getByText('当前筛选下没有学生进度。', { exact: true })).toBeVisible()
            await browserExpect(matrixError).toHaveCount(0)
          }
          expect(errors).toEqual([])
          await context.close()
        } finally { await browser.close() }
      }
    } finally {
      web.kill('SIGTERM')
      await new Promise<void>(resolve => { if (web.exitCode !== null) resolve(); else web.once('exit', () => resolve()) })
      await new Promise<void>(resolve => server.close(() => resolve()))
    }
  })
})
