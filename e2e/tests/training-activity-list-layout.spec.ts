import { expect, test, type APIRequestContext } from '@playwright/test'
import { accounts } from '../fixtures/auth'
import { loadFixtureIds } from '../fixtures/data'

const ids = loadFixtureIds()
const organizationId = `org_${ids.school}`
const headers = { 'X-OI-Organization-ID': organizationId }
async function data(response: Awaited<ReturnType<APIRequestContext['get']>>) {
  const body = await response.json()
  expect(response.ok(), JSON.stringify(body)).toBe(true)
  return body.data
}

for (const format of ['OI', 'IOI', 'ACM'] as const) {
  test(`${format} 题目列表、真实记录和三尺寸排版`, async ({ browser }, testInfo) => {
    test.setTimeout(120_000)
    const coach = await browser.newContext({ storageState: accounts.principal.storageState, extraHTTPHeaders: headers })
    const student = await browser.newContext({ storageState: accounts.campusStudent.storageState, extraHTTPHeaders: headers })
    const created = await data(await coach.request.post('/api/training-sessions', { data: {
      title: `E2E ${format} 列表与记录`, organizationId, startImmediately: true, idempotencyKey: crypto.randomUUID(),
      stage: { name: '第一阶段', durationSeconds: 7200, groups: [
        { clientKey: 'a', name: '基础组', format, members: [{ userId: ids.users.campusStudent, requestedAction: 'DIRECT' }],
          problems: [{ problemId: ids.problem, alias: '很长的组内题目别名用于检查标题省略且不改变真实题目身份' }, { problemId: ids.secondProblem, alias: '边界练习' }] },
        { clientKey: 'b', name: '提高组', format, members: [{ userId: ids.users.personalStudent, requestedAction: 'DIRECT' }],
          problems: [{ problemId: ids.problem, alias: '提高组独立别名' }] },
      ] },
    } }))
    const workspace = await data(await coach.request.get(`/api/training-sessions/${created.id}`))
    const stage = workspace.session.currentRound
    const group = stage.Groups.find((item: any) => item.name === '基础组')
    const problem = stage.Assignments.find((item: any) => item.groupId === group.id && item.orderIndex === 0)
    const url = `/org/${organizationId}/training-sessions/${created.id}`
    const progress = await data(await student.request.get(`/api/training-sessions/${created.id}/peer-progress?stageId=${stage.id}&groupId=${group.id}&pageSize=1&keyword=absent`))
    expect(progress.entries).toHaveLength(0)
    expect(progress.viewerCells).toHaveLength(2)
    expect(progress.total).toBe(1)
    const page = await coach.newPage()
    const errors: string[] = []
    page.on('pageerror', error => errors.push(error.message))
    await page.goto(url)
    const tabs = page.getByRole('tablist', { name: '训练内容' })
    await expect(tabs.getByRole('tab')).toHaveText(['题目列表', '题目', '提交记录', '题解', '附件', '排名'])
    await expect(tabs.getByRole('tab', { name: '题目列表', exact: true })).toHaveAttribute('aria-selected', 'true')
    const list = page.getByRole('table', { name: '训练题目列表' })
    await expect(list.locator('thead th')).toHaveText(['状态', '序号', '来源', '标题'])
    await expect(list.locator('tbody tr').first().locator('td').first()).toHaveText('0 / 1')
    await list.getByRole('button', { name: /很长的组内题目别名/ }).click()
    await expect(tabs.getByRole('tab', { name: '题目', exact: true })).toHaveAttribute('aria-selected', 'true')
    await expect.poll(() => new URL(page.url()).searchParams.get('problem')).toBe(problem.sessionProblemId)
    await expect.poll(() => new URL(page.url()).searchParams.get('tab')).toBe('problems')
    await page.reload()
    await expect(page.getByTestId('activity-problem-reader')).toBeVisible()
    await page.goBack()
    await expect(list).toBeVisible()
    for (const viewport of [{ width: 1440, height: 900 }, { width: 1920, height: 1080 }, { width: 390, height: 844 }]) {
      await page.setViewportSize(viewport)
      await expect(list).toBeVisible()
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true)
      const widths = await list.locator('thead th').evaluateAll(cells => cells.map(cell => cell.getBoundingClientRect().width))
      expect(widths.slice(0, 3)).toEqual([160, 64, 160])
      await page.screenshot({ path: testInfo.outputPath(`${format}-list-${viewport.width}.png`), fullPage: true })
      await tabs.getByRole('tab', { name: '提交记录', exact: true }).click()
      const table = page.getByRole('table', { name: '活动评测记录' })
      await expect(table).toBeVisible()
      await expect(table.getByText('暂无评测记录')).toBeVisible()
      await expect(table.locator('thead th')).toHaveText(['评测 ID', '题目', '学生', '评测结果', '分数', '耗时', '内存', '语言', '提交时间'])
      const geometry = await table.locator('thead th').evaluateAll(cells => cells.map(cell => ({ left: cell.getBoundingClientRect().left, width: cell.getBoundingClientRect().width })))
      await testInfo.attach(`layout-${format}-${viewport.width}`, { body: JSON.stringify({ viewport, columns: geometry, fontSize: await table.evaluate(element => getComputedStyle(element).fontSize), pageOverflow: await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1) }), contentType: 'application/json' })
      expect(geometry.every((cell, index) => index === 0 || cell.left >= geometry[index - 1].left + geometry[index - 1].width - 1)).toBe(true)
      expect(await table.locator('thead').evaluate(element => getComputedStyle(element.querySelector('th')!).backgroundColor)).toBe('rgb(247, 247, 247)')
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true)
      const resetIcon = page.getByRole('button', { name: '重置筛选', exact: true }).locator('svg')
      expect(await resetIcon.evaluate(element => element.getBoundingClientRect().width)).toBe(16)
      if (viewport.width === 390) {
        await expect(page.getByLabel('语言', { exact: true })).toBeHidden()
        await page.getByRole('button', { name: '展开筛选', exact: true }).click()
        await page.getByLabel('语言', { exact: true }).selectOption('cpp17')
        await page.getByRole('button', { name: '收起筛选', exact: true }).click()
        await page.getByRole('button', { name: '展开筛选', exact: true }).click()
        await expect(page.getByLabel('语言', { exact: true })).toHaveValue('cpp17')
        await page.getByRole('button', { name: '重置筛选', exact: true }).click()
        await expect(page.getByLabel('语言', { exact: true })).toHaveValue('')
        await page.getByRole('button', { name: '收起筛选', exact: true }).click()
        const scroll = table.locator('..')
        expect(await scroll.evaluate(element => element.scrollWidth > element.clientWidth)).toBe(true)
        await scroll.evaluate(element => { element.scrollLeft = element.scrollWidth })
        expect(await scroll.evaluate(element => element.scrollLeft)).toBeGreaterThan(0)
        await scroll.evaluate(element => { element.scrollLeft = 0 })
      }
      await page.screenshot({ path: testInfo.outputPath(`${format}-empty-${viewport.width}.png`), fullPage: true })
      await tabs.getByRole('tab', { name: '题目列表', exact: true }).click()
    }
    const submitted = await data(await student.request.post(`/api/training-sessions/${created.id}/submit`, { data: {
      sessionProblemId: problem.sessionProblemId, language: 'cpp17', code: '#include <iostream>\nint main(){int a,b;std::cin>>a>>b;std::cout<<a+b;}',
      idempotencyKey: crypto.randomUUID(),
    } }))
    expect(submitted).toBeTruthy()
    await tabs.getByRole('tab', { name: '提交记录', exact: true }).click()
    const records = page.getByRole('table', { name: '活动评测记录' })
    await expect(records.locator('tbody tr')).toHaveCount(1)
    const avatar = records.locator('[data-size="xs"]').first()
    expect(await avatar.evaluate(element => ({ width: element.getBoundingClientRect().width, height: element.getBoundingClientRect().height }))).toEqual({ width: 24, height: 24 })
    await expect(records.locator('tbody tr td').nth(1)).toContainText('A - 很长的组内题目别名')
    await expect(records.locator('tbody tr td').last()).toHaveText(/\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}/)
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.screenshot({ path: testInfo.outputPath(`${format}-record-1440.png`), fullPage: true })
    await records.getByRole('button', { name: /^#/ }).click()
    await expect(page.getByRole('dialog')).toBeVisible()
    await page.getByRole('dialog').getByRole('button', { name: '关闭对话框', exact: true }).click()
    if (format === 'OI') {
      await tabs.getByRole('tab', { name: '题目', exact: true }).click()
      await page.getByRole('button', { name: '查看提交记录', exact: true }).click()
      await expect(page.getByLabel('题目', { exact: true })).toHaveValue(problem.sessionProblemId)
      const keywords: string[] = []
      page.on('request', request => {
        const requestUrl = new URL(request.url())
        if (requestUrl.pathname.endsWith('/submissions') && requestUrl.searchParams.get('keyword')) keywords.push(requestUrl.searchParams.get('keyword')!)
      })
      await page.getByLabel('学生', { exact: true }).fill('stu')
      await page.waitForTimeout(100)
      await page.getByLabel('学生', { exact: true }).fill('student1')
      await expect.poll(() => keywords).toEqual(['student1'])
      const oldGroupRoute = `**/api/training-sessions/${created.id}/submissions?**`
      let oldRequestArrived = false
      await page.route(oldGroupRoute, async route => {
        const requestUrl = new URL(route.request().url())
        if (requestUrl.searchParams.get('groupId') !== group.id || requestUrl.searchParams.get('keyword') !== '迟到') return route.continue()
        oldRequestArrived = true
        const response = await route.fetch()
        await new Promise(resolve => setTimeout(resolve, 800))
        await route.fulfill({ response })
      })
      await page.getByLabel('学生', { exact: true }).fill('迟到')
      await expect.poll(() => oldRequestArrived).toBe(true)
      await page.getByRole('tablist', { name: '查看分组' }).getByRole('tab', { name: '提高组 · OI', exact: true }).click()
      await expect(page.getByLabel('学生', { exact: true })).toHaveValue('')
      await expect(page.getByLabel('题目', { exact: true })).toHaveValue('')
      await expect(records.getByText('暂无评测记录')).toBeVisible()
      await page.waitForTimeout(1000)
      await expect(records.getByText('暂无评测记录')).toBeVisible()
      await page.unroute(oldGroupRoute)
    }
    const studentPage = await student.newPage()
    studentPage.on('pageerror', error => errors.push(error.message))
    await studentPage.goto(url)
    const studentList = studentPage.getByRole('table', { name: '训练题目列表' })
    await expect(studentList.locator('tbody tr').first().locator('td').first()).toHaveText(/Submitted|Judging/)
    await expect(studentList.locator('tbody tr').nth(1).locator('td').first()).toHaveText('')
    await studentPage.screenshot({ path: testInfo.outputPath(`${format}-student-list.png`), fullPage: true })
    expect(errors).toEqual([])
    await coach.close()
    await student.close()
  })
}

