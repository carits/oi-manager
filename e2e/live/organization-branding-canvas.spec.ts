import { expect, test } from '@playwright/test'

test('学校创建复用品牌调整：自由比例、边界上传、失败重试与手机布局', async ({ browser }) => {
  const username = process.env.CHAT_PROBE_SENDER_USERNAME
  const password = process.env.CHAT_PROBE_SENDER_PASSWORD
  if (!username || !password) throw new Error('需要专用探针账号')
  for (const width of [1440, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, baseURL: process.env.E2E_LIVE_BASE_URL })
    try {
      expect((await context.request.post('/api/auth/login', { data: { username, password, workspaceMode: 'personal' } })).status()).toBe(200)
      const page = await context.newPage()
      const errors: string[] = []
      page.on('pageerror', error => errors.push(error.message))
      await page.goto('/personal/organizations')
      await page.getByRole('button', { name: /申请创建学校/ }).first().click()
      const creation = page.getByRole('dialog', { name: '申请创建学校', exact: true })
      await expect(creation).toBeVisible()
      const png = await page.evaluate(async () => {
        const canvas = document.createElement('canvas')
        canvas.width = 900; canvas.height = 650
        const context = canvas.getContext('2d')!
        context.fillStyle = 'red'; context.fillRect(0, 0, 900, 650)
        const blob = await new Promise<Blob>(resolve => canvas.toBlob(value => resolve(value!), 'image/png'))
        return Array.from(new Uint8Array(await blob.arrayBuffer()))
      })
      await creation.getByLabel('横向 LOGO 图片文件').setInputFiles({ name: 'branding-canvas-probe.png', mimeType: 'image/png', buffer: Buffer.from(png) })
      const editor = page.getByRole('dialog', { name: '调整横向 LOGO', exact: true })
      await expect(editor.getByRole('button', { name: '完整保留并留白' })).toHaveAttribute('aria-pressed', 'true')
      await expect(editor.getByLabel('画布宽高比', { exact: true })).toHaveValue('1.8')
      await editor.getByLabel('画布宽高比', { exact: true }).fill('8.5')
      await expect(editor.getByRole('alert')).toContainText('1.8～8')
      await expect(editor.getByRole('button', { name: '预览结果' })).toBeDisabled()
      await editor.getByLabel('画布宽高比', { exact: true }).fill('2.75')
      await editor.getByRole('button', { name: '预览结果' }).click()
      const preview = editor.getByAltText('上传前的最终图片预览')
      await expect(preview).toBeVisible()
      await expect.poll(() => preview.evaluate((image: HTMLImageElement) => [image.naturalWidth, image.naturalHeight])).toEqual([1600, 582])
      await expect(editor).toContainText('提交申请')
      await expect(editor).not.toContainText('保存品牌')
      await editor.getByRole('button', { name: '返回调整' }).click()
      await expect(editor.getByLabel('画布宽高比', { exact: true })).toHaveValue('2.75')
      await editor.getByLabel('画布宽高比', { exact: true }).fill(width === 1440 ? '1.8' : '8')
      await editor.getByRole('button', { name: '预览结果' }).click()
      await expect.poll(() => preview.evaluate((image: HTMLImageElement) => image.naturalHeight)).toBe(width === 1440 ? 888 : 200)
      if (width === 1440) {
        await page.route('**/api/organization-branding/drafts/logo', route => route.abort('failed'))
        await editor.getByRole('button', { name: '确认上传' }).click()
        await expect(editor.getByRole('alert')).toBeVisible()
        await expect(preview).toBeVisible()
        await expect(editor.getByRole('button', { name: '确认上传' })).toBeEnabled()
        await page.unroute('**/api/organization-branding/drafts/logo')
      }
      const [uploaded] = await Promise.all([
        page.waitForResponse(response => response.request().method() === 'POST' && response.url().endsWith('/api/organization-branding/drafts/logo')),
        editor.getByRole('button', { name: '确认上传' }).click(),
      ])
      expect(uploaded.status()).toBe(201)
      await expect(editor).toBeHidden()
      await expect(creation.getByText('已准备：branding-canvas-probe.png，点击“提交申请”后生效')).toBeVisible()
      const logo = creation.getByAltText('横向 LOGO 预览')
      await expect.poll(() => logo.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(0)
      await creation.getByLabel('头像图片文件').setInputFiles({ name: 'branding-avatar-probe.png', mimeType: 'image/png', buffer: Buffer.from(png) })
      const avatar = page.getByRole('dialog', { name: '调整学校头像', exact: true })
      await expect(avatar.getByRole('button', { name: '预览结果' })).toBeEnabled()
      await avatar.getByRole('button', { name: '重置位置和缩放' }).click()
      await expect(avatar.getByRole('button', { name: '预览结果' })).toBeEnabled()
      await avatar.getByRole('button', { name: '预览结果' }).click()
      await expect.poll(() => avatar.getByAltText('上传前的最终图片预览').evaluate((image: HTMLImageElement) => [image.naturalWidth, image.naturalHeight])).toEqual([512, 512])
      await avatar.getByRole('button', { name: '确认上传' }).click()
      await expect(avatar).toBeHidden()
      await expect(creation.getByText('已准备：branding-avatar-probe.png，点击“提交申请”后生效')).toBeVisible()
      expect(await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth)).toBe(false)
      expect(errors).toEqual([])
      console.log(JSON.stringify({ width, ratio: width === 1440 ? 1.8 : 8, draftUpload: 'passed' }))
      // 不提交创建申请；仅使用专用账号的短期图片草稿，按现有生命周期回收。
    } finally { await context.close() }
  }
})
