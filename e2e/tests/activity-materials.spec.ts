import { randomUUID } from 'node:crypto'
import { mkdir, realpath } from 'node:fs/promises'
import path from 'node:path'
import { expect, test, type APIRequestContext, type APIResponse, type Download, type Page } from '@playwright/test'
import type { ActivityMaterialList } from '@oi-manager/contracts'
import { accounts } from '../fixtures/auth'
import { loadFixtureIds } from '../fixtures/data'
import { assertConnectedTestIdentity, isolatedTestTarget } from '../../apps/server/tests/helpers/test-database-safety'

const ids = loadFixtureIds()
const organizationId = String(ids.school)
const headers = { 'X-OI-Organization-ID': organizationId }
const problemBytes = Buffer.from('problem companion file: independent from activity materials\n')
const materialBytes = Buffer.from('比赛和训练独立资料：中文文件名、真实下载内容。\n')

async function data<T = any>(response: APIResponse): Promise<T> {
  const body = await response.json()
  expect(response.ok(), JSON.stringify(body)).toBe(true)
  expect(body.success, JSON.stringify(body)).toBe(true)
  return body.data
}

async function problemFileFixture(fileName: string) {
  // 先验证独立测试库身份，再加载 Prisma 单例。
  const target = isolatedTestTarget({
    TEST_DATABASE_URL: process.env.E2E_DATABASE_URL,
    TEST_DATABASE_IDENTITY: process.env.TEST_DATABASE_IDENTITY,
  }, path.resolve(__dirname, '../../apps/server'))
  expect(target.identity.schema).toBe('e2e')
  expect(new URL(process.env.DATABASE_URL!).toString()).toBe(target.url)
  const storageRoot = path.resolve(__dirname, '../../test-results/storage')
  expect(path.resolve(process.env.STORAGE_ROOT!)).toBe(storageRoot)
  await mkdir(storageRoot, { recursive: true })
  expect(await realpath(storageRoot)).toBe(storageRoot)
  const { prisma } = await import('../../apps/server/src/prisma')
  async function checkIdentity() {
    const rows = await prisma.$queryRaw<Array<{ database: string; account: string; schema: string }>>`
      SELECT current_database() AS database, current_user AS account, current_schema() AS schema
    `
    assertConnectedTestIdentity(target.identity, rows[0])
  }
  await checkIdentity()
  const { fileService } = await import('../../apps/server/src/lib/storage')
  const stored = await fileService.upload(problemBytes, {
    category: 'attachment', ownerType: 'problem', ownerId: String(ids.problem),
    originalName: fileName, mimeType: 'text/plain', isPublic: false,
  })
  const attachment = await prisma.problemAttachment.create({ data: {
    problemId: ids.problem, fileName, fileSize: problemBytes.length,
    fileUrl: stored.fileUrl, description: '仅属于当前题目的配套文件',
  } })
  return async () => {
    await checkIdentity()
    await prisma.problemAttachment.deleteMany({ where: { id: attachment.id, problemId: ids.problem } })
    // 隔离运行器负责临时数据库和文件的生命周期。
    await prisma.$disconnect()
  }
}

async function downloadedBytes(download: Download) {
  const stream = await download.createReadStream()
  expect(stream).not.toBeNull()
  const chunks: Buffer[] = []
  for await (const chunk of stream!) chunks.push(Buffer.from(chunk))
  return Buffer.concat(chunks)
}

async function screenshot(page: Page, name: string, outputPath: (name: string) => string) {
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true)
  await expect.poll(() => page.locator('button[aria-label^="下载 "] svg').evaluateAll(icons =>
    icons.every(icon => icon.getBoundingClientRect().width >= 16 && icon.getBoundingClientRect().height >= 16),
  )).toBe(true)
  await page.screenshot({ path: outputPath(name), fullPage: true })
}

