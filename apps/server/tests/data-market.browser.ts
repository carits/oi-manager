import { randomBytes, randomUUID } from 'node:crypto'
import { spawn } from 'node:child_process'
import { mkdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import type { Server } from 'node:http'
import { chromium, firefox, expect as browserExpect } from '@playwright/test'
import { describe, expect, it } from 'vitest'
import { prisma } from '../src/prisma'
import { createTestApp } from './helpers/testRequest'
import { createTestUser } from './helpers/testUser'
import { createTestProblem } from './helpers/problemListHelpers'
import { ingestTestdataObject } from '../src/modules/problem/problem.testset-slot.service'
import { createDataProduct } from '../src/modules/data-market/data-market.service'
import { postCarits } from '../src/modules/carits/application/carits-ledger.service'

describe('数据市场隔离浏览器闭环', () => {
  it('双浏览器三视口及扣款后断网跨刷新原键重试', async () => {
    if (process.env.MARKET_BROWSER_DIST !== '.next-quality-market') throw new Error('必须使用专用候选 Web 构建')
    const password = randomBytes(20).toString('hex')
    const manager = await createTestUser({ accountRole: 'platform_admin', password })
    const problem = await createTestProblem({ ownerId: manager.user.id, title: '当前数据访问验收题' })
    const graphHash = 'market-browser-graph'
    const judgeConfigHash = 'market-browser-config'
    await prisma.problemTestSetSlot.create({ data: {
      problemId: problem.id, slot: 'STABLE', mode: 'acm', source: 'market-browser',
      judgeConfig: 'mode: acm', judgeConfigHash, graphHash,
      materializedPath: path.join(process.env.TESTDATA_DIR!, 'market-browser'),
    } })
    const input = await ingestTestdataObject(problem.id, Buffer.from('1 2\n'))
    const output = await ingestTestdataObject(problem.id, Buffer.from('3\n'))
    await prisma.problemTestSetSlotCase.create({ data: {
      id: randomUUID(), problemId: problem.id, slot: 'STABLE', orderIndex: 0,
      inputObjectId: input.id, outputObjectId: output.id, inputName: '1.in', outputName: '1.out',
    } })
    const corpus = await prisma.wrongCorpusRevision.create({ data: {
      problemId: String(problem.id), revisionNumber: 1, status: 'active',
      sampleCount: 20, clusterCount: 8, evaluationCount: 5, holdoutCount: 3,
      corpusHash: 'market-browser-corpus', createdBy: String(manager.user.id),
    } })
    const job = await prisma.qualityEvaluationJob.create({ data: {
      problemId: problem.id, slot: 'STABLE', graphHash, corpusRevisionId: corpus.id,
      qualityRuleVersion: 'QUALITY_RULE_V1', ruleConfig: {}, inputSnapshot: {}, inputHash: randomUUID(),
      featureSchemaHash: 'features', solutionProfileSchemaHash: 'solutions',
      checkerHash: 'checker', judgeConfigHash, status: 'SUCCEEDED', createdBy: manager.user.id, finishedAt: new Date(),
    } })
    const snapshot = await prisma.testSetQualitySnapshot.create({ data: {
      problemId: problem.id, slot: 'STABLE', graphHash, corpusRevisionId: corpus.id, evaluationJobId: job.id,
      qualityRuleVersion: 'QUALITY_RULE_V1', inputHash: job.inputHash, correctnessScore: 30,
      discriminationScore: 22, coverageScore: 14, diversityScore: 9, subtaskQualityScore: 8,
      stabilityScore: 9, overallScore: 92, confidenceScore: 76, confidenceLevel: 'HIGH', maturityLevel: 'PROVEN',
      wrongProgramCount: 20, behaviorClusterCount: 8, evaluationClusterCount: 5, holdoutClusterCount: 3,
      weightedKillCoverage: .9, evaluationCoverage: .9, holdoutCoverage: .88, featureCoverage: .9,
      criticalFeatureCoverage: 1, qualityStatus: 'READY', evidence: {},
    } })
    const product = await createDataProduct({ userId: manager.user.id, username: manager.user.username, accountRole: 'platform_admin' },
      problem.id, { slot: 'STABLE', qualitySnapshotId: String(snapshot.id), updatePolicy: 'CURRENT_SLOT',
        allowedLicenses: ['PERSONAL'], includes: { checker: false } })
    const server = await new Promise<Server>((resolve, reject) => {
      const instance = createTestApp().listen(3102, '127.0.0.1', () => resolve(instance))
      instance.once('error', reject)
    })
    const web = spawn(process.execPath, [require.resolve('next/dist/bin/next', { paths: [path.resolve(__dirname, '../../web')] }),
      'start', '-H', '127.0.0.1', '-p', '3100'], {
      cwd: path.resolve(__dirname, '../../web'), stdio: 'ignore',
      env: { ...process.env, NODE_ENV: 'production', APP_ENV: 'test', BACKEND_URL: 'http://127.0.0.1:3102', NEXT_DIST_DIR: process.env.MARKET_BROWSER_DIST },
    })
    try {
      const deadline = Date.now() + 20000
      for (;;) {
        if (web.exitCode !== null) throw new Error('候选 Web 启动失败')
        try { if ((await fetch('http://127.0.0.1:3100/login', { signal: AbortSignal.timeout(1000) })).ok) break } catch { /* 有界等待 */ }
        if (Date.now() >= deadline) throw new Error('候选 Web 就绪超时')
        await new Promise(resolve => setTimeout(resolve, 200))
      }
      for (const [name, engine] of [['chromium', chromium], ['firefox', firefox]] as const) {
        const buyer = await createTestUser({ password })
        await postCarits({ type: 'test_funding', idempotencyKey: 'market-browser:' + randomUUID(),
          referenceType: 'test', referenceId: String(buyer.user.id), operatorUserId: manager.user.id,
          entries: [
            { owner: { ownerType: 'SYSTEM', systemKey: 'TEST_MARKET_TREASURY' }, amount: -1000n, allowNegative: true },
            { owner: { ownerType: 'USER', userId: buyer.user.id }, amount: 1000n },
          ],
        })
        const browser = await engine.launch({ headless: true })
        try {
          const context = await browser.newContext({ baseURL: 'http://127.0.0.1:3100' })
          expect((await context.request.post('/api/auth/login', { data: { username: buyer.user.username, password } })).status()).toBe(200)
          if (!process.env.MARKET_BROWSER_FONT) throw new Error('必须提供测试用中文字体')
          const font = readFileSync(process.env.MARKET_BROWSER_FONT)
          await context.route('**/__market_test_font', route => route.fulfill({ contentType: 'font/ttf', body: font }))
          const page = await context.newPage()
          const applyFont = async () => {
            await page.addStyleTag({ content: '@font-face { font-family: "市场验收字体"; src: url("/__market_test_font"); } body, button, input, select { font-family: "市场验收字体", sans-serif; }' })
            expect(await page.evaluate(async () => (await document.fonts.load('16px "市场验收字体"')).length)).toBeGreaterThan(0)
            await page.evaluate(() => document.fonts.ready)
          }
          const errors: string[] = []
          page.on('pageerror', error => errors.push(error.name))
          for (const width of [1440, 800, 390]) {
            await page.setViewportSize({ width, height: 900 })
            await page.goto('/personal/data-market')
            await applyFont()
            await browserExpect(page.getByRole('heading', { name: problem.title, exact: true })).toBeVisible()
            await page.getByRole('button', { name: /个人 90 C/ }).click()
            const dialog = page.getByRole('dialog')
            await browserExpect(dialog.getByText(/当前数据访问权/)).toBeVisible()
            expect(await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth)).toBe(false)
            expect(await dialog.evaluate(element => element.scrollWidth > element.clientWidth)).toBe(false)
            await page.keyboard.press('Escape')
          }
          const keys: string[] = []
          let committedButLost = false
          await page.route('**/api/data-products/' + product.id + '/purchase', async route => {
            keys.push(route.request().headers()['idempotency-key'])
            if (!committedButLost) {
              committedButLost = true
              const response = await route.fetch()
              expect(response.status()).toBe(201)
              await route.abort('failed')
            } else await route.continue()
          })
          await page.getByRole('button', { name: /个人 90 C/ }).click()
          const dialog = page.getByRole('dialog')
          await dialog.getByRole('button', { name: '确认购买', exact: true }).click()
          await browserExpect(dialog.getByRole('button', { name: '确认购买', exact: true })).toBeEnabled()
          expect(await prisma.dataPurchase.count({ where: { buyerUserId: buyer.user.id } })).toBe(1)
          await page.reload()
          await applyFont()
          await browserExpect(page.getByRole('status').filter({ hasText: '有购买结果尚未确认' })).toBeVisible()
          // 仅刷新不重发财务写入，用户明确选择原商品及范围后才恢复。
          expect(keys).toHaveLength(1)
          await page.getByRole('button', { name: /个人 90 C/ }).click()
          await page.getByRole('dialog').getByRole('button', { name: '确认购买', exact: true }).click()
          await browserExpect(page.getByRole('dialog')).toHaveCount(0)
          expect(keys).toHaveLength(2)
          expect(keys[1]).toBe(keys[0])
          expect(await prisma.dataPurchase.count({ where: { buyerUserId: buyer.user.id } })).toBe(1)
          expect(await prisma.dataEntitlement.count({ where: { buyerUserId: buyer.user.id } })).toBe(1)
          expect(await prisma.caritsTransaction.count({ where: { idempotencyKey: 'data-purchase:' + keys[0] } })).toBe(1)
          await page.getByRole('tab', { name: '我的授权', exact: true }).click()
          await browserExpect(page.getByRole('tab', { name: '我的授权', exact: true })).toHaveAttribute('aria-selected', 'true')
          await browserExpect(page.getByText(/当前数据访问权/)).toBeVisible()
          await page.reload()
          await applyFont()
          await page.getByRole('tab', { name: '我的授权', exact: true }).click()
          await browserExpect(page.getByRole('heading', { name: problem.title, exact: true })).toBeVisible()
          if (process.env.MARKET_BROWSER_SCREENSHOTS) {
            mkdirSync(process.env.MARKET_BROWSER_SCREENSHOTS, { recursive: true })
            await page.screenshot({ path: path.join(process.env.MARKET_BROWSER_SCREENSHOTS, name + '-market-owned-390.png'), fullPage: true })
          }
          for (const width of [1440, 800, 390]) {
            await page.setViewportSize({ width, height: 900 })
            await page.getByRole('button', { name: '授权清单与下载', exact: true }).click()
            const delivery = page.getByRole('dialog')
            await browserExpect(delivery.getByText(/本次下载批次保留十五分钟/)).toBeVisible()
            await delivery.locator('summary').click()
            const [download] = await Promise.all([
              page.waitForEvent('download'), delivery.getByRole('link', { name: '1.in', exact: true }).click(),
            ])
            expect(readFileSync((await download.path())!, 'utf8')).toBe('1 2\n')
            expect(await delivery.evaluate(element => element.scrollWidth > element.clientWidth)).toBe(false)
            expect(await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth)).toBe(false)
            await page.keyboard.press('Escape')
          }
          await context.request.post('/api/auth/logout')
          expect((await context.request.post('/api/auth/login', { data: { username: manager.user.username, password } })).status()).toBe(200)
          await page.goto('/platform-admin/data-market')
          await applyFont()
          await page.getByRole('tab', { name: '发布与质量事故', exact: true }).click()
          await page.getByRole('button', { name: '发布商品', exact: true }).click()
          await browserExpect(page.getByRole('dialog').getByText(/当前数据访问权/)).toBeVisible()
          await browserExpect(page.getByRole('dialog').getByText('固定快照', { exact: true })).toHaveCount(0)
          expect(errors).toEqual([])
          await context.close()
        } finally { await browser.close() }
      }
    } finally {
      web.kill('SIGTERM')
      await new Promise<void>(resolve => server.close(() => resolve()))
    }
  }, 180000)
})
