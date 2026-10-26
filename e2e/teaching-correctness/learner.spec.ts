import { expect, test } from '@playwright/test'

test('学员编辑保留失败输入，写成功后只重读，取消恢复档案', async ({ page }, testInfo) => {
  const detail = { id: 9, membershipId: 71, userId: 8, name: '原姓名', gender: null,
    enrollmentYear: 2026, rating: 0, status: 'active', profileStatus: 'active', membershipStatus: 'active',
    headTeacherMembershipId: null, coachAssignmentVersion: 0, headTeacher: null,
    user: { id: 8, username: 'learner', status: 'active' }, organizationType: 'school',
    targetContest: null, tags: [], notes: null, assignments: [],
    summary: { teamCount: 0, assignmentCount: 0, trainingCount: 0, submissionCount: 0, auditEvents: [] } }
  let writes = 0
  let failRead = false
  let saved = false
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  await page.route('**/api/**', async route => {
    const request = route.request()
    const pathname = new URL(request.url()).pathname
    if (request.method() === 'GET' && pathname.endsWith('/members/learners/71/detail')) {
      if (failRead) return route.fulfill({ status: 503, json: { success: false, message: '读取失败' } })
      return route.fulfill({ json: { success: true, data: { ...detail, ...(saved ? { name: '保留的姓名', notes: '保留的备注', coachAssignmentVersion: 1 } : {}) } } })
    }
    if (request.method() === 'PUT' && pathname.endsWith('/members/students/9')) {
      writes++
      expect(request.postDataJSON()).toMatchObject({ name: '保留的姓名', notes: '保留的备注', expectedVersion: 0 })
      if (writes === 1) return route.fulfill({ status: 503, json: { success: false, message: '保存失败' } })
      saved = true; failRead = true
      return route.fulfill({ json: { success: true, data: { updated: true, version: 1 } } })
    }
    throw new Error('未经声明的 API：' + request.method() + ' ' + pathname)
  })
  await page.goto('/org/42/learners/71')
  await page.getByRole('button', { name: '编辑资料', exact: true }).click()
  const form = page.getByRole('region', { name: '编辑基本资料' })
  const name = form.getByLabel('姓名', { exact: true })
  await name.fill('')
  await form.getByLabel('入学年份').fill('2026.5')
  await form.getByRole('button', { name: '保存资料', exact: true }).click()
  await expect(form.getByText('请填写姓名', { exact: true })).toBeVisible()
  await expect(form.getByText('入学年份须为 1900 至 2200 的整数', { exact: true })).toBeVisible()
  expect(writes).toBe(0)
  await name.fill('保留的姓名')
  await form.getByLabel('入学年份').fill('2026')
  await form.getByLabel('备注').fill('保留的备注')
  await form.getByRole('button', { name: '保存资料', exact: true }).click()
  await expect(form.getByRole('alert')).toContainText('服务暂时不可用')
  await expect(name).toHaveValue('保留的姓名')
  await expect(form.getByLabel('备注')).toHaveValue('保留的备注')
  await form.getByRole('button', { name: '保存资料', exact: true }).click()
  await expect(form.getByText('资料已保存，最新资料暂时无法读取，请重试加载。')).toBeVisible()
  await expect(name).toHaveValue('保留的姓名')
  await expect(name).toBeDisabled()
  expect(writes).toBe(2)
  failRead = false
  await form.getByRole('button', { name: '重试加载已保存资料', exact: true }).click()
  await expect(form).toHaveCount(0)
  expect(writes).toBe(2)
  await page.getByRole('button', { name: '编辑资料', exact: true }).click()
  await name.fill('未保存的新姓名')
  await form.getByRole('button', { name: '取消', exact: true }).click()
  const confirm = page.getByRole('dialog')
  await expect(confirm).toBeVisible()
  await confirm.getByRole('button', { name: /离开|放弃/ }).click()
  await expect(form).toHaveCount(0)
  await page.getByRole('button', { name: '编辑资料', exact: true }).click()
  await expect(name).toHaveValue('保留的姓名')
  await testInfo.attach('learner-profile-recovery', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
  expect(errors).toEqual([])
})