async function createActivity(kind: 'contest' | 'training', principal: APIRequestContext, teacher: APIRequestContext) {
  const problems = [{ problemId: String(ids.problem), alias: '配套文件题' }, { problemId: String(ids.secondProblem), alias: '无配套文件题' }]
  if (kind === 'contest') {
    const created = await data(await principal.post(`/api/teams/${ids.team}/contests`, { data: {
      title: `E2E 比赛资料 ${randomUUID()}`, description: '比赛资料与题目文件分离',
      format: 'ioi', type: 'contest', startTime: new Date(Date.now() + 1_800_000).toISOString(),
      endTime: new Date(Date.now() + 10_800_000).toISOString(), problemIdVisible: true,
      solutionVisible: false, includeAdminInRanking: false,
      participants: [{ userId: ids.users.campusStudent, requestedAction: 'DIRECT' }],
    } }))
    for (const problem of problems) await data(await principal.post(`/api/contests/${created.id}/problems`, { data: { ...problem, points: 100 } }))
    return { id: String(created.id), manager: principal,
      url: `/org/${organizationId}/contests/${created.id}`,
      materials: `/api/contests/${created.id}/materials`,
      start: async () => { await data(await principal.post(`/api/contests/${created.id}/start`)) },
    }
  }
  const created = await data(await teacher.post('/api/training-sessions', { data: {
    title: `E2E 训练资料 ${randomUUID()}`, organizationId, startImmediately: false, idempotencyKey: randomUUID(),
    stage: { name: '资料专项阶段', durationSeconds: 7200,
      groups: [{ clientKey: 'materials', name: '资料专项组', format: 'IOI', members: [], problems }] },
  } }))
  const workspace = await data(await principal.get(`/api/training-sessions/${created.id}`))
  const stage = workspace.session.Rounds[0]
  // 负责人直接安排学生，教师仍为创建者和管理者。
  await data(await principal.put(`/api/training-sessions/${created.id}/stages/${stage.id}`, { data: {
    expectedRevision: workspace.session.statusRevision, idempotencyKey: randomUUID(), startImmediately: false,
    stage: { name: stage.name, durationSeconds: stage.timeLimitSeconds, groups: [{
      id: String(stage.Groups[0].id), clientKey: 'materials', name: '资料专项组', format: 'IOI', problems,
      members: [{ userId: String(ids.users.campusStudent), requestedAction: 'DIRECT' }],
    }] },
  } }))
  return { id: String(created.id), manager: teacher,
    url: `/org/${organizationId}/training-sessions/${created.id}`,
    materials: `/api/training-sessions/${created.id}/materials`,
    start: async () => {
      const current = await data(await teacher.get(`/api/training-sessions/${created.id}`))
      await data(await teacher.post(`/api/training-sessions/${created.id}/stages/${stage.id}/commands`, { data: {
        type: 'START', expectedRevision: current.session.statusRevision, payload: {},
      } }))
    },
  }
}

