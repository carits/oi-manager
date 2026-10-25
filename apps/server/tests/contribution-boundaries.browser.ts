import { randomBytes, randomUUID } from 'node:crypto'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import type { Server } from 'node:http'
import { chromium, firefox, expect as browserExpect } from '@playwright/test'
import { describe, expect, it } from 'vitest'
import { prisma } from '../src/prisma'
import { createTestApp } from './helpers/testRequest'
import { createTestUser } from './helpers/testUser'
import { createJudgeProgram } from '../src/modules/problem/problem.judge-program.service'

describe('程序贡献等待与撤权浏览器边界', () => {
  it('双浏览器三种视口核对等待责任人、独立审核、启用和撤权后本人记录', async () => {
    if (process.env.LEARNING_BROWSER_DIST !== '.next-quality-learning') throw new Error('必须使用专用候选 Web 构建')
    const password = randomBytes(20).toString('hex')
    const owner = await createTestUser({ accountRole: 'super_admin', password })
    const contributor = await createTestUser({ password })
    const ordinary = await createTestUser({ password })
    const problem = await prisma.problem.create({ data: { platform: 'carits', problemId: randomUUID(), title: '浏览器私有贡献草稿', visibility: 'private', ownerId: owner.userId } })
    const app = createTestApp()
    let server: Server | undefined
    let web: ReturnType<typeof spawn> | undefined
    try {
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
          const contexts = await Promise.all([owner, contributor, ordinary].map(async actor => {
            const context = await browser.newContext({ baseURL: 'http://127.0.0.1:3100' })
            expect((await context.request.post('/api/auth/login', { data: { username: actor.user.username, password, workspaceMode: 'personal' } })).status()).toBe(200)
            return context
          }))
          const [manager, mine, stranger] = contexts
          const page = await mine.newPage()
          const ordinaryPage = await stranger.newPage()
          const errors: string[] = []
          for (const current of [page, ordinaryPage]) current.on('pageerror', error => errors.push(error.name))
          const font = process.env.LEARNING_BROWSER_FONT ? fs.readFileSync(process.env.LEARNING_BROWSER_FONT) : null
          if (font) await mine.route('**/__learning_test_font', route => route.fulfill({ contentType: 'font/ttf', body: font }))
          for (const width of [1440, 800, 390]) {
            await page.setViewportSize({ width, height: 900 })
            await ordinaryPage.setViewportSize({ width, height: 900 })
            const granted = await manager.request.post(`/api/problems/${problem.id}/contributor-grants`, { data: { targetUserId: contributor.userId, preset: 'asset_contributor' } })
            expect(granted.status()).toBe(201)
            const grant = (await granted.json()).data
            const item = await createJudgeProgram({ user: { userId: contributor.userId, username: contributor.user.username, accountRole: 'user' }, problemId: String(problem.id), kind: 'standard', name: name + width, language: 'cpp17', source: 'int main(){}', fixtures: [{ name: '空输入', stdin: '', expectedStdout: '' }] })
            // 仅设置审核前置夹具，不代表浏览器验收执行了真实编译或沙箱。
            await prisma.problemJudgeProgramVersion.update({ where: { id: item.version.id }, data: { compileStatus: 'passed', lifecycleStatus: 'verified', verifiedAt: new Date() } })
            const submitted = await mine.request.post(`/api/problems/${problem.id}/judge-programs/${item.program.id}/versions/${item.version.id}/review`, { data: {} })
            expect(submitted.status()).toBe(201)
            const review = (await submitted.json()).data
            expect((await mine.request.post(`/api/problems/${problem.id}/judge-program-reviews/${review.id}/approve`, { data: { note: '贡献者不能自审' } })).status()).toBe(403)
            expect((await manager.request.post(`/api/problems/${problem.id}/judge-program-reviews/${review.id}/approve`, { data: { note: '独立维护者确认通过' } })).status()).toBe(200)
            const taskPath = `/api/contributions/me/tasks/program/${item.version.id}`
            expect((await stranger.request.get(taskPath)).status()).toBe(404)
            expect((await manager.request.get(taskPath)).status()).toBe(404)
            expect((await stranger.request.get(`/api/problems/${problem.id}`)).status()).toBe(404)
            await ordinaryPage.goto('/personal/contributions')
            await browserExpect(ordinaryPage.getByText('暂无贡献任务', { exact: true })).toBeVisible()
            await browserExpect(ordinaryPage.getByText(problem.title, { exact: true })).toHaveCount(0)
            await page.goto('/personal/contributions')
            const taskButton = page.getByRole('button', { name: `查看任务 P-${item.version.id}`, exact: true })
            const row = taskButton.locator('xpath=ancestor::tr')
            await browserExpect(row).toContainText('审核通过，等待题目维护者启用')
            await browserExpect(row).toContainText('尚无奖励记录')
            await browserExpect(row.getByRole('link', { name: problem.title, exact: true })).toHaveAttribute('href', `/personal/problems/${problem.id}`)
            expect(await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth)).toBe(false)
            await taskButton.focus()
            await page.keyboard.press('Enter')
            const dialog = page.getByRole('dialog')
            await browserExpect(dialog).toContainText('审核通过，等待题目维护者启用')
            await browserExpect(dialog).toContainText('尚无奖励记录')
            if (font) {
              await page.addStyleTag({ content: '@font-face { font-family: "学习验收字体"; src: url("/__learning_test_font"); } :root { --font-ui: "学习验收字体", sans-serif; } body, button { font-family: var(--font-ui); }' })
              await page.evaluate(() => document.fonts.ready)
            }
            expect(await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth)).toBe(false)
            if (process.env.LEARNING_BROWSER_SCREENSHOTS) {
              fs.mkdirSync(process.env.LEARNING_BROWSER_SCREENSHOTS, { recursive: true })
              await page.screenshot({ path: path.join(process.env.LEARNING_BROWSER_SCREENSHOTS, name + '-contribution-wait-' + width + '.png'), fullPage: false })
            }
            await page.keyboard.press('Escape')
            await browserExpect(dialog).toHaveCount(0)
            expect((await manager.request.patch(`/api/problems/${problem.id}/judge-programs/${item.program.id}`, { data: { currentVersionId: String(item.version.id) } })).status()).toBe(200)
            await page.getByRole('button', { name: '刷新任务', exact: true }).click()
            await browserExpect(row).toContainText('程序已启用')
            expect((await manager.request.post(`/api/problems/${problem.id}/contributor-grants/${grant.id}/revoke`, { data: { revision: grant.revision, reason: '浏览器检查撤权后的资料隔离' } })).status()).toBe(200)
            await page.reload()
            await browserExpect(row).toContainText('题目当前不可访问')
            await browserExpect(page.getByText(problem.title, { exact: true })).toHaveCount(0)
            await browserExpect(page.getByRole('region', { name: '我参与的题目' })).toContainText('暂无有效的题目协作授权')
            expect((await mine.request.get(`/api/problems/${problem.id}`)).status()).toBe(404)
            await taskButton.click()
            await browserExpect(dialog).toContainText('程序已启用')
            await dialog.locator('summary').filter({ hasText: '本人提交的程序' }).click()
            await browserExpect(dialog.locator('pre')).toHaveText('int main(){}')
            await page.keyboard.press('Escape')
            await browserExpect(dialog).toHaveCount(0)
          }
          expect(errors).toEqual([])
          for (const context of contexts) { await context.request.post('/api/auth/logout'); await context.close() }
        } finally { await browser.close() }
      }
    } finally {
      if (web && web.exitCode === null) {
        const exited = new Promise<void>(resolve => web!.once('exit', () => resolve()))
        web.kill('SIGTERM')
        await exited
      }
      if (server) await new Promise<void>((resolve, reject) => server!.close(error => error ? reject(error) : resolve()))
    }
  })
})
