import { expect, test } from '@playwright/test'

test('长页面滚动后顶栏保持可见，窄屏仍能打开导航', async ({ browser }) => {
  const username = process.env.CHAT_PROBE_SENDER_USERNAME
  const password = process.env.CHAT_PROBE_SENDER_PASSWORD
  if (!username || !password) throw new Error('需要专用探针账号')
  for (const viewport of [{ width: 1440, height: 900 }, { width: 800, height: 900 }, { width: 390, height: 844 }]) {
    const context = await browser.newContext({ viewport, baseURL: process.env.E2E_LIVE_BASE_URL })
    try {
      const login = await context.request.post('/api/auth/login', { data: { username, password, workspaceMode: 'personal' } })
      expect(login.status()).toBe(200)
      const page = await context.newPage()
      const errors: string[] = []
      page.on('pageerror', error => errors.push(error.message))
      await page.goto('/personal')
      const header = page.locator('[data-app-header]')
      await expect(header).toBeVisible()
      await expect(page.locator('[data-navigation-mode]')).not.toHaveAttribute('data-navigation-mode', 'pending')
      // 保证任意探针账号都具有长页面，不创建或修改业务数据。
      await page.locator('[data-app-content]').evaluate(element => { element.style.minHeight = '3000px' })
      const before = await header.boundingBox()
      expect(before?.y).toBe(0)
      const main = await page.locator('[data-app-content]').boundingBox()
      expect(main!.y).toBeGreaterThanOrEqual(before!.height)
      await page.mouse.move(viewport.width - 20, viewport.height - 50)
      await page.mouse.wheel(0, 1200)
      await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(500)
      await expect.poll(async () => (await header.boundingBox())?.y).toBe(0)
      expect(await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth)).toBe(false)
      await page.locator('#app-navigation-toggle').click()
      if (viewport.width < 1100) {
        await expect(page.locator('[data-navigation-mode]')).toHaveAttribute('data-navigation-mode', 'drawer')
        await expect(page.locator('#app-sidebar')).toBeVisible()
        await page.keyboard.press('Escape')
        await expect(page.locator('#app-navigation-toggle')).toBeFocused()
        await expect.poll(async () => (await header.boundingBox())?.y).toBe(0)
      } else {
        await expect(page.locator('[data-navigation-mode]')).toHaveAttribute('data-navigation-mode', 'collapsed')
        await expect(page.locator('#app-sidebar')).toHaveCSS('width', '0px')
      }
      expect(errors).toEqual([])
      console.log(JSON.stringify({ viewport, scrollTop: await page.evaluate(() => window.scrollY), headerTop: (await header.boundingBox())?.y }))
    } finally {
      await context.close()
    }
  }
})