test.describe('活动资料真实浏览器专项', () => {

  for (const kind of ['contest', 'training'] as const) {
    test(`${kind === 'contest' ? '比赛' : '训练'}资料管理、配套文件分离和两尺寸排版`, async ({ browser }, testInfo) => {
      test.setTimeout(120_000)
      const baseURL = testInfo.project.use.baseURL
      const principal = await browser.newContext({ baseURL, storageState: accounts.principal.storageState, extraHTTPHeaders: headers })
      const teacher = await browser.newContext({ baseURL, storageState: accounts.teacher.storageState, extraHTTPHeaders: headers })
      const student = await browser.newContext({ baseURL, storageState: accounts.campusStudent.storageState, extraHTTPHeaders: headers })
      const suffix = randomUUID().slice(0, 8)
      const fileName = `${'比赛训练资料中文长文件名用于换行验收'.repeat(3)}-${suffix}.txt`
      const problemFileName = `${'题目专属配套文件中文长名称'.repeat(3)}-${suffix}.txt`
      const label = kind === 'contest' ? '比赛资料' : '训练资料'
      let cleanup: (() => Promise<void>) | undefined
      try {
        cleanup = await problemFileFixture(problemFileName)
        const activity = await createActivity(kind, principal.request, teacher.request)
        const managerContext = kind === 'contest' ? principal : teacher
        const page = await managerContext.newPage()
        const studentPage = await student.newPage()
        const errors: string[] = []
        page.on('pageerror', error => errors.push(error.message))
        studentPage.on('pageerror', error => errors.push(error.message))
        const materialsUrl = `${activity.url}?tab=attachments`
        await studentPage.goto(materialsUrl)
        await expect(studentPage.getByText(kind === 'contest' ? '比赛开始后可查看资料' : '训练开始后可查看资料', { exact: true })).toBeVisible()
        let failList = true
        let failUpload = false
        await page.route(`**${activity.materials}`, async route => {
          const method = route.request().method()
          if ((method === 'GET' && failList) || (method === 'POST' && failUpload)) {
            return route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ success: false, message: '服务暂时不可用' }) })
          }
          return route.continue()
        })
        await page.goto(materialsUrl)
        await expect(page.getByRole('alert').filter({ has: page.getByRole('button', { name: '重试', exact: true }) })).toBeVisible()
        await expect(page.getByText(`暂无${label}`, { exact: true })).toHaveCount(0)
        failList = false
        await page.getByRole('button', { name: '重试', exact: true }).click()
        const panel = page.getByRole('region', { name: label, exact: true })
        await expect(panel.getByText(`暂无${label}`, { exact: true })).toBeVisible()
        await expect.poll(async () => data<ActivityMaterialList>(await activity.manager.get(activity.materials))).toMatchObject({ available: true, canManage: true, items: [] })

        await panel.getByRole('button', { name: '上传资料', exact: true }).click()
        let dialog = page.getByRole('dialog', { name: '上传资料', exact: true })
        await dialog.getByLabel('说明', { exact: true }).fill('取消后不应出现资料')
        await dialog.getByRole('button', { name: '取消', exact: true }).click()
        await page.getByRole('button', { name: '放弃修改', exact: true }).click()
        await expect(dialog).toBeHidden()
        await expect(panel.locator('li')).toHaveCount(0)

        await panel.getByRole('button', { name: '上传资料', exact: true }).click()
        dialog = page.getByRole('dialog', { name: '上传资料', exact: true })
        await dialog.locator('input[type=file]').setInputFiles({ name: fileName, mimeType: 'text/plain', buffer: materialBytes })
        await dialog.getByLabel('说明', { exact: true }).fill('上传失败仍保留的说明')
        failUpload = true
        await dialog.getByRole('button', { name: '上传', exact: true }).click()
        await expect(dialog.getByRole('alert')).toBeVisible()
        await expect(dialog.getByLabel('说明', { exact: true })).toHaveValue('上传失败仍保留的说明')
        failUpload = false
        await dialog.getByRole('button', { name: '上传', exact: true }).click()
        await expect(dialog).toBeHidden()
        await expect(panel.getByText(fileName, { exact: true })).toBeVisible()
        const uploaded = await data<ActivityMaterialList>(await activity.manager.get(activity.materials))
        expect(uploaded.items).toHaveLength(1)
        expect(uploaded.items[0]).toMatchObject({ fileName, fileSize: materialBytes.length, description: '上传失败仍保留的说明' })
        await panel.getByRole('button', { name: `编辑说明 ${fileName}`, exact: true }).click()
        const edit = page.getByRole('dialog', { name: '编辑资料说明', exact: true })
        await edit.getByLabel('说明', { exact: true }).fill('修改后的整场资料说明')
        await edit.getByRole('button', { name: '保存', exact: true }).click()
        await expect(edit).toBeHidden()
        await expect(panel.getByText('修改后的整场资料说明', { exact: true })).toBeVisible()
        expect((await data<ActivityMaterialList>(await activity.manager.get(activity.materials))).items[0].description).toBe('修改后的整场资料说明')
        for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
          await page.setViewportSize(viewport)
          await screenshot(page, `${kind}-materials-${viewport.width}.png`, name => testInfo.outputPath(name))
        }

        await activity.start()
        await studentPage.reload()
        const studentPanel = studentPage.getByRole('region', { name: label, exact: true })
        await expect(studentPanel.getByText(fileName, { exact: true })).toBeVisible()
        await expect(studentPanel.getByRole('button', { name: '上传资料', exact: true })).toHaveCount(0)
        const downloadEvent = studentPage.waitForEvent('download')
        await studentPanel.getByRole('button', { name: `下载 ${fileName}`, exact: true }).click()
        const download = await downloadEvent
        expect(download.suggestedFilename()).toBe(fileName)
        expect(await downloadedBytes(download)).toEqual(materialBytes)
        await expect(studentPanel.getByText(problemFileName, { exact: true })).toHaveCount(0)

        let singleTrainingReads = 0
        studentPage.on('request', request => {
          if (new URL(request.url()).pathname.includes(`/training-sessions/${activity.id}/problem-content`)) singleTrainingReads++
        })
        const tabs = studentPage.getByRole('tablist', { name: kind === 'contest' ? '比赛内容' : '训练内容' })
        await tabs.getByRole('tab', { name: '题目列表', exact: true }).click()
        await expect(studentPage).toHaveURL(url => (url.searchParams.get('tab') || 'problemList') === 'problemList')
        await studentPage.getByRole('button', { name: kind === 'contest' ? 'E2E A Plus B' : '配套文件题', exact: true }).click()
        await expect(studentPage).toHaveURL(/[?&]tab=problems(?:&|$)/)
        const reader = studentPage.getByTestId('activity-problem-reader')
        const files = studentPage.getByRole('region', { name: '配套文件', exact: true })
        await expect(reader).toBeVisible()
        await expect(files.getByText(problemFileName, { exact: true })).toBeVisible()
        await expect(files.getByText('仅属于当前题目的配套文件', { exact: true })).toBeVisible()
        await expect(files.getByText(fileName, { exact: true })).toHaveCount(0)
        const problemDownloadEvent = studentPage.waitForEvent('download')
        await files.getByRole('button', { name: `下载 ${problemFileName}`, exact: true }).click()
        expect(await downloadedBytes(await problemDownloadEvent)).toEqual(problemBytes)
        for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
          await studentPage.setViewportSize(viewport)
          await screenshot(studentPage, `${kind}-problem-files-${viewport.width}.png`, name => testInfo.outputPath(name))
          if (viewport.width === 390) {
            const body = await reader.boundingBox()
            const region = await files.boundingBox()
            expect(body).not.toBeNull()
            expect(region).not.toBeNull()
            expect(region!.y).toBeGreaterThanOrEqual(body!.y + body!.height - 1)
          }
        }
        await tabs.getByRole('tab', { name: '题目列表', exact: true }).click()
        await expect(studentPage).toHaveURL(url => (url.searchParams.get('tab') || 'problemList') === 'problemList')
        await studentPage.getByRole('button', { name: kind === 'contest' ? 'E2E Sequence' : '无配套文件题', exact: true }).click()
        await expect(studentPage).toHaveURL(/[?&]tab=problems(?:&|$)/)
        await expect(reader).toBeVisible()
        await expect(files).toHaveCount(0)
        await expect(studentPage.getByRole('button', { name: /提交代码$/ })).toBeVisible()
        expect(singleTrainingReads).toBe(0)

        await panel.getByRole('button', { name: `撤下 ${fileName}`, exact: true }).click()
        const withdraw = page.getByRole('dialog', { name: '撤下资料？', exact: true })
        await withdraw.getByRole('button', { name: '取消', exact: true }).click()
        await expect(panel.getByText(fileName, { exact: true })).toBeVisible()
        await panel.getByRole('button', { name: `撤下 ${fileName}`, exact: true }).click()
        await withdraw.getByRole('button', { name: '撤下', exact: true }).click()
        await expect(panel.getByText(`暂无${label}`, { exact: true })).toBeVisible()
        expect((await data<ActivityMaterialList>(await activity.manager.get(activity.materials))).items).toEqual([])
        await studentPage.goto(materialsUrl)
        await expect(studentPage.getByText(`暂无${label}`, { exact: true })).toBeVisible()
        expect(errors).toEqual([])
      } finally {
        await principal.close()
        await teacher.close()
        await student.close()
        await cleanup?.()
      }
    })
  }
})