test('进度失败不阻断读题，新聚焦进入题面而刷新不覆盖 Tab 或草稿', async ({ browser }) => {
  const coach = await browser.newContext({ storageState: accounts.principal.storageState, extraHTTPHeaders: headers })
  const student = await browser.newContext({ storageState: accounts.campusStudent.storageState, extraHTTPHeaders: headers })
  const created = await data(await coach.request.post('/api/training-sessions', { data: {
    title: 'E2E 列表进度失败与聚焦', organizationId, startImmediately: true, idempotencyKey: crypto.randomUUID(),
    stage: { name: '第一阶段', durationSeconds: 7200, groups: [{ clientKey: 'a', name: '基础组', format: 'ACM',
      members: [{ userId: ids.users.campusStudent, requestedAction: 'DIRECT' }],
      problems: [{ problemId: ids.problem, alias: '聚焦练习' }] }] },
  } }))
  const workspace = await data(await coach.request.get(`/api/training-sessions/${created.id}`))
  const stage = workspace.session.currentRound
  const group = stage.Groups[0]
  const problem = stage.Assignments[0]
  const page = await student.newPage()
  const progressRoute = `**/api/training-sessions/${created.id}/peer-progress?**`
  await page.route(progressRoute, route => route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ success: false, message: '进度暂不可用' }) }))
  await page.goto(`/org/${organizationId}/training-sessions/${created.id}`)
  const list = page.getByRole('table', { name: '训练题目列表' })
  await expect(list.getByText('状态暂不可用', { exact: true })).toBeVisible()
  await list.getByRole('button', { name: '聚焦练习', exact: true }).click()
  await expect(page.getByTestId('activity-problem-reader')).toBeVisible()
  await page.unroute(progressRoute)
  const tabs = page.getByRole('tablist', { name: '训练内容' })
  await tabs.getByRole('tab', { name: '题目列表', exact: true }).click()
  await data(await coach.request.post(`/api/training-sessions/${created.id}/focus-commands`, { data: {
    type: 'FOCUS_PROBLEM', expectedRevision: workspace.session.statusRevision, stageId: stage.id,
    targetType: 'GROUP', targetId: group.id, sessionProblemId: problem.sessionProblemId,
  } }))
  await expect(tabs.getByRole('tab', { name: '题目', exact: true })).toHaveAttribute('aria-selected', 'true')
  await page.getByRole('button', { name: '提交代码', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '提交 · 聚焦练习' })
  const editor = dialog.getByRole('textbox', { name: '提交源码' })
  await editor.fill('int main(){return 7;}')
  await dialog.getByRole('button', { name: '关闭对话框', exact: true }).click()
  await tabs.getByRole('tab', { name: '题目列表', exact: true }).click()
  await page.getByRole('button', { name: '刷新', exact: true }).click()
  await expect(list).toBeVisible()
  await page.waitForTimeout(16_000)
  await expect(tabs.getByRole('tab', { name: '题目列表', exact: true })).toHaveAttribute('aria-selected', 'true')
  await list.getByRole('button', { name: '聚焦练习', exact: true }).click()
  await page.getByRole('button', { name: '提交代码', exact: true }).click()
  await expect.poll(() => editor.textContent()).toContain('return 7')
  await coach.close()
  await student.close()
})

