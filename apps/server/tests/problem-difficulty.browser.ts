import { randomBytes } from 'node:crypto'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import type { Server } from 'node:http'
import { chromium, firefox, expect as browserExpect } from '@playwright/test'
import { describe, expect, it } from 'vitest'
import { prisma } from '../src/prisma'
import { createTestApp } from './helpers/testRequest'
import { createTestUser } from './helpers/testUser'

describe('题目难度的真实浏览器展示与筛选', () => {
  it('两类账号、双浏览器及三种视口统一展示待评定并执行数值区间筛选', async () => {
    if (process.env.LEARNING_BROWSER_DIST !== '.next-quality-learning') throw new Error('必须使用专用候选 Web 构建')
    const password = randomBytes(20).toString('hex')
    const manager = await createTestUser({ accountRole: 'platform_admin', password })
    const reader = await createTestUser({ password })
    const problems = []
    for (const [code, status] of [['D0', 'CONFIRMED'], ['D9', 'CONFIRMED'], ['D10', 'CONFIRMED'], ['D11', 'CONFIRMED'], ['D7', 'REVIEW_REQUIRED']] as const) {
      problems.push(await prisma.problem.create({ data: { ownerId: manager.userId, platform: 'carits', problemId: `DB-${code}`,
        title: `浏览器难度题 ${code}`, description: '输入两个整数，输出它们的和。', status: 'published',
        libraryScope: 'platform', libraryKey: 'platform', visibility: 'public', difficulty: code, difficultyStatus: status } }))
    }
    const stale = problems[4]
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
        try { if ((await fetch('http://127.0.0.1:3100/login', { signal: AbortSignal.timeout(1000) })).ok) break } catch { /* 有界等待隔离服务 */ }
        if (Date.now() >= deadline) throw new Error('候选 Web 就绪超时')
        await new Promise(resolve => setTimeout(resolve, 200))
      }
      for (const [name, engine] of [['chromium', chromium], ['firefox', firefox]] as const) {
        const browser = await engine.launch({ headless: true })
        try {
          for (const [role, actor] of [['manager', manager], ['reader', reader]] as const) {
            const context = await browser.newContext({ baseURL: 'http://127.0.0.1:3100' })
            try {
              expect((await context.request.post('/api/auth/login', { data: { username: actor.user.username, password, workspaceMode: role === 'manager' ? 'work' : 'personal' } })).status()).toBe(200)
              const font = process.env.LEARNING_BROWSER_FONT ? fs.readFileSync(process.env.LEARNING_BROWSER_FONT) : null
              if (font) await context.route('**/__learning_test_font', route => route.fulfill({ contentType: 'font/ttf', body: font }))
              const page = await context.newPage()
              const errors: string[] = []
              page.on('pageerror', error => errors.push(error.name))
              for (const width of [1440, 800, 390]) {
                await page.setViewportSize({ width, height: 900 })
                await page.goto(`${role === 'manager' ? '/platform-admin' : '/personal'}/problems/${stale.id}`)
                await browserExpect(page.getByText(stale.title, { exact: true }).first()).toBeVisible()
                await browserExpect(page.getByText('待评定', { exact: true }).first()).toBeVisible()
                await browserExpect(page.getByText('D7 · 提高', { exact: true })).toHaveCount(0)
                expect(await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth)).toBe(false)
                if (font) {
                  await page.addStyleTag({ content: '@font-face { font-family: "难度验收字体"; src: url("/__learning_test_font"); } :root { --font-ui: "难度验收字体", sans-serif; } body, button { font-family: var(--font-ui); }' })
                  await page.evaluate(() => document.fonts.ready)
                }
                if (process.env.LEARNING_BROWSER_SCREENSHOTS) {
                  fs.mkdirSync(process.env.LEARNING_BROWSER_SCREENSHOTS, { recursive: true })
                  await page.screenshot({ path: path.join(process.env.LEARNING_BROWSER_SCREENSHOTS, `${name}-difficulty-detail-${role}-${width}.png`), fullPage: false })
                }
                // 平台管理与个人工作区权限不混用；普通题库筛选由个人用户实际操作。
                if (role === 'manager') continue
                await page.goto('/personal/problems?library=platform&difficultyMin=D9&difficultyMax=D11')
                for (const code of ['D9', 'D10', 'D11']) await browserExpect(page.getByRole('cell', { name: `浏览器难度题 ${code}`, exact: true })).toBeVisible()
                await browserExpect(page.getByRole('cell', { name: '浏览器难度题 D0', exact: true })).toHaveCount(0)
                await browserExpect(page.getByRole('cell', { name: stale.title, exact: true })).toHaveCount(0)
                await browserExpect(page.getByLabel('最低难度', { exact: true })).toHaveValue('D9')
                const maximum = page.getByLabel('最高难度', { exact: true })
                await maximum.focus()
                await page.keyboard.press('ArrowDown')
                await page.keyboard.press('Tab')
                await browserExpect(maximum).toHaveValue('D12')
                expect(await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth)).toBe(false)
                await page.goto('/personal/problems?library=platform&difficultyPending=true')
                await browserExpect(page.getByRole('cell', { name: stale.title, exact: true })).toBeVisible()
                await browserExpect(page.getByRole('cell', { name: '浏览器难度题 D10', exact: true })).toHaveCount(0)
                const pendingCell = page.getByRole('cell', { name: '待评定', exact: true })
                await pendingCell.scrollIntoViewIfNeeded()
                const cellBounds = await pendingCell.boundingBox()
                expect(cellBounds && cellBounds.x >= 0 && cellBounds.x + cellBounds.width <= width).toBe(true)
                if (font) {
                  await page.addStyleTag({ content: '@font-face { font-family: "难度验收字体"; src: url("/__learning_test_font"); } :root { --font-ui: "难度验收字体", sans-serif; } body, button { font-family: var(--font-ui); }' })
                  await page.evaluate(() => document.fonts.ready)
                }
                expect(await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth)).toBe(false)
                if (process.env.LEARNING_BROWSER_SCREENSHOTS) {
                  fs.mkdirSync(process.env.LEARNING_BROWSER_SCREENSHOTS, { recursive: true })
                  await page.screenshot({ path: path.join(process.env.LEARNING_BROWSER_SCREENSHOTS, `${name}-difficulty-${role}-${width}.png`), fullPage: false })
                }
              }
              expect(errors).toEqual([])
            } finally { await context.close() }
          }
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
