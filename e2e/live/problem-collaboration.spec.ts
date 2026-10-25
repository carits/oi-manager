import { readFileSync, mkdirSync } from 'node:fs'
import path from 'node:path'
import { chromium, firefox, expect, test } from '@playwright/test'

test.use({ trace: 'off', video: 'off', screenshot: 'off' })
for (const [name, engine] of [['Chromium', chromium], ['Firefox', firefox]] as const) {
  test(`${name} 草稿定向协作、单人用途设置与撤权`, async ({ baseURL }) => {
    test.setTimeout(180_000)
    if (baseURL !== 'http://127.0.0.1:3100') throw new Error('此写入验收只能连接隔离测试 Web')
    const directory = path.resolve('apps/server/test-results/collaboration-browser')
    const fixture = JSON.parse(readFileSync(path.join(directory, 'fixture.json'), 'utf8'))
    const scenario = fixture.scenarios.find((item: { browser: string }) => item.browser === name)
    const browser = await engine.launch({ headless: true })
    const errors: string[] = []
    const failures: string[] = []
    try {
      const contexts = []
      for (const account of fixture.accounts) {
        const context = await browser.newContext({ baseURL })
        context.setDefaultTimeout(12_000)
        const login = await context.request.post('/api/auth/login', { data: { username: account.username, password: fixture.password } })
        expect(login.status()).toBe(200)
        contexts.push(context)
      }
      const [owner, contributor, outsider] = contexts
      const grantsResponse = await owner.request.get(`/api/problems/${scenario.problemId}/contributor-grants`)
      expect(grantsResponse.status()).toBe(200)
      for (const grant of (await grantsResponse.json()).data) if (grant.status === 'active') {
        const revoked = await owner.request.post(`/api/problems/${scenario.problemId}/contributor-grants/${grant.id}/revoke`, { data: { revision: grant.revision, reason: '隔离浏览器重跑前撤销本测试授权' } })
        expect(revoked.status()).toBe(200)
      }
      const route = `/personal/problems/${scenario.problemId}?tab=collaboration`
      expect((await outsider.request.get(`/api/problems/${scenario.problemId}`)).status()).toBe(404)
      const page = await owner.newPage()
      page.on('pageerror', error => errors.push(error.name))
      page.on('response', response => { if (response.url().includes('/api/') && response.status() >= 500) failures.push(new URL(response.url()).pathname) })
      await page.goto(`/platform-admin/problems/${scenario.problemId}?tab=collaboration`)
      const grants = page.getByRole('region', { name: '定向协作授权' })
      await expect(grants).toBeVisible()
      await grants.getByLabel('用户名', { exact: true }).fill(fixture.accounts[1].username)
      await grants.getByRole('button', { name: '查找账号', exact: true }).click()
      await grants.getByRole('button', { name: '确认授权', exact: true }).click()
      await expect(grants.getByText(`@${fixture.accounts[1].username}`, { exact: false }).last()).toBeVisible()
      const collab = await contributor.newPage()
      collab.on('pageerror', error => errors.push(error.name))
      collab.on('response', response => { if (response.url().includes('/api/') && response.status() >= 500) failures.push(new URL(response.url()).pathname) })
      await collab.goto(route)
      await expect(collab.getByRole('heading', { name: '评测资产协作' })).toBeVisible()
      await expect(collab.getByRole('button', { name: '新增评测程序', exact: true })).toBeVisible()
      await expect(collab.getByRole('button', { name: '编辑题目', exact: true })).toHaveCount(0)
      for (const width of [1440, 800, 390]) {
        await collab.setViewportSize({ width, height: 900 })
        expect(await collab.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth)).toBe(false)
        mkdirSync(path.join(directory, 'screenshots'), { recursive: true })
        await collab.screenshot({ path: path.join(directory, 'screenshots', `${name}-draft-${width}.png`), fullPage: true })
      }
      await collab.setViewportSize({ width: 1440, height: 900 })
      await collab.goto(`/personal/problem-lists/${scenario.listId}`)
      const uses = collab.getByRole('region', { name: '学习用途', exact: true }).first()
      await uses.getByRole('button', { name: '学习用途', exact: true }).click()
      await uses.getByRole('button', { name: '设置学习用途', exact: true }).click()
      const dialog = collab.getByRole('dialog', { name: '设置学习用途', exact: true })
      await expect(dialog).toBeVisible()
      await dialog.getByLabel('标签', { exact: true }).selectOption(String(fixture.tagId))
      await dialog.getByLabel('训练目标', { exact: true }).fill('巩固整数求和与输入输出')
      await dialog.getByRole('button', { name: '保存教学设置', exact: true }).click()
      await expect(uses.getByText('教师设置', { exact: true }).first()).toBeVisible()
      await expect(uses.locator('ul').getByText('巩固整数求和与输入输出', { exact: true })).toBeVisible()
      for (const width of [1440, 800, 390]) {
        await collab.setViewportSize({ width, height: 900 })
        expect(await collab.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth)).toBe(false)
        await collab.screenshot({ path: path.join(directory, 'screenshots', `${name}-teaching-${width}.png`), fullPage: true })
      }
      await uses.locator('summary').click()
      await uses.getByRole('button', { name: '移除用途', exact: true }).click()
      await expect(uses.getByText('尚未设置学习用途', { exact: true })).toBeVisible()
      await collab.goto(`/personal/training-sessions/${scenario.sessionId}`)
      const trainingUses = collab.getByRole('region', { name: '学习用途', exact: true }).first()
      await trainingUses.getByRole('button', { name: '学习用途', exact: true }).click()
      await trainingUses.getByRole('button', { name: '设置学习用途', exact: true }).click()
      const trainingDialog = collab.getByRole('dialog', { name: '设置学习用途', exact: true })
      await trainingDialog.getByLabel('标签', { exact: true }).selectOption(String(fixture.tagId))
      await trainingDialog.getByLabel('训练目标', { exact: true }).fill('复习当前训练阶段的整数求和')
      await trainingDialog.getByRole('button', { name: '保存教学设置', exact: true }).click()
      await expect(trainingUses.getByText('教师设置', { exact: true }).first()).toBeVisible()
      for (const width of [1440, 800, 390]) {
        await collab.setViewportSize({ width, height: 900 })
        expect(await collab.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth)).toBe(false)
        await collab.screenshot({ path: path.join(directory, 'screenshots', `${name}-training-${width}.png`), fullPage: true })
      }
      await trainingUses.locator('summary').click()
      await trainingUses.getByRole('button', { name: '移除用途', exact: true }).click()
      await expect(trainingUses.getByText('尚未设置学习用途', { exact: true })).toBeVisible()
      const programBody = { name: `浏览器贡献标程-${Date.now()}`, kind: 'standard', language: 'cpp17', protocol: 'oj.standard/v1', source: '#include <iostream>\nint main(){int a,b;std::cin>>a>>b;std::cout<<a+b;}', fixtures: [{ name: '求和', stdin: '2 3\n', expectedStdout: '5' }] }
      const program = await contributor.request.post(`/api/problems/${scenario.problemId}/judge-programs`, { data: programBody })
      expect(program.status(), await program.text()).toBe(201)
      const duplicate = await contributor.request.post(`/api/problems/${scenario.problemId}/judge-programs`, { data: programBody })
      expect(duplicate.status()).toBe(409)
      expect((await duplicate.json()).code).toBe('PROGRAM_NAME_CONFLICT')
      const versionId = (await program.json()).data.version.id
      await collab.goto('/personal/contributions')
      await expect(collab.getByText('程序贡献', { exact: true }).first()).toBeVisible()
      for (const width of [1440, 800, 390]) {
        await collab.setViewportSize({ width, height: 900 })
        expect(await collab.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth)).toBe(false)
        await collab.screenshot({ path: path.join(directory, 'screenshots', `${name}-program-tasks-${width}.png`), fullPage: true })
      }
      await collab.getByRole('button', { name: `查看任务 P-${versionId}`, exact: true }).click()
      let taskDialog = collab.getByRole('dialog', { name: `贡献任务 P-${versionId}`, exact: true })
      await expect(taskDialog.getByText('尚无奖励记录', { exact: true })).toBeVisible()
      await taskDialog.getByText(/^本人提交的程序 · C\+\+17/).click()
      await expect(taskDialog.locator('pre').getByText(/int main/)).toBeVisible()
      await taskDialog.getByRole('button', { name: '关闭对话框', exact: true }).click()
      await grants.getByRole('button', { name: '撤销授权', exact: true }).click()
      await collab.getByRole('button', { name: '刷新任务', exact: true }).click()
      await expect(collab.getByText('题目当前不可访问', { exact: true }).first()).toBeVisible()
      await collab.getByRole('button', { name: `查看任务 P-${versionId}`, exact: true }).click()
      taskDialog = collab.getByRole('dialog', { name: `贡献任务 P-${versionId}`, exact: true })
      await taskDialog.getByText(/^本人提交的程序 · C\+\+17/).click()
      await expect(taskDialog.locator('pre').getByText(/int main/)).toBeVisible()
      await expect.poll(async () => (await contributor.request.get(`/api/problems/${scenario.problemId}`)).status()).toBe(404)
      expect((await outsider.request.get(`/api/problems/${scenario.problemId}`)).status()).toBe(404)
      expect(errors).toEqual([])
      expect(failures).toEqual([])
    } finally { await browser.close() }
  })
}
