import { readFileSync } from 'node:fs'
import { expect, test } from '@playwright/test'

// 凭据仅从隐藏输入后的进程环境读取；不记录登录 trace 或会话。
test.use({ trace: 'off', video: 'off' })
test('校园教师列表与学校信息只读验收，模拟保存冲突保留草稿', async ({ browser, baseURL }) => {
  const password = process.env.SCHOOL_MANAGEMENT_PASSWORD
  test.skip(!password, '需要明确提供校园测试凭据')
  if (!password || !baseURL) throw new Error('缺少候选地址或测试凭据')
  const id = process.env.SCHOOL_MANAGEMENT_ORGANIZATION_ID || '42'
  const login = await fetch(baseURL + '/api/auth/login', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: process.env.SCHOOL_MANAGEMENT_USERNAME || 'teacher1', password }),
  })
  expect(login.status).toBe(200)
  expect((await login.json()).success).toBe(true)
  const session = login.headers.getSetCookie().find(cookie => cookie.startsWith('oi_session='))?.split(';')[0]
  if (!session) throw new Error('未取得校园测试会话')
  const context = await browser.newContext({ baseURL, viewport: { width: 1440, height: 900 } })
  await context.addCookies([{ name: 'oi_session', value: session.slice('oi_session='.length), url: baseURL }])
  const page = await context.newPage()
  const errors: string[] = []
  const failures: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  page.on('response', response => {
    const path = new URL(response.url()).pathname
    if (path.startsWith('/api/') && response.status() >= 500) failures.push(path + ':' + response.status())
  })
  async function addFont() {
    if (!process.env.SCHOOL_FORM_TEST_FONT) return
    const font = readFileSync(process.env.SCHOOL_FORM_TEST_FONT).toString('base64')
    await page.addStyleTag({ content: '@font-face{font-family:"验收字体";src:url(data:font/collection;base64,' + font + ')}body,input,select,button{font-family:"验收字体",sans-serif}' })
    await page.evaluate(() => document.fonts.ready)
  }
  try {
    await page.goto('/org/' + id + '/management?tab=teachers')
    await expect(page.getByRole('heading', { level: 1, name: '学校管理', exact: true })).toBeVisible()
    await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1)
    const search = page.getByRole('textbox', { name: '搜索教师', exact: true })
    await expect(search).toBeVisible()
    await addFont()
    for (const width of [1920, 1440, 1280, 800, 390]) {
      await page.setViewportSize({ width, height: 900 })
      const metrics = await search.evaluate(input => {
        const filter = input.parentElement!.parentElement!
        const boxes = [...filter.querySelectorAll('input,select')].map(node => node.getBoundingClientRect())
        return { tops: boxes.map(box => box.top), overflow: document.documentElement.scrollWidth > innerWidth }
      })
      if (width >= 1280) expect(Math.max(...metrics.tops) - Math.min(...metrics.tops)).toBeLessThan(2)
      expect(metrics.overflow).toBe(false)
      await page.getByRole('button', { name: '添加教师', exact: true }).scrollIntoViewIfNeeded()
    }
    const [filtered] = await Promise.all([
      page.waitForResponse(response => response.url().includes('/members/teachers?') && new URL(response.url()).searchParams.get('role') === 'teacher'),
      page.getByRole('combobox', { name: '身份筛选' }).selectOption('teacher'),
    ])
    expect(filtered.status()).toBe(200)
    await page.getByRole('button', { name: '添加教师', exact: true }).click()
    const add = page.getByRole('dialog', { name: '添加教师', exact: true })
    await expect(add).toBeVisible()
    await add.getByRole('button', { name: '取消', exact: true }).click()
    await expect(add).toBeHidden()
    await page.goto('/org/' + id + '/campus')
    await expect(page.getByRole('button', { name: '编辑学校信息', exact: true })).toBeVisible()
    await addFont()
    for (const width of [1920, 1440, 1280, 800, 390]) {
      await page.setViewportSize({ width, height: 900 })
      await expect(page.locator('main')).toHaveCount(1)
      expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(false)
    }
    // 写请求由浏览器拦截，学校资料不会实际改动。
    await page.route('**/api/organizations/' + id + '/members/campus', async route => {
      if (route.request().method() !== 'PUT') return route.continue()
      await route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ success: false, code: 'SCHOOL_NAME_CONFLICT', message: '已存在同名学校，请使用完整正式名称' }) })
    })
    await page.getByRole('button', { name: '编辑学校信息', exact: true }).click()
    const edit = page.getByRole('dialog', { name: '编辑学校信息', exact: true })
    const name = edit.getByRole('textbox', { name: '学校名称' })
    await name.fill('草稿保留验收，不保存')
    await edit.getByRole('button', { name: '保存修改', exact: true }).click()
    await expect(edit).toBeVisible()
    await expect(name).toHaveValue('草稿保留验收，不保存')
    await expect(page.getByText('已存在同名学校，请使用完整正式名称', { exact: true })).toBeVisible()
    expect(errors).toEqual([])
    expect(failures).toEqual([])
  } finally { await context.close() }
})
