import { expect, test } from '@playwright/test'

test('登录下方显示同级注册入口，学校入口仍进入学校注册', async ({ browser }) => {
  for (const width of [1440, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 844 }, baseURL: process.env.E2E_LIVE_BASE_URL })
    try {
      const page = await context.newPage()
      const errors: string[] = []
      page.on('pageerror', error => errors.push(error.message))
      await page.goto('/')
      await expect(page).toHaveURL(/\/login$/)
      const login = page.getByRole('button', { name: '登录', exact: true })
      const register = page.getByRole('link', { name: '注册', exact: true })
      await expect(register).toHaveAttribute('href', '/register')
      const loginBox = await login.boundingBox()
      const registerBox = await register.boundingBox()
      expect(Boolean(loginBox && registerBox && registerBox.y >= loginBox.y + loginBox.height && Math.abs(registerBox.width - loginBox.width) < 2)).toBe(true)
      const appearance = (element: HTMLElement) => {
        const css = getComputedStyle(element)
        return [css.backgroundColor, css.color, css.fontSize, css.minHeight]
      }
      expect(await register.evaluate(appearance)).toEqual(await login.evaluate(appearance))
      await register.focus()
      await page.keyboard.press('Enter')
      await expect(page).toHaveURL(/\/register$/)
      await expect(page.getByRole('heading', { name: '创建平台账号', exact: true })).toBeVisible()
      await expect(page.getByRole('textbox', { name: '用户名', exact: true })).toBeVisible()
      await expect(page.getByLabel('个人邀请码', { exact: true })).toHaveCount(0)
      await expect(page.getByAltText('图形验证码，请输入图片中的字符')).toBeVisible()
      await expect(page.getByRole('button', { name: '注册', exact: true })).toBeEnabled()
      await page.getByRole('link', { name: '直接登录' }).click()
      await expect(register).toBeVisible()
      const slug = process.env.E2E_LIVE_SCHOOL_SLUG || 'csyz'
      await page.goto('/' + encodeURIComponent(slug))
      await page.getByRole('link', { name: '注册', exact: true }).click()
      await expect(page).toHaveURL(new RegExp('/' + slug + '/register$'))
      await expect(page.getByRole('heading', { name: '注册并加入学校', exact: true })).toBeVisible()
      expect(await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth)).toBe(false)
      expect(errors).toEqual([])
      console.log(JSON.stringify({ width, registrationEntry: 'passed' }))
    } finally { await context.close() }
  }
})
