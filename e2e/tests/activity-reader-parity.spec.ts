import { expect, test, type Page } from '@playwright/test'
import { accounts } from '../fixtures/auth'
import { loadFixtureIds } from '../fixtures/data'

const ids = loadFixtureIds()
const organizationId = `org_${ids.school}`
const markdown = '# 阅读一致性\n\n正文 **加粗**、*强调*、`code`。\n\n## 样例\n\n| 输入 | 输出 |\n| --- | --- |\n| 1 2 | 3 |\n\n```cpp\nint main() { return 0; }\n```\n\n> 样例解释\n\n- 第一项\n- 第二项\n\n$a+b=c$\n\n![示例图片](/logo.png)'

async function renderedDocument(page: Page, testId = 'activity-problem-reader') {
  const document = page.getByTestId(testId).locator('.markdown-content')
  await expect(document.getByRole('heading', { name: '阅读一致性' })).toBeVisible()
  await expect(document.locator('.katex')).toBeVisible()
  await expect.poll(() => document.locator('img').evaluate((node: HTMLImageElement) => node.complete && node.naturalWidth > 0)).toBe(true)
  return document.evaluate(element => ({
    html: element.innerHTML,
    styles: [element, ...element.querySelectorAll('h1,h2,p,pre,code,table,th,td,blockquote,img,.katex')].map(node => {
      const style = getComputedStyle(node)
      return [node.tagName, style.fontSize, style.fontFamily, style.fontWeight, style.lineHeight, style.color, style.backgroundColor, style.padding]
    }),
  }))
}

