import { expect, test } from '@playwright/test'

const scopes = ['personal', 'organization', 'platform'] as const
for (const source of scopes) {
  for (const target of scopes.filter((scope) => scope !== source)) {
    for (const mode of ['COPY', 'MOVE'] as const) {
      test(`${source} → ${target} · ${mode} · 预检阻断、确认及提交`, async ({ page }) => {
        let allowed = false
        let commitCount = 0
        const manifestHash = 'a'.repeat(64)
        const now = '2026-11-18T00:00:00.000Z'
        await page.route('**/api/problem-transfers/preview', async (route) => {
          const intent = route.request().postDataJSON()
          expect(intent).toMatchObject({
            sourceProblemId: 23,
            mode,
            targetScope: target,
            profile: mode === 'MOVE' ? 'AUTHORING_FULL' : 'EVALUATABLE',
          })
          if (target === 'organization') expect(intent.targetOrganizationId).toBe(42)
          if (target === 'personal') expect(intent.targetUserId).toBe(87)
          await route.fulfill({
            json: {
              success: true,
              data: {
                allowed,
                sourceTitle: '加法',
                blockers: allowed ? [] : ['来源授权未通过'],
                manifestHash,
                space: allowed ? { targetBytes: 2048, stagingBytes: 1024 } : null,
              },
            },
          })
        })
        await page.route('**/api/problem-transfers', async (route) => {
          const payload = route.request().postDataJSON()
          expect(payload).toMatchObject({ manifestHash, targetScope: target, mode })
          expect(payload.clientRequestId).toMatch(/^[a-f\d-]{36}$/)
          commitCount++
          await route.fulfill({
            json: {
              success: true,
              data: {
                id: '625c0e72-32df-47c4-8ab3-a0196373fb8d',
                sourceProblemId: 23,
                sourceTitle: '加法',
                targetScope: target,
                targetProblemId: null,
                targetOrganizationId: null,
                mode,
                profile: payload.profile,
                status: 'QUEUED',
                revision: 1,
                allowedActions: [],
                issue: null,
                platformAdmissionId: null,
                exportGrantId: null,
                createdAt: now,
                updatedAt: now,
              },
            },
          })
        })
        await page.goto('/transfer?source=' + source)
        await page.getByRole('combobox', { name: '操作', exact: true }).selectOption(mode)
        await page.getByRole('combobox', { name: '目标', exact: true }).selectOption(target)
        if (target === 'organization')
          await page.getByRole('combobox', { name: '接收组织', exact: true }).selectOption('42')
        if (target === 'personal') await page.getByLabel('接收账户 ID').fill('87')
        await page.getByRole('button', { name: '检查转移条件' }).click()
        await expect(page.getByText('来源授权未通过')).toBeVisible()
        await expect(page.getByRole('button', { name: '提交申请' })).toBeDisabled()
        expect(commitCount).toBe(0)
        await page.getByRole('button', { name: '修改选择' }).click()
        allowed = true
        await page.getByRole('button', { name: '检查转移条件' }).click()
        await expect(page.getByText('预计目标占用 2 KiB，临时空间 1 KiB。')).toBeVisible()
        if (mode === 'MOVE') {
          await expect(page.getByRole('button', { name: '提交申请' })).toBeDisabled()
          await page.getByLabel('输入题号 P1001').fill('P1001')
        }
        expect(
          await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth),
        ).toBeLessThanOrEqual(1)
        await page.getByRole('button', { name: '提交申请' }).click()
        await expect(page.getByText('已提交转移申请')).toBeVisible()
        expect(commitCount).toBe(1)
      })
    }
  }
}