test('阶段题集更新后列表同步，而普通刷新不重新加载题目内容', async ({ browser }) => {
  const context = await browser.newContext({ storageState: accounts.principal.storageState, extraHTTPHeaders: headers })
  const created = await data(await context.request.post('/api/training-sessions', { data: {
    title: 'E2E 列表题集更新', organizationId, startImmediately: false, idempotencyKey: crypto.randomUUID(),
    stage: { name: '第一阶段', durationSeconds: 7200, groups: [{ clientKey: 'a', name: '基础组', format: 'OI',
      members: [{ userId: ids.users.campusStudent, requestedAction: 'DIRECT' }],
      problems: [{ problemId: ids.problem, alias: '原题目别名' }] }] },
  } }))
  const workspace = await data(await context.request.get(`/api/training-sessions/${created.id}`))
  const stage = workspace.session.Rounds[0]
  const page = await context.newPage()
  let contentReads = 0
  page.on('request', request => { if (new URL(request.url()).pathname.endsWith('/group-content')) contentReads++ })
  await page.goto(`/org/${organizationId}/training-sessions/${created.id}`)
  const list = page.getByRole('table', { name: '训练题目列表' })
  await expect(list.getByRole('button', { name: '原题目别名', exact: true })).toBeVisible()
  const previousReads = contentReads
  await page.waitForTimeout(16_000)
  await expect(list.getByRole('button', { name: '原题目别名', exact: true })).toBeVisible()
  expect(contentReads).toBe(previousReads)
  await data(await context.request.put(`/api/training-sessions/${created.id}/stages/${stage.id}`, { data: {
    expectedRevision: workspace.session.statusRevision, idempotencyKey: crypto.randomUUID(), startImmediately: false,
    stage: { name: stage.name, durationSeconds: stage.timeLimitSeconds, groups: [{
      id: stage.Groups[0].id, clientKey: 'a', name: '基础组', format: 'OI',
      members: [{ userId: ids.users.campusStudent, requestedAction: 'EXISTING' }],
      problems: [{ problemId: ids.problem, alias: '更新后别名' }, { problemId: ids.secondProblem, alias: '新加入题目' }],
    }] },
  } }))
  await page.getByRole('button', { name: '刷新', exact: true }).click()
  await expect(list.getByRole('button', { name: '更新后别名', exact: true })).toBeVisible()
  await expect(list.getByRole('button', { name: '新加入题目', exact: true })).toBeVisible()
  await expect(list.getByRole('button', { name: '原题目别名', exact: true })).toHaveCount(0)
  await context.close()
})

