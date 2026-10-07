import { expect, test } from '@playwright/test'
import { accounts } from '../fixtures/auth'
import { loadFixtureIds } from '../fixtures/data'

const ids = loadFixtureIds()
const organizationId = `org_${ids.school}`

for (const width of [1440, 390]) {
  test(`比赛列表、矩阵、来源与历史导航 ${width}px`, async ({ browser }, testInfo) => {
    const manager = await browser.newContext({
      storageState: accounts.principal.storageState,
      extraHTTPHeaders: { 'X-OI-Organization-ID': organizationId },
      viewport: { width, height: width === 390 ? 844 : 900 },
    })
    const makeContest = async (visible: boolean) => {
      const created = await manager.request.post(`/api/teams/${ids.team}/contests`, { data: {
        title: `阅读导航 ${width} ${visible}`, type: 'contest', format: 'icpc',
        startTime: new Date(Date.now() + 300000).toISOString(),
        endTime: new Date(Date.now() + 3900000).toISOString(),
        problemIdVisible: visible, solutionVisible: false,
        participants: [{ userId: ids.users.campusStudent, requestedAction: 'DIRECT' }],
      } })
      expect(created.ok(), await created.text()).toBe(true)
      const id = (await created.json()).data.id
      const problemIds: string[] = []
      for (const problemId of [ids.problem, ids.secondProblem, ids.thirdProblem]) {
        const added = await manager.request.post(`/api/contests/${id}/problems`, { data: { problemId, points: 100 } })
        expect(added.ok(), await added.text()).toBe(true)
        problemIds.push((await added.json()).data.id)
      }
      const started = await manager.request.post(`/api/contests/${id}/start`)
      expect(started.ok(), await started.text()).toBe(true)
      return { id, problemIds }
    }
    const visible = await makeContest(true)
    const hidden = await makeContest(false)
    const page = await manager.newPage()
    const errors: string[] = []
    page.on('pageerror', error => errors.push(error.message))
    const base = `/org/${organizationId}/contests/${visible.id}`
    await page.goto(base)
    const tabs = page.getByRole('tablist', { name: '比赛内容' })
    await expect(tabs.getByRole('tab')).toHaveText(['题目列表', '题目', '提交记录', '题解', '附件', '排名'])
    await expect(tabs.getByRole('tab', { name: '题目列表', exact: true })).toHaveAttribute('aria-selected', 'true')
    const table = page.getByRole('table').first()
    await expect(table.getByRole('columnheader')).toHaveText(['状态', '序号', '来源', '标题'])
    const bRow = table.getByRole('row').nth(2)
    const sourceTitle = await bRow.getByRole('button').innerText()
    await bRow.getByRole('button').click()
    await expect(page).toHaveURL(new RegExp(`tab=problems&problem=${visible.problemIds[1]}`))
    const reader = page.getByTestId('activity-problem-reader')
    await expect(reader.locator('h3')).toContainText('B -')
    const nav = page.getByRole('navigation', { name: '题目列表', exact: true })
    await expect(nav.getByRole('button')).toHaveText(['A', 'B', 'C'])
    await nav.getByRole('button', { name: /^C -/ }).click()
    await expect(page).toHaveURL(new RegExp(`problem=${visible.problemIds[2]}`))
    await expect(reader.locator('h3')).toContainText('C -')
    await page.goBack()
    await expect(reader.locator('h3')).toContainText('B -')
    await page.reload()
    await expect(reader.locator('h3')).toContainText('B -')
    let overviewUnavailable = true
    await page.route(`**/contests/${visible.id}/overview`, async route => {
      if (overviewUnavailable) await route.fulfill({ status: 503, json: { success: false, message: '测试读取失败' } })
      else await route.continue()
    })
    await page.reload()
    const retry = page.getByRole('button', { name: /重试/ }).first()
    await expect(retry).toBeVisible()
    overviewUnavailable = false
    await retry.click()
    await expect(reader.locator('h3')).toContainText('B -')
    await page.unroute(`**/contests/${visible.id}/overview`)

    const source = reader.getByRole('link', { name: /^Carits / })
    await expect(source).toHaveAttribute('href', `/org/${organizationId}/problems/${ids.secondProblem}`)
    const opened = page.waitForEvent('popup')
    await source.click()
    const popup = await opened
    await popup.waitForLoadState('domcontentloaded')
    expect(popup.url()).toContain(`/problems/${ids.secondProblem}`)
    await expect(popup.getByRole('heading').filter({ hasText: sourceTitle }).first()).toBeVisible()
    await expect(popup.getByText('题目不存在', { exact: true })).toHaveCount(0)
    await popup.close()
    await page.goBack()
    await expect(tabs.getByRole('tab', { name: '题目列表', exact: true })).toHaveAttribute('aria-selected', 'true')
    await expect(table).toBeVisible()
    await page.goForward()
    await expect(reader.locator('h3')).toContainText('B -')

    // 只放大已授权响应来验收矩阵容量，不向数据库写入虚构题目。
    await page.route(`**/contests/${visible.id}/overview`, async route => {
      const response = await route.fetch()
      const body = await response.json()
      const originals = body.data.problems
      body.data.problems = Array.from({ length: 28 }, (_, orderIndex) => ({
        ...originals[orderIndex % 3], orderIndex,
        id: orderIndex < 3 ? originals[orderIndex].id : `layout-${orderIndex}`,
      }))
      await route.fulfill({ response, json: body })
    })
    await page.reload()
    await expect(nav.getByRole('button')).toHaveCount(28)
    await expect(nav.getByRole('button').nth(26)).toHaveText('AA')
    const rows = await nav.getByRole('button').evaluateAll(buttons =>
      new Set(buttons.map(button => Math.round(button.getBoundingClientRect().y))).size,
    )
    expect(rows).toBeLessThan(20)
    const identities = await nav.getByRole('button').allTextContents()
    expect(identities.every(value => /^[A-Z]+$/.test(value.trim()))).toBe(true)
    const backgrounds = await reader.evaluate(element => [
      getComputedStyle(element.querySelector('header')!).backgroundColor,
      getComputedStyle(element.querySelector('dl')!).backgroundColor,
      getComputedStyle(element.querySelector('.markdown-content')!.parentElement!).backgroundColor,
    ])
    expect(backgrounds[0]).not.toBe(backgrounds[1])
    expect(backgrounds[1]).not.toBe(backgrounds[2])
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
    await page.screenshot({ path: testInfo.outputPath(`matrix-${width}.png`), fullPage: true })

    const student = await browser.newContext({
      storageState: accounts.campusStudent.storageState,
      extraHTTPHeaders: { 'X-OI-Organization-ID': organizationId },
      viewport: { width, height: width === 390 ? 844 : 900 },
    })
    const participant = await student.newPage()
    participant.on('pageerror', error => errors.push(error.message))
    await participant.goto(`/org/${organizationId}/contests/${visible.id}`)
    await expect(participant.getByRole('columnheader')).toHaveText(['状态', '序号', '来源', '标题'])
    await expect(participant.getByRole('table').getByRole('link', { name: /^Carits / })).toHaveCount(0)
    await participant.getByRole('row').nth(1).getByRole('button').click()
    const visibleReader = participant.getByTestId('activity-problem-reader')
    await expect(visibleReader).toContainText('Carits')
    await expect(visibleReader.getByRole('link', { name: /^Carits / })).toHaveCount(0)
    await participant.goto(`/org/${organizationId}/contests/${hidden.id}`)
    await expect(participant.getByRole('columnheader')).toHaveText(['状态', '序号', '标题'])
    await participant.getByRole('row').nth(1).getByRole('button').click()
    const hiddenReader = participant.getByTestId('activity-problem-reader')
    await expect(hiddenReader).toBeVisible()
    await expect(hiddenReader.getByRole('link')).toHaveCount(0)
    await expect(hiddenReader).not.toContainText('Carits')
    await expect(hiddenReader.getByRole('combobox', { name: '题面版本', exact: true })).toHaveCount(0)
    await expect(participant.getByRole('button', { name: '▶ 提交代码', exact: true })).toBeVisible()
    expect(errors).toEqual([])
    await student.close()
    await manager.close()
  })
}
