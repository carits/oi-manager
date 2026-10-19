import { expect, test } from '@playwright/test'

test('一本通平台可见、可筛选，并通过认证接口获取公开题面', async ({ browser }) => {
  const username = process.env.CHAT_PROBE_SENDER_USERNAME
  const password = process.env.CHAT_PROBE_SENDER_PASSWORD
  if (!username || !password) throw new Error('需要专用测试账号')
  for (const width of [1440, 390]) {
    const context = await browser.newContext({
      viewport: { width, height: 844 }, baseURL: process.env.E2E_LIVE_BASE_URL,
    })
    try {
      const login = await context.request.post('/api/auth/login', {
        data: { username, password, workspaceMode: 'personal' },
      })
      expect(login.status()).toBe(200)
      const platforms = await context.request.get('/api/oj-fetcher/platforms')
      expect(platforms.status()).toBe(200)
      expect((await platforms.json()).data).toContainEqual({ platform: 'ybt', name: '信奥一本通', supported: true })
      const page = await context.newPage()
      const errors: string[] = []
      page.on('pageerror', error => errors.push(error.message))
      await page.goto('/personal/problems?sourceGroup=external')
      const select = page.getByRole('combobox', { name: '来源平台' })
      await expect(select.locator('option[value="ybt"]')).toHaveText('信奥一本通')
      const [response] = await Promise.all([
        page.waitForResponse(r => r.url().includes('/api/problems?') && new URL(r.url()).searchParams.get('platform') === 'ybt'),
        select.selectOption('ybt'),
      ])
      expect(response.status()).toBe(200)
      await expect(select).toHaveValue('ybt')
      expect(await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth)).toBe(false)
      expect(errors).toEqual([])
      if (width === 1440) {
        const fetched = await context.request.get('/api/oj-fetcher/ybt/1000')
        expect(fetched.status()).toBe(200)
        const body = await fetched.json()
        expect(body.success).toBe(true)
        expect(body.data).toMatchObject({ title: '入门测试题目', timeLimit: 1000, memoryLimit: 32 })
        expect(body.data.description).toContain('求两个整数的和')
        expect(body.data.description).toContain('输入样例')
      }
      console.log(JSON.stringify({ width, ybtPlatform: 'passed', writes: '仅测试账号登录，不创建题目' }))
    } finally { await context.close() }
  }
})