test('真实接口不把待邀请成员计入人数', async ({ browser }) => {
  const context = await browser.newContext({ storageState: accounts.teacher.storageState, extraHTTPHeaders: headers })
  const created = await data(await context.request.post('/api/training-sessions', { data: {
    title: 'E2E 待邀请成员统计', organizationId, startImmediately: false, idempotencyKey: crypto.randomUUID(),
    stage: { name: '第一阶段', durationSeconds: 7200, groups: [{ clientKey: 'a', name: '基础组', format: 'IOI',
      members: [{ userId: ids.users.campusStudent, requestedAction: 'INVITE' }, { userId: ids.users.personalStudent, requestedAction: 'INVITE' }],
      problems: [{ problemId: ids.problem, alias: '待确认练习' }] }] },
  } }))
  const workspace = await data(await context.request.get(`/api/training-sessions/${created.id}`))
  const stage = workspace.session.Rounds[0]
  const progress = await data(await context.request.get(`/api/training-sessions/${created.id}/peer-progress?stageId=${stage.id}&groupId=${stage.Groups[0].id}`))
  expect(progress.total).toBe(0)
  expect(progress.entries.map((entry: any) => entry.user.id)).toEqual([])
  expect(progress.problems[0]).toMatchObject({ currentFullCount: 0, stageNotSubmittedCount: 0 })
  expect(progress.viewerCells).toBeNull()
  await context.close()
})