test('批量迁移固定收件账户，展示逐题预检并仅确认可办理项', async ({ page }) => {
  const batchId = '26b9459a-bae0-40d9-bbe6-42909edd4fc1'
  let confirmed = false
  const summary = () => ({
    id: batchId,
    targetUserId: 87,
    targetOrganizationId: null,
    mode: 'MOVE',
    profile: 'AUTHORING_FULL',
    targetScope: 'personal',
    revision: confirmed ? 2 : 1,
    total: 2,
    counts: confirmed ? { SCHEDULED: 1, BLOCKED: 1 } : { READY: 1, BLOCKED: 1 },
    createdAt: '2026-11-18T00:00:00.000Z',
    confirmed,
    cancelled: false,
    canConfirm: !confirmed,
    canRetry: false,
  })
  await page.route('**/api/problem-libraries', (r) =>
    r.fulfill({
      json: {
        success: true,
        data: { transfersEnabled: true, items: [{ scope: 'organization', organizationId: 42, canCreate: true }] },
      },
    }),
  )
  await page.route('**/api/problems?**', (r) =>
    r.fulfill({
      json: {
        success: true,
        data: {
          data: [
            { id: '23', problemId: 'P1001', title: '加法' },
            { id: '24', problemId: 'P1002', title: '乘法' },
          ],
          total: 2,
        },
      },
    }),
  )
  await page.route('**/api/problem-transfer-batches?**', (r) =>
    r.fulfill({ json: { success: true, data: { items: [], total: 0 } } }),
  )
  await page.route('**/api/problem-transfer-batches', async (r) => {
    expect(r.request().postDataJSON()).toMatchObject({
      mode: 'MOVE',
      profile: 'AUTHORING_FULL',
      sourceScope: 'organization',
      targetScope: 'personal',
      targetUserId: 87,
      selection: { kind: 'selected', sourceIds: [23, 24] },
    })
    await r.fulfill({ json: { success: true, data: summary() } })
  })
  await page.route('**/api/problem-transfer-batches/' + batchId + '?**', (r) =>
    r.fulfill({
      json: {
        success: true,
        data: {
          ...summary(),
          page: 1,
          pageSize: 20,
          items: [
            {
              id: '56b9459a-bae0-40d9-bbe6-42909edd4fc1',
              title: '加法',
              sourceProblemId: 23,
              status: confirmed ? 'SCHEDULED' : 'READY',
              issue: null,
              transferId: null,
            },
            {
              id: '66b9459a-bae0-40d9-bbe6-42909edd4fc1',
              title: '乘法',
              sourceProblemId: 24,
              status: 'BLOCKED',
              issue: '缺少资产授权',
              transferId: null,
            },
          ],
        },
      },
    }),
  )
  await page.route('**/api/problem-transfer-batches/' + batchId + '/confirm', async (r) => {
    expect(r.request().postDataJSON()).toEqual({ expectedRevision: 1 })
    confirmed = true
    await r.fulfill({ json: { success: true, data: summary() } })
  })
  await page.goto('/transfer-batches')
  await page.getByRole('button', { name: '新建批量操作' }).click()
  await page.getByRole('checkbox', { name: '选择 加法' }).check()
  await page.getByRole('checkbox', { name: '选择 乘法' }).check()
  await page.getByLabel('接收账户 ID').fill('87')
  await page.getByRole('combobox', { name: '操作', exact: true }).selectOption('MOVE')
  await page.getByRole('button', { name: '固定选择并预检' }).click()
  await expect(page).toHaveURL(new RegExp('batch=' + batchId))
  await expect(page.getByText('缺少资产授权')).toBeVisible()
  await expect(page.getByText(/个人题库 · 账户 87/)).toBeVisible()
  await page.getByRole('button', { name: '确认办理 1 题' }).click()
  const confirm = page.getByRole('button', { name: '确认办理', exact: true })
  await expect(confirm).toBeDisabled()
  await page.getByLabel('输入办理题数以确认迁移').fill('1')
  await confirm.click()
  await expect(page.getByText('待创建任务', { exact: true })).toBeVisible()
  await expect(page.getByText('缺少资产授权')).toBeVisible()
})

