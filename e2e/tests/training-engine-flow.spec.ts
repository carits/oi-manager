import { expect, test, type APIRequestContext } from '@playwright/test'
import { accounts } from '../fixtures/auth'
import { loadFixtureIds } from '../fixtures/data'
import { assertAccessibleState } from '../support/page-audit'

const ids = loadFixtureIds()
const organizationId = `${ids.school}`
const organizationHeaders = { 'X-OI-Organization-ID': organizationId }

type Format = 'OI' | 'IOI' | 'ACM'

async function apiData(response: Awaited<ReturnType<APIRequestContext['get']>>) {
  const body = await response.json()
  expect(response.ok(), JSON.stringify(body)).toBe(true)
  return body.data
}

async function workspace(request: APIRequestContext, sessionId: string) {
  return apiData(await request.get(`/api/training-sessions/${sessionId}`))
}

function group(name: string, format: Format, userIds: number[], problemIds: number[]) {
  return {
    clientKey: name.toLowerCase().replaceAll(' ', '-'),
    name,
    format,
    members: userIds.map(userId => ({ userId: String(userId), requestedAction: 'DIRECT' as const })),
    problems: problemIds.map((problemId, index) => ({ problemId: String(problemId), alias: index === 0 ? '热身' : null })),
  }
}

async function createSession(
  request: APIRequestContext,
  title: string,
  groups = [group('第 1 组', 'OI', [ids.users.campusStudent], [ids.problem])],
  startImmediately = true,
) {
  const created = await apiData(await request.post('/api/training-sessions', {
    data: {
      title,
      organizationId,
      stage: {
        name: '第一阶段',
        durationSeconds: 60 * 60,
        groups,
      },
      startImmediately,
      idempotencyKey: crypto.randomUUID(),
    },
  }))
  return workspace(request, created.id)
}