for (const width of [1440, 390]) {
  for (const format of ['OI', 'IOI', 'ACM'] as const) {
    test(`训练与比赛完整阅读界面一致 ${format} ${width}px`, async ({ browser }, testInfo) => {
      test.setTimeout(90_000)
      const context = await browser.newContext({
        storageState: accounts.principal.storageState,
        extraHTTPHeaders: { 'X-OI-Organization-ID': organizationId },
        viewport: { width, height: width === 390 ? 844 : 900 },
      })
      const training = await context.request.post('/api/training-sessions', {
        data: {
          title: `阅读对账 ${format}`,
          organizationId,
          stage: {
            name: '第一阶段', durationSeconds: 3600,
            groups: [{
              clientKey: 'group-1', name: '第 1 组', format,
              members: [{ userId: ids.users.campusStudent, requestedAction: 'DIRECT' }],
              problems: [{ problemId: ids.problem, alias: '统一题目' }],
            }],
          },
          startImmediately: true, idempotencyKey: crypto.randomUUID(),
        },
      })
      expect(training.ok(), await training.text()).toBe(true)
      const sessionId = (await training.json()).data.id
      const contest = await context.request.post(`/api/teams/${ids.team}/contests`, {
        data: {
          title: `阅读对账比赛 ${format}`, type: 'contest',
          format: format === 'ACM' ? 'icpc' : format.toLowerCase(),
          startTime: new Date(Date.now() + 300000).toISOString(),
          endTime: new Date(Date.now() + 3900000).toISOString(),
          problemIdVisible: true, solutionVisible: true,
          participants: [{ userId: ids.users.campusStudent, requestedAction: 'DIRECT' }],
        },
      })
      expect(contest.ok(), await contest.text()).toBe(true)
      const contestId = (await contest.json()).data.id
      const added = await context.request.post(`/api/contests/${contestId}/problems`, {
        data: { problemId: ids.problem, alias: '统一题目', points: 100 },
      })
      expect(added.ok(), await added.text()).toBe(true)
      const problemId = (await added.json()).data.id
      const started = await context.request.post(`/api/contests/${contestId}/start`)
      expect(started.ok(), await started.text()).toBe(true)
      const pdfParts = ['%PDF-1.4\n']
      const offsets = [0]
      const objects = [
        '<< /Type /Catalog /Pages 2 0 R >>',
        '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
        '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
        '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
        '<< /Length 49 >>\nstream\nBT /F1 16 Tf 30 100 Td (Shared PDF sample) Tj ET\nendstream',
      ]
      objects.forEach((object, index) => {
        offsets.push(Buffer.byteLength(pdfParts.join('')))
        pdfParts.push(`${index + 1} 0 obj\n${object}\nendobj\n`)
      })
      const xref = Buffer.byteLength(pdfParts.join(''))
      pdfParts.push(`xref\n0 6\n0000000000 65535 f \n${offsets.slice(1).map(value => `${String(value).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`)
      let pdfReads = 0
      await context.route('**/reader-parity.pdf', async route => {
        pdfReads++
        await route.fulfill({ contentType: 'application/pdf', body: Buffer.from(pdfParts.join('')) })
      })
      let showMultipleVersions = false
      let showOnlyUnusableContent = false
      const pages = [await context.newPage(), await context.newPage()]
      const pageErrors: string[] = []
      pages.forEach(page => page.on('pageerror', error => pageErrors.push(error.message)))
      // 渲染对账使用相同正文；活动与访问权限仍由真实隔离 API 提供。
      await pages[0].route('**/group-content?*', async route => {
        const response = await route.fetch()
        const body = await response.json()
        body.data.items.forEach((item: any) => {
          item.statements = [
            { ...item.statements[0], id: 'shared-statement', label: '中文题面', format: 'markdown', content: markdown, fileUrl: null },
            { ...item.statements[0], id: 'alternate-statement', label: '另一题面', format: 'markdown', content: '# 另一题面内容', fileUrl: null },
            { ...item.statements[0], id: 'pdf-statement', label: 'PDF 题面', format: 'pdf', content: null, fileUrl: '/reader-parity.pdf' },
          ].slice(0, showMultipleVersions ? 3 : 1)
        })
        await route.fulfill({ response, json: body })
      })
      await pages[1].route('**/problems/*/detail', async route => {
        const response = await route.fetch()
        const body = await response.json()
        const readableStatements = [
          { type: 'statement', id: 'shared-statement', name: '中文题面', language: 'zh', format: 'markdown', content: markdown, fileUrl: null },
          { type: 'statement', id: 'alternate-statement', name: '另一题面', language: 'zh', format: 'markdown', content: '# 另一题面内容', fileUrl: null },
          { type: 'statement', id: 'pdf-statement', name: 'PDF 题面', language: 'zh', format: 'pdf', content: null, fileUrl: '/reader-parity.pdf' },
        ].slice(0, showMultipleVersions ? 3 : 1)
        body.data.description = '这段是题解，不是题面'
        body.data.statements = [
          { id: 'solution-must-not-be-statement', type: 'solution', name: '题解', language: 'zh', format: 'markdown', content: body.data.description, fileUrl: null },
          { id: 'unknown-kind', type: 'FUTURE_INTERNAL_VALUE', name: '未知内容', language: 'zh', format: 'markdown', content: '未知类型不应成为题面', fileUrl: null },
          ...(showOnlyUnusableContent ? [] : readableStatements),
        ]
        await route.fulfill({ response, json: body })
      })
      await pages[0].goto(`/org/${organizationId}/training-sessions/${sessionId}?tab=problems`)
      await pages[1].goto(`/org/${organizationId}/contests/${contestId}?tab=problems&problem=${problemId}`)
      for (const page of pages) {
        const reader = page.getByTestId('activity-problem-reader')
        const chooser = reader.getByRole('combobox', { name: '题面版本', exact: true })
        await expect(chooser).toHaveCount(0)
        await expect(reader.getByRole('heading', { name: '阅读一致性' })).toBeVisible()
        await expect(reader).not.toContainText('这段是题解，不是题面')
        await expect(reader.locator('header h3')).toHaveText('A - 统一题目')
        const titleBox = (await reader.locator('header h3').boundingBox())!
        const sourceBox = (await reader.locator('header > span').boundingBox())!
        expect(sourceBox.x).toBeGreaterThan(titleBox.x + titleBox.width)
        expect(Math.max(titleBox.y, sourceBox.y)).toBeLessThan(Math.min(titleBox.y + titleBox.height, sourceBox.y + sourceBox.height))
        await expect(reader.getByRole('navigation', { name: '题面版本' })).toHaveCount(0)
        const document = (await reader.locator('.markdown-content').boundingBox())!
        const article = (await reader.boundingBox())!
        expect(document.width).toBeGreaterThanOrEqual(article.width - 52)
      }
      showMultipleVersions = true
      for (const page of pages) await page.reload()
      const trainingDocument = await renderedDocument(pages[0])
      expect(trainingDocument).toEqual(await renderedDocument(pages[1]))
      const ordinaryPage = await context.newPage()
      ordinaryPage.on('pageerror', error => pageErrors.push(error.message))
      await ordinaryPage.route(`**/api/problems/${ids.problem}/statement-versions?*`, route => route.fulfill({ json: {
        success: true, data: {
          official: [{ id: 'shared-statement', name: '中文题面', isOfficial: true, visibility: 'public', language: 'zh', format: 'markdown', content: markdown },
            { id: 'alternate-statement', name: '另一题面', isOfficial: true, visibility: 'public', language: 'zh', format: 'markdown', content: '# 另一题面内容' }],
          mine: [], public: [], publicPagination: { page: 1, pageSize: 10, total: 0 },
        },
      } }))
      await ordinaryPage.goto(`/org/${organizationId}/problems/${ids.problem}`)
      expect(trainingDocument).toEqual(await renderedDocument(ordinaryPage, 'problem-reading-surface'))
      const ordinaryChooser = ordinaryPage.getByRole('combobox', { name: '题面版本' })
      const ordinaryBox = (await ordinaryChooser.boundingBox())!
      const ordinarySurface = (await ordinaryPage.getByTestId('problem-reading-surface').boundingBox())!
      expect(Math.round(ordinaryBox.width)).toBe(140)
      expect(Math.round(ordinaryBox.height)).toBe(32)
      expect(ordinaryBox.x - ordinarySurface.x).toBeLessThan(20)
      expect(await ordinaryPage.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true)
      await ordinaryPage.screenshot({ path: testInfo.outputPath(`ordinary-${width}.png`), fullPage: true })
      for (const [index, page] of pages.entries()) {
        await expect(page.getByRole('combobox', { name: '题面版本', exact: true })).toBeVisible()
        await expect(page.getByRole('navigation', { name: '题目列表' })).toBeVisible()
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
        await page.screenshot({ path: testInfo.outputPath(`${index ? 'contest' : 'training'}-${width}.png`), fullPage: true })
      }
      for (const page of pages) {
        const versions = page.getByRole('combobox', { name: '题面版本', exact: true })
        await expect(versions.locator('option')).toHaveCount(3)
        const selector = (await versions.boundingBox())!
        const article = (await page.getByTestId('activity-problem-reader').boundingBox())!
        expect(selector.width).toBeGreaterThanOrEqual(110)
        expect(selector.width).toBeLessThanOrEqual(160)
        expect(selector.x - article.x).toBeLessThan(30)
        await versions.selectOption('alternate-statement')
        await expect(page.getByRole('heading', { name: '另一题面内容' })).toBeVisible()
        await versions.selectOption('pdf-statement')
        await expect(page.getByTestId('activity-problem-reader').locator('iframe')).toHaveAttribute('src', '/reader-parity.pdf')
        await expect(page.getByRole('link', { name: '在新窗口查看 PDF' })).toHaveAttribute('href', '/reader-parity.pdf')
        await versions.selectOption('shared-statement')
        await expect(page.getByRole('heading', { name: '阅读一致性' })).toBeVisible()
      }
      await expect.poll(() => pdfReads).toBe(2)
      for (const page of pages) {
        await page.getByRole('combobox', { name: '题面版本', exact: true }).selectOption('alternate-statement')
        await page.reload()
        await expect(page.getByRole('combobox', { name: '题面版本', exact: true })).toHaveValue('alternate-statement')
        await expect(page.getByRole('heading', { name: '另一题面内容' })).toBeVisible()
      }
      showOnlyUnusableContent = true
      await pages[1].reload()
      const reader = pages[1].getByTestId('activity-problem-reader')
      await expect(reader.getByText('暂无内容', { exact: true })).toBeVisible()
      await expect(reader.getByRole('combobox', { name: '题面版本', exact: true })).toHaveCount(0)
      await expect(reader).not.toContainText('这段是题解，不是题面')
      await expect(reader).not.toContainText('未知类型不应成为题面')
      expect(pageErrors).toEqual([])
      await context.close()
    })
  }
}