test('一次再导出需显式授权并列出最终范围，派生题只显示本次授权', async ({ page }) => {
  const grantId = '56b9459a-bae0-40d9-bbe6-42909edd4fc1'
  let canGrantOnward = true
  let posted: Record<string, any> | null = null
  await page.route('**/api/problems/23/export-grants', async (r) => {
    if (r.request().method() === 'POST') {
      const payload = r.request().postDataJSON()
      expect(payload).toMatchObject({
        actorUserId: 42,
        targetScope: 'platform',
        profile: 'CONTENT_ONLY',
        expectedAssetRevision: 3,
        onward: {
          actorUserId: 88,
          targetScope: 'personal',
          targetUserId: 89,
          mode: 'COPY',
          profile: 'CONTENT_ONLY',
        },
      })
      posted = payload
      await r.fulfill({ json: { success: true, data: { id: grantId, status: 'pending_review' } } })
      return
    }
    await r.fulfill({
      json: {
        success: true,
        data: {
          assetRevision: 3,
          canRequest: true,
          canReview: false,
          canGrantOnward,
          items: posted
            ? [
                {
                  ...posted,
                  id: grantId,
                  parentGrantId: null,
                  grantedBy: 42,
                  targetKey: 'platform',
                  assetRevision: 3,
                  status: 'pending_review',
                  contentDigest: 'a'.repeat(64),
                },
              ]
            : [],
        },
      },
    })
  })
  await page.goto('/transfer-grants')
  await page.getByRole('button', { name: '申请导出授权' }).click()
  const allow = page.getByRole('checkbox', { name: '允许接收方再导出一次' })
  await expect(allow).not.toBeChecked()
  await page.getByLabel('到期时间', { exact: true }).fill('2035-12-31T17:00')
  await page.getByLabel('授权材料', { exact: true }).fill('原创题面和测试数据，原作者允许向指定账户再行导出一次。')
  await allow.check()
  await page.getByLabel('再导出执行账户 ID').fill('88')
  await page.getByRole('combobox', { name: '最终目标题库' }).selectOption('personal')
  await page.getByLabel('最终接收账户 ID').fill('89')
  await page.getByLabel('再导出到期时间').fill('2034-12-31T17:00')
  await page.getByRole('button', { name: '提交独立审核' }).click()
  await page.getByText('允许一次再导出', { exact: true }).click()
  await expect(page.getByText('个人题库 · 账户 89', { exact: true })).toBeVisible()
  canGrantOnward = false
  await page.reload()
  await page.getByRole('button', { name: '申请导出授权' }).click()
  await expect(page.getByRole('checkbox', { name: '允许接收方再导出一次' })).toHaveCount(0)
})

test('本人题库单题复制预告新 Carits 题号，同库迁移不可提交', async ({ page }) => {
  let requests = 0
  await page.route('**/api/problem-transfers/preview', async (r) => {
    expect(r.request().postDataJSON()).toMatchObject({
      sourceProblemId: 23,
      targetScope: 'personal',
      mode: 'COPY',
    })
    expect(r.request().postDataJSON()).not.toHaveProperty('targetUserId')
    requests++
    await r.fulfill({
      json: {
        success: true,
        data: { allowed: true, blockers: [], manifestHash: 'a'.repeat(64), sourceTitle: '加法', space: null },
      },
    })
  })
  await page.goto('/transfer?source=personal')
  await expect(page.getByRole('combobox', { name: '目标', exact: true })).toHaveValue('self')
  await expect(page.getByText('在本人题库中复制将分配新的 Carits 题号，保留原题来源。')).toBeVisible()
  await page.getByRole('combobox', { name: '操作', exact: true }).selectOption('MOVE')
  await expect(page.getByRole('button', { name: '检查转移条件' })).toBeDisabled()
  expect(requests).toBe(0)
  await page.getByRole('combobox', { name: '操作', exact: true }).selectOption('COPY')
  await page.getByRole('button', { name: '检查转移条件' }).click()
  await expect(page.getByRole('button', { name: '提交申请' })).toBeEnabled()
  expect(requests).toBe(1)
})