test.describe('Training stage container @smoke', () => {
  test('创建页和后续阶段共用完整阶段编辑器，不发送旧全局字段', async ({ browser }) => {
    const context = await browser.newContext({ storageState: accounts.principal.storageState, extraHTTPHeaders: organizationHeaders })
    const page = await context.newPage()
    let candidateRequestCount = 0
    page.on('request', request => {
      if (request.method() === 'POST' && new URL(request.url()).pathname === '/api/training-sessions/participant-candidates') candidateRequestCount++
    })
    await page.goto(`/org/${organizationId}/training-sessions`)
    await page.locator('header').getByRole('button', { name: '布置训练' }).click()
    const dialog = page.getByRole('dialog', { name: '创建训练' })
    await assertAccessibleState(page)
    await expect(dialog.getByText('训练模板')).toHaveCount(0)
    await expect(dialog.getByText('训练总时间')).toHaveCount(0)
    await page.waitForTimeout(750)
    expect(candidateRequestCount).toBe(0)
    await expect(dialog.getByLabel('组名')).toHaveValue('第 1 组')
    await expect(dialog.getByText('本组还没有学生。').first()).toBeVisible()
    await dialog.getByRole('button', { name: '管理学生' }).click()
    await expect(dialog.getByText('输入姓名或用户名后显示匹配学生。')).toBeVisible()
    const teamCard = dialog.getByRole('button', { name: /E2E Training Team.*加入第 1 组/ })
    await expect(teamCard).toBeVisible()
    await teamCard.click()
    await expect.poll(() => candidateRequestCount).toBe(1)
    await expect(dialog.getByText('2 人拟加入').first()).toBeVisible()
    await expect(dialog.getByText('第 1 组学生')).toBeVisible()
    const selectedStudent = dialog.getByLabel('选择E2E Campus Student').locator('..')
    await expect(selectedStudent.getByText('@student1', { exact: false })).toBeVisible()
    const selectedAvatar = selectedStudent.locator('[data-size="sm"]')
    await expect.poll(async () => selectedAvatar.evaluate(element => { const box = element.getBoundingClientRect(); return { width: box.width, height: box.height } })).toEqual({ width: 32, height: 32 })
    await dialog.getByLabel('搜索学生').fill('E2E Campus')
    await expect.poll(() => candidateRequestCount).toBe(2)
    await expect(dialog.getByText('正在搜索学生…')).toHaveCount(0)
    await expect(dialog.getByRole('button', { name: '已在本组' }).first()).toBeDisabled()
    await expect(dialog.getByLabel('时长（分钟）')).toBeVisible()
    await dialog.getByLabel('训练名称').fill('E2E 阶段容器创建')

    const editor = dialog.getByTestId('problem-list-editor')
    await editor.getByRole('button', { name: '＋ 添加一道题目', exact: true }).click()
    await editor.getByLabel('第 1 题平台', { exact: true }).selectOption('carits')
    const resolved = page.waitForResponse(response => new URL(response.url()).pathname === '/api/problem-selection/resolve')
    await editor.getByRole('textbox', { name: '第 1 题题号', exact: true }).fill('E2E-1000')
    await expect((await resolved).ok()).toBe(true)
    await expect(editor.getByText('carits · E2E-1000')).toBeVisible()
    await expect(dialog.getByText('1 道不同题目')).toBeVisible()
    await expect(dialog.getByText('请完成当前组中尚未解析的题目。')).toHaveCount(0)

    const createRequest = page.waitForRequest(request => request.method() === 'POST' && new URL(request.url()).pathname === '/api/training-sessions').catch(async error => {
      const alerts = await page.getByRole('alert').allInnerTexts()
      throw new Error(error.message + '; 页面提示：' + alerts.join('；') + '; 表单：' + (await dialog.innerText()).slice(-800))
    })
    await dialog.getByRole('button', { name: '保存并开始' }).click()
    const body = (await createRequest).postDataJSON()
    expect(body).not.toHaveProperty('sessionType')
    expect(body).not.toHaveProperty('totalDurationSeconds')
    expect(body).not.toHaveProperty('scheduledStartAt')
    expect(body).toMatchObject({
      organizationId,
      startImmediately: true,
      stage: {
        name: '第 1 阶段',
        durationSeconds: 3600,
        groups: [expect.objectContaining({ name: '第 1 组', format: 'OI', members: expect.arrayContaining([expect.objectContaining({ userId: String(ids.users.campusStudent) })]) })],
      },
    })
    expect(body.stage.groups).toHaveLength(1)
    expect(body.stage.groups[0].members).toHaveLength(2)
    expect(JSON.stringify(body)).not.toContain('全班')
    await expect(page).toHaveURL(/\/training-sessions\/[^/?]+(?:\?.*)?$/)
    await page.getByRole('button', { name: '添加阶段' }).click()
    const laterDialog = page.getByRole('dialog', { name: '添加阶段' })
    await expect(laterDialog.getByText('已沿用“第 1 阶段”的设置，可直接调整。')).toBeVisible()
    await expect(laterDialog.getByLabel('组名')).toHaveValue('第 1 组')
    await expect(laterDialog.getByText('2 人拟加入').first()).toBeVisible()
    await laterDialog.getByRole('button', { name: '管理学生' }).click()
    await expect(laterDialog.getByText('输入姓名或用户名后显示匹配学生。')).toBeVisible()
    await expect(laterDialog.getByRole('button', { name: '保存并开始' })).toHaveCount(0)
    await laterDialog.getByRole('button', { name: '取消' }).click()
    await context.close()
  })

  test('不同分组拥有独立赛制和题目，学生只看到本组内容', async ({ browser }) => {
    const coach = await browser.newContext({ storageState: accounts.principal.storageState, extraHTTPHeaders: organizationHeaders })
    const firstStudent = await browser.newContext({ storageState: accounts.campusStudent.storageState, extraHTTPHeaders: organizationHeaders })
    const secondStudent = await browser.newContext({ storageState: accounts.personalStudent.storageState, extraHTTPHeaders: organizationHeaders })
    const basicGroup = group('基础组', 'OI', [ids.users.campusStudent], [ids.problem])
    basicGroup.problems[0].alias = '基础热身'
    const advancedGroup = group('提高组', 'IOI', [ids.users.personalStudent], [ids.problem, ids.secondProblem])
    advancedGroup.problems[0].alias = '提高热身'
    const session = await createSession(coach.request, 'E2E 分组独立配置', [basicGroup, advancedGroup])
    const groupNames = new Map(session.session.currentRound.Groups.map((item: any) => [item.id, item.name]))
    expect(session.session.currentRound.Assignments
      .filter((item: any) => String(item.SessionProblem.Problem.id) === String(ids.problem))
      .map((item: any) => [groupNames.get(item.groupId), item.alias])
      .sort()).toEqual([['基础组', '基础热身'], ['提高组', '提高热身']])

    const [firstWorkspace, secondWorkspace] = await Promise.all([
      workspace(firstStudent.request, session.session.id),
      workspace(secondStudent.request, session.session.id),
    ])
    expect(firstWorkspace.effectiveProblems.map((item: any) => item.Problem.id)).toEqual([String(ids.problem)])
    expect(secondWorkspace.effectiveProblems.map((item: any) => item.Problem.id)).toEqual([String(ids.problem), String(ids.secondProblem)])
    expect(firstWorkspace.session.currentRound.Groups[0].format).toBe('OI')
    expect(secondWorkspace.session.currentRound.Groups[0].format).toBe('IOI')
    expect(firstWorkspace.session.currentRound.Groups).toHaveLength(1)
    expect(secondWorkspace.session.currentRound.Groups).toHaveLength(1)

    const deniedGroupId = secondWorkspace.session.currentRound.Groups[0].id
    const denied = await firstStudent.request.get(`/api/training-sessions/${session.session.id}/peer-progress?stageId=${session.session.currentRound.id}&groupId=${deniedGroupId}`)
    expect(denied.status()).toBe(403)
    await coach.close()
    await firstStudent.close()
    await secondStudent.close()
  })


  test('教师通过分组标签统一切换题目内容和组内排名，单组不显示多余标签', async ({ browser }) => {
    const coach = await browser.newContext({ storageState: accounts.principal.storageState, extraHTTPHeaders: organizationHeaders })
    const basicGroup = group('基础组', 'OI', [ids.users.campusStudent], [ids.problem])
    basicGroup.problems[0].alias = '基础热身'
    const advancedGroup = group('提高组', 'IOI', [ids.users.personalStudent], [ids.problem])
    advancedGroup.problems[0].alias = '提高挑战'
    const session = await createSession(coach.request, 'E2E 分组标签查看', [basicGroup, advancedGroup])
    const advancedGroupId = session.session.currentRound.Groups.find((item: any) => item.name === '提高组')?.id
    expect(advancedGroupId).toBeTruthy()

    const page = await coach.newPage()
    await page.goto(`/org/${organizationId}/training-sessions/${session.session.id}`)
    await page.getByRole('tablist', { name: '训练内容' }).getByRole('tab', { name: '题目', exact: true }).click()
    const groupTabs = page.getByRole('tablist', { name: '查看分组' })
    const contentTabs = page.getByRole('tablist', { name: '训练内容' })
    await expect(groupTabs).toBeVisible()
    await expect(groupTabs.getByRole('tab')).toHaveCount(2)
    await expect(contentTabs.getByRole('tab')).toHaveText(['题目列表', '题目', '提交记录', '题解', '附件', '排名'])
    await expect(groupTabs.getByRole('tab', { name: '基础组 · OI' })).toHaveAttribute('aria-selected', 'true')
    await expect(page.getByRole('heading', { name: 'A - 基础热身' })).toBeVisible()
    await expect(page.getByText('Read two integers and print their sum.')).toBeVisible()
    await contentTabs.getByRole('tab', { name: '题解' }).click()
    await expect(page.getByText('Read, add, and print.')).toBeVisible()
    await expect(page.getByText('A · 基础热身', { exact: true })).toBeVisible()
    await contentTabs.getByRole('tab', { name: '题目', exact: true }).click()

    await groupTabs.getByRole('tab', { name: '提高组 · IOI' }).click()
    await expect(groupTabs.getByRole('tab', { name: '提高组 · IOI' })).toHaveAttribute('aria-selected', 'true')
    await expect.poll(() => new URL(page.url()).searchParams.get('group')).toBe(advancedGroupId)
    await expect(page.getByText('正在查看：第一阶段 / 提高组 / IOI')).toBeVisible()
    await expect(page.getByRole('heading', { name: 'A - 提高挑战' })).toBeVisible()
    await groupTabs.getByRole('tab', { name: '基础组 · OI' }).click()
    await expect(page.getByRole('heading', { name: 'A - 基础热身' })).toBeVisible()
    await groupTabs.getByRole('tab', { name: '提高组 · IOI' }).click()
    await expect(page.getByRole('heading', { name: 'A - 提高挑战' })).toBeVisible()
    await expect.poll(() => new URL(page.url()).searchParams.get('group')).toBe(advancedGroupId)
    await page.goBack()
    await expect(page.getByRole('heading', { name: 'A - 基础热身' })).toBeVisible()
    await page.goForward()
    await expect(page.getByRole('heading', { name: 'A - 提高挑战' })).toBeVisible()
    await page.reload()
    await expect(page.getByRole('heading', { name: 'A - 提高挑战' })).toBeVisible()
    await expect.poll(() => new URL(page.url()).searchParams.get('group')).toBe(advancedGroupId)

    await contentTabs.getByRole('tab', { name: '提交记录' }).click()
    await expect(page.getByRole('search', { name: '训练评测记录筛选' })).toBeVisible()
    await expect(page.getByRole('option', { name: 'A - 提高挑战' })).toBeAttached()

    await contentTabs.getByRole('tab', { name: '题解' }).click()
    await expect(page.getByText('A · 提高挑战', { exact: true })).toBeVisible()
    await expect(page.getByText('Read, add, and print.')).toBeVisible()

    await contentTabs.getByRole('tab', { name: '附件' }).click()
    await expect(page.getByText('A · 提高挑战', { exact: true })).toBeVisible()
    await expect(page.getByText('样例说明.md', { exact: true })).toBeVisible()

    await contentTabs.getByRole('tab', { name: '排名' }).click()
    await expect(page.getByRole('table', { name: '提高组逐人逐题排名与进度' })).toBeVisible()

    await page.getByRole('button', { name: /A.*0\/1 人提交/ }).click()
    const problemStats = page.getByRole('dialog', { name: '提高挑战' })
    await expect(problemStats.getByText(/本阶段已提交 0 \/ 1 人 · 未提交 1 人/)).toBeVisible()
    await expect(problemStats.getByText('@personal_student', { exact: false })).toBeVisible()
    await expect(problemStats.getByText('共 1 人未提交', { exact: true })).toBeVisible()
    await problemStats.getByRole('button', { name: '查看完整题目' }).click()
    await expect(page.getByRole('heading', { name: 'A - 提高挑战' })).toBeVisible()

    const single = await createSession(coach.request, 'E2E 单组隐藏标签')
    await page.goto(`/org/${organizationId}/training-sessions/${single.session.id}`)
    await page.getByRole('tablist', { name: '训练内容' }).getByRole('tab', { name: '题目', exact: true }).click()
    await expect(page.getByRole('tablist', { name: '查看分组' })).toHaveCount(0)
    await coach.close()
  })


  test('聚焦只影响目标分组，全部分组只允许共同题目，并保留学生未保存代码', async ({ browser }) => {
    const coach = await browser.newContext({ storageState: accounts.principal.storageState, extraHTTPHeaders: organizationHeaders })
    const firstStudent = await browser.newContext({ storageState: accounts.campusStudent.storageState, extraHTTPHeaders: organizationHeaders })
    const secondStudent = await browser.newContext({ storageState: accounts.personalStudent.storageState, extraHTTPHeaders: organizationHeaders })
    const session = await createSession(coach.request, 'E2E 分组聚焦范围', [
      group('基础组', 'OI', [ids.users.campusStudent], [ids.secondProblem, ids.problem]),
      group('提高组', 'IOI', [ids.users.personalStudent], [ids.problem]),
    ])
    const stage = session.session.currentRound
    const basicGroup = stage.Groups.find((item: any) => item.name === '基础组')
    const uniqueProblem = session.session.Problems.find((item: any) => String(item.Problem.id) === String(ids.secondProblem))
    const sharedProblem = session.session.Problems.find((item: any) => String(item.Problem.id) === String(ids.problem))
    expect(basicGroup && uniqueProblem && sharedProblem).toBeTruthy()

    const studentPage = await firstStudent.newPage()
    await studentPage.goto(`/org/${organizationId}/training-sessions/${session.session.id}`)
    await studentPage.getByRole('tablist', { name: '训练内容' }).getByRole('tab', { name: '题目', exact: true }).click()
    await expect(studentPage.getByRole('heading', { name: '热身' })).toBeVisible()
    await studentPage.getByRole('button', { name: '提交代码' }).click()
    const submitDialog = studentPage.getByRole('dialog', { name: '提交 · 热身' })
    const editor = submitDialog.getByRole('textbox', { name: '提交源码' })
    const unsavedCode = '#include <iostream>\nint main(){ std::cout << 2026; }'
    await editor.fill(unsavedCode)

    let current = await apiData(await coach.request.post(`/api/training-sessions/${session.session.id}/focus-commands`, {
      data: {
        type: 'FOCUS_PROBLEM',
        expectedRevision: session.session.statusRevision,
        stageId: stage.id,
        targetType: 'GROUP',
        targetId: basicGroup.id,
        sessionProblemId: sharedProblem.id,
      },
    }))
    const [focusedFirst, untouchedSecond] = await Promise.all([
      workspace(firstStudent.request, session.session.id),
      workspace(secondStudent.request, session.session.id),
    ])
    expect(focusedFirst.session.Overlays.filter((item: any) => item.status === 'active')).toHaveLength(1)
    expect(untouchedSecond.session.Overlays.filter((item: any) => item.status === 'active')).toHaveLength(0)
    await expect.poll(() => editor.textContent()).toContain('std::cout << 2026')
    await submitDialog.getByRole('button', { name: '关闭对话框', exact: true }).click()
    await studentPage.getByRole('button', { name: '刷新' }).click()
    await expect(studentPage.getByRole('heading', { level: 3, name: sharedProblem.titleSnapshot })).toBeVisible()
    const contentTabs = studentPage.getByRole('tablist', { name: '训练内容' })
    await expect(contentTabs.getByRole('tab')).toHaveText(['题目列表', '题目', '提交记录', '题解', '附件', '排名'])
    await contentTabs.getByRole('tab', { name: '附件' }).click()
    const attachmentDownload = studentPage.waitForEvent('download')
    await studentPage.getByRole('button', { name: '下载' }).click()
    await expect.poll(async () => (await attachmentDownload).suggestedFilename()).toBe('样例说明.md')
    await contentTabs.getByRole('tab', { name: '题目', exact: true }).click()

    const rejected = await coach.request.post(`/api/training-sessions/${session.session.id}/focus-commands`, {
      data: {
        type: 'FOCUS_PROBLEM',
        expectedRevision: current.session.statusRevision,
        stageId: stage.id,
        targetType: 'ALL',
        targetId: null,
        sessionProblemId: uniqueProblem.id,
      },
    })
    expect(rejected.status()).toBe(422)
    expect((await rejected.json()).message).toBe('本阶段各组没有共同题目，请选择一个分组进行聚焦。')

    current = await apiData(await coach.request.post(`/api/training-sessions/${session.session.id}/focus-commands`, {
      data: {
        type: 'FOCUS_PROBLEM',
        expectedRevision: current.session.statusRevision,
        stageId: stage.id,
        targetType: 'ALL',
        targetId: null,
        sessionProblemId: sharedProblem.id,
      },
    }))
    const [allFirst, allSecond] = await Promise.all([
      workspace(firstStudent.request, session.session.id),
      workspace(secondStudent.request, session.session.id),
    ])
    expect(allFirst.session.Overlays.filter((item: any) => item.status === 'active')).toHaveLength(1)
    expect(allSecond.session.Overlays.filter((item: any) => item.status === 'active')).toHaveLength(1)

    await apiData(await coach.request.post(`/api/training-sessions/${session.session.id}/focus-commands`, {
      data: {
        type: 'END_FOCUS',
        expectedRevision: current.session.statusRevision,
        stageId: stage.id,
        targetType: 'GROUP',
        targetId: basicGroup.id,
        sessionProblemId: null,
      },
    }))
    await studentPage.getByRole('button', { name: 'A - 热身' }).click()
    await expect(studentPage.getByRole('heading', { name: '热身' })).toBeVisible()
    await studentPage.getByRole('button', { name: '提交代码' }).click()
    const restoredEditor = studentPage.getByRole('dialog', { name: '提交 · 热身' }).getByRole('textbox', { name: '提交源码' })
    await expect.poll(() => restoredEditor.textContent()).toContain('std::cout << 2026')
    await coach.close()
    await firstStudent.close()
    await secondStudent.close()
  })

  test('待执行阶段对学生隐藏，切换后旧阶段保留为只读', async ({ browser }) => {
    const coach = await browser.newContext({ storageState: accounts.principal.storageState, extraHTTPHeaders: organizationHeaders })
    const student = await browser.newContext({ storageState: accounts.campusStudent.storageState, extraHTTPHeaders: organizationHeaders })
    let current = await createSession(coach.request, 'E2E 阶段历史只读')
    const firstStageId = current.session.currentRound.id

    current = await apiData(await coach.request.post(`/api/training-sessions/${current.session.id}/stages`, {
      data: {
        expectedRevision: current.session.statusRevision,
        stage: {
          name: '第二阶段',
          durationSeconds: 1800,
          groups: [{ ...group('第 1 组', 'ACM', [ids.users.campusStudent], [ids.secondProblem]), members: [{ userId: String(ids.users.campusStudent), requestedAction: 'EXISTING' }] }],
        },
        startImmediately: false,
        idempotencyKey: crypto.randomUUID(),
      },
    }))
    const secondStage = current.session.Rounds.find((stage: any) => stage.name === '第二阶段')
    expect(secondStage.lifecycle).toBe('PENDING')

    let studentWorkspace = await workspace(student.request, current.session.id)
    expect(studentWorkspace.session.Rounds.map((stage: any) => stage.name)).toEqual(['第一阶段'])
    expect(studentWorkspace.session.Problems.map((item: any) => item.Problem.id)).toEqual([String(ids.problem)])

    current = await apiData(await coach.request.post(`/api/training-sessions/${current.session.id}/stages/${firstStageId}/commands`, {
      data: {
        type: 'END_AND_START_NEXT',
        expectedRevision: current.session.statusRevision,
        payload: { nextStageId: secondStage.id },
      },
    }))
    studentWorkspace = await workspace(student.request, current.session.id)
    expect(studentWorkspace.session.Rounds.map((stage: any) => stage.name)).toEqual(['第一阶段', '第二阶段'])
    expect(studentWorkspace.effectiveProblems.map((item: any) => item.Problem.id)).toEqual([String(ids.secondProblem)])
    expect(studentWorkspace.permissions[studentWorkspace.session.Problems.find((item: any) => String(item.Problem.id) === String(ids.problem)).id].canEdit).toBe(false)

    const page = await student.newPage()
    await page.goto(`/org/${organizationId}/training-sessions/${current.session.id}`)
    await page.getByRole('tablist', { name: '训练内容' }).getByRole('tab', { name: '题目', exact: true }).click()
    await page.getByRole('tab', { name: /第一阶段/ }).click()
    await expect(page.getByText('历史阶段只读', { exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: '保存草稿' })).toHaveCount(0)
    await expect(page.getByRole('button', { name: '提交评测' })).toHaveCount(0)
    await coach.close()
    await student.close()
  })

  test('运行中调整题集保留旧题历史访问，但禁止改时长和既有组赛制', async ({ browser }) => {
    const coach = await browser.newContext({ storageState: accounts.principal.storageState, extraHTTPHeaders: organizationHeaders })
    const student = await browser.newContext({ storageState: accounts.campusStudent.storageState, extraHTTPHeaders: organizationHeaders })
    let current = await createSession(coach.request, 'E2E 运行中调整')
    const stage = current.session.currentRound
    const activeGroup = stage.Groups[0]

    const durationRejected = await coach.request.put(`/api/training-sessions/${current.session.id}/stages/${stage.id}`, {
      data: {
        expectedRevision: current.session.statusRevision,
        stage: {
          name: stage.name,
          durationSeconds: 7200,
          groups: [{ id: activeGroup.id, clientKey: 'all', name: activeGroup.name, format: 'OI', members: [{ userId: String(ids.users.campusStudent), requestedAction: 'EXISTING' }], problems: [{ problemId: String(ids.secondProblem) }] }],
        },
        idempotencyKey: crypto.randomUUID(),
      },
    })
    expect(durationRejected.status()).toBe(409)

    const formatRejected = await coach.request.put(`/api/training-sessions/${current.session.id}/stages/${stage.id}`, {
      data: {
        expectedRevision: current.session.statusRevision,
        stage: {
          name: stage.name,
          durationSeconds: stage.timeLimitSeconds,
          groups: [{ id: activeGroup.id, clientKey: 'all', name: activeGroup.name, format: 'ACM', members: [{ userId: String(ids.users.campusStudent), requestedAction: 'EXISTING' }], problems: [{ problemId: String(ids.secondProblem) }] }],
        },
        idempotencyKey: crypto.randomUUID(),
      },
    })
    expect(formatRejected.status()).toBe(409)

    current = await apiData(await coach.request.put(`/api/training-sessions/${current.session.id}/stages/${stage.id}`, {
      data: {
        expectedRevision: current.session.statusRevision,
        stage: {
          name: stage.name,
          durationSeconds: stage.timeLimitSeconds,
          groups: [{ id: activeGroup.id, clientKey: 'all', name: activeGroup.name, format: 'OI', members: [{ userId: String(ids.users.campusStudent), requestedAction: 'EXISTING' }], problems: [{ problemId: String(ids.secondProblem) }] }],
        },
        idempotencyKey: crypto.randomUUID(),
      },
    }))
    const studentWorkspace = await workspace(student.request, current.session.id)
    const oldProblem = studentWorkspace.session.Problems.find((item: any) => String(item.Problem.id) === String(ids.problem))
    const newProblem = studentWorkspace.session.Problems.find((item: any) => String(item.Problem.id) === String(ids.secondProblem))
    expect(oldProblem).toBeTruthy()
    expect(studentWorkspace.permissions[oldProblem.id]).toMatchObject({ canView: true, canEdit: false, canSubmit: false })
    expect(studentWorkspace.permissions[newProblem.id]).toMatchObject({ canView: true, canEdit: true, canSubmit: true })
    await coach.close()
    await student.close()
  })

  test('OI、IOI、ACM 组排名使用各自赛制', async ({ browser }) => {
    const coach = await browser.newContext({ storageState: accounts.principal.storageState, extraHTTPHeaders: organizationHeaders })
    for (const format of ['OI', 'IOI', 'ACM'] as const) {
      const created = await createSession(coach.request, `E2E ${format} 排名`, [group('第 1 组', format, [ids.users.campusStudent], [ids.problem])])
      const stage = created.session.currentRound
      const ranking = await apiData(await coach.request.get(`/api/training-sessions/${created.session.id}/peer-progress?stageId=${stage.id}&groupId=${stage.Groups[0].id}`))
      expect(ranking.format).toBe(format)
      expect(ranking.entries.map((entry: any) => entry.user.id)).toEqual([String(ids.users.campusStudent)])
    }
    await coach.close()
  })


  test('刷新训练状态不会覆盖学生尚未保存的代码', async ({ browser }) => {
    const coach = await browser.newContext({ storageState: accounts.principal.storageState, extraHTTPHeaders: organizationHeaders })
    const student = await browser.newContext({ storageState: accounts.campusStudent.storageState, extraHTTPHeaders: organizationHeaders })
    const created = await createSession(coach.request, 'E2E 草稿刷新保护')
    const page = await student.newPage()
    await page.goto(`/org/${organizationId}/training-sessions/${created.session.id}`)
    await page.getByRole('tablist', { name: '训练内容' }).getByRole('tab', { name: '题目', exact: true }).click()
    await page.getByRole('button', { name: '提交代码' }).click()
    const submitDialog = page.getByRole('dialog', { name: '提交 · 热身' })
    const editor = submitDialog.getByRole('textbox', { name: '提交源码' })
    await expect(editor).toBeVisible()
    const localCode = '#include <iostream>\nint main(){ std::cout << 42; }'
    await editor.fill(localCode)
    await submitDialog.getByRole('button', { name: '关闭对话框', exact: true }).click()
    await page.getByRole('button', { name: '刷新' }).click()
    await page.getByRole('button', { name: '提交代码' }).click()
    const restoredEditor = page.getByRole('dialog', { name: '提交 · 热身' }).getByRole('textbox', { name: '提交源码' })
    await expect.poll(() => restoredEditor.textContent()).toContain('std::cout << 42')
    await coach.close()
    await student.close()
  })

  test('阶段编辑固定打开时的版本，其他页面更新后保留输入并阻止覆盖', async ({ browser }) => {
    const first = await browser.newContext({ storageState: accounts.principal.storageState, extraHTTPHeaders: organizationHeaders })
    const second = await browser.newContext({ storageState: accounts.principal.storageState, extraHTTPHeaders: organizationHeaders })
    const created = await createSession(first.request, 'E2E 阶段并发保护', undefined, false)
    const stage = created.session.Rounds[0]
    const page = await first.newPage()
    await page.goto(`/org/${organizationId}/training-sessions/${created.session.id}`)
    await page.getByRole('tablist', { name: '训练内容' }).getByRole('tab', { name: '题目', exact: true }).click()
    await page.getByText('管理全部阶段（1）', { exact: true }).click()
    await page.getByRole('button', { name: '设置' }).click()
    const dialog = page.getByRole('dialog', { name: '设置阶段' })
    await expect(dialog).toBeVisible()
    await dialog.getByLabel('阶段名称').fill('页面 A 尚未保存的阶段名')

    const changed = await second.request.put(`/api/training-sessions/${created.session.id}/stages/${stage.id}`, {
      data: {
        expectedRevision: created.session.statusRevision,
        stage: {
          name: '页面 B 已保存的阶段名',
          durationSeconds: stage.timeLimitSeconds,
          groups: [{
            id: stage.Groups[0].id,
            clientKey: 'group-1',
            name: stage.Groups[0].name,
            format: stage.Groups[0].format,
            members: [{ userId: String(ids.users.campusStudent), requestedAction: 'EXISTING' }],
            problems: [{ problemId: String(ids.problem), alias: '热身' }],
          }],
        },
        startImmediately: false,
        idempotencyKey: crypto.randomUUID(),
      },
    })
    expect(changed.ok(), await changed.text()).toBe(true)
    await page.waitForResponse(response => response.request().method() === 'GET' && new URL(response.url()).pathname === `/api/training-sessions/${created.session.id}` && response.ok(), { timeout: 20_000 })
    await expect(dialog.getByText('训练设置已在其他页面更新。当前输入已保留，请重新打开阶段后核对。')).toBeVisible()
    await dialog.getByRole('button', { name: '保存', exact: true }).click()
    await expect(dialog.getByText('训练设置已在其他页面更新。当前输入已保留，请重新打开阶段后核对。')).toBeVisible()
    await expect(dialog.getByLabel('阶段名称')).toHaveValue('页面 A 尚未保存的阶段名')
    await first.close()
    await second.close()
  })

  test('课堂概览只统计当前阶段已确认成员', async ({ browser }) => {
    const coach = await browser.newContext({ storageState: accounts.principal.storageState, extraHTTPHeaders: organizationHeaders })
    let current = await createSession(coach.request, 'E2E 当前阶段课堂名单', [
      group('第 1 组', 'OI', [ids.users.campusStudent, ids.users.personalStudent], [ids.problem]),
    ])
    const firstStage = current.session.currentRound
    current = await apiData(await coach.request.post(`/api/training-sessions/${current.session.id}/stages`, {
      data: {
        expectedRevision: current.session.statusRevision,
        stage: {
          name: '第二阶段',
          durationSeconds: 1800,
          groups: [{
            ...group('第 1 组', 'IOI', [ids.users.campusStudent], [ids.secondProblem]),
            members: [{ userId: String(ids.users.campusStudent), requestedAction: 'EXISTING' }],
          }],
        },
        startImmediately: false,
        idempotencyKey: crypto.randomUUID(),
      },
    }))
    const secondStage = current.session.Rounds.find((item: any) => item.name === '第二阶段')
    current = await apiData(await coach.request.post(`/api/training-sessions/${current.session.id}/stages/${firstStage.id}/commands`, {
      data: {
        type: 'END_AND_START_NEXT',
        expectedRevision: current.session.statusRevision,
        payload: { nextStageId: secondStage.id },
      },
    }))
    const dashboard = await apiData(await coach.request.get(`/api/training-sessions/${current.session.id}/coach-dashboard`))
    expect(dashboard.summary.total).toBe(1)
    expect(dashboard.participants.map((item: any) => item.user.id)).toEqual([String(ids.users.campusStudent)])
    expect(dashboard.participants[0].total).toBe(1)
    await coach.close()
  })

  test('390x844 分组标签和排名矩阵只在内容区横向滚动', async ({ browser }) => {
    const context = await browser.newContext({ storageState: accounts.principal.storageState, extraHTTPHeaders: organizationHeaders, viewport: { width: 390, height: 844 } })
    const created = await createSession(context.request, 'E2E 移动端阶段课堂', [
      group('基础组', 'OI', [ids.users.campusStudent], [ids.problem]),
      group('提高组', 'IOI', [ids.users.personalStudent], [ids.problem, ids.secondProblem, ids.thirdProblem]),
    ])
    const page = await context.newPage()
    const errors: string[] = []
    page.on('console', message => { if (message.type() === 'error') errors.push(message.text()) })
    page.on('pageerror', error => errors.push(error.message))
    await page.goto(`/org/${organizationId}/training-sessions/${created.session.id}`)
    await page.getByRole('tablist', { name: '训练内容' }).getByRole('tab', { name: '题目', exact: true }).click()
    await expect(page.getByRole('heading', { name: 'E2E 移动端阶段课堂' })).toBeVisible()
    const groupTabs = page.getByRole('tablist', { name: '查看分组' })
    await groupTabs.getByRole('tab', { name: '提高组 · IOI' }).click()
    await page.getByRole('tablist', { name: '训练内容' }).getByRole('tab', { name: '排名' }).click()
    const matrix = page.getByRole('table', { name: '提高组逐人逐题排名与进度' })
    const matrixScroll = matrix.locator('..')
    await expect(matrix).toBeVisible()
    await expect.poll(() => matrixScroll.evaluate(element => element.scrollWidth > element.clientWidth)).toBe(true)
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
    await expect(matrixScroll).toHaveAttribute('role', 'region')
    await expect(matrixScroll).toHaveAttribute('tabindex', '0')
    // 不能只验证没有整页溢出：固定姓名列曾遮挡横滚后的成绩按钮。
    await matrix.locator('tbody tr').first().locator('td').last().getByRole('button').click()
    await expect(page.getByRole('tablist', { name: '训练内容' }).getByRole('tab', { name: '提交记录', exact: true })).toHaveAttribute('aria-selected', 'true')
    await page.getByRole('button', { name: '查看训练报告', exact: true }).click()
    const report = page.getByRole('dialog', { name: '训练报告', exact: true })
    const improved = created.session.Rounds[0].Groups.find((item: { name: string }) => item.name === '提高组')
    await report.getByLabel('报告阶段与分组').selectOption(String(improved.id))
    await expect(report.getByText('正在加载报告…', { exact: true })).toBeHidden()
    await report.locator('tbody tr').first().locator('td').last().getByRole('button').click()
    await expect(report).toBeHidden()
    await expect.poll(() => new URL(page.url()).searchParams.get('stage')).toBe(String(created.session.Rounds[0].id))
    await expect.poll(() => new URL(page.url()).searchParams.get('group')).toBe(String(improved.id))
    expect(errors).toEqual([])
    await context.close()
  })
})
