import { randomBytes, createHash } from 'node:crypto'
import { spawn } from 'node:child_process'
import { mkdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import type { Server } from 'node:http'
import { chromium, firefox, expect as browserExpect } from '@playwright/test'
import { describe, expect, it } from 'vitest'
import { prisma } from '../src/prisma'
import { createTestApp } from './helpers/testRequest'
import { createTestSchoolWithPrincipal, createTestUser } from './helpers/testUser'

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
    } finally {
      web.kill('SIGTERM')
      await new Promise<void>(resolve => { if (web.exitCode !== null) resolve(); else web.once('exit', () => resolve()) })
      await new Promise<void>(resolve => server.close(() => resolve()))
    }
  })
})
