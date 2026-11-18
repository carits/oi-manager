import { expect, test } from '@playwright/test'
import { accounts } from '../fixtures/auth'
import { loadFixtureIds } from '../fixtures/data'

const ids = loadFixtureIds()
const code = '#include <iostream>\nint main() { std::cout << 3; }'

for (const width of [1440, 390]) {
  test.describe(`ordinary problem submission dialog ${width} @smoke`, () => {
    test.use({ storageState: accounts.personalStudent.storageState, viewport: { width, height: width === 390 ? 844 : 900 } })

    test('preserves drafts and IO, handles failure, and replaces the submit dialog with details', async ({ page }, testInfo) => {
      const errors: string[] = []
      page.on('pageerror', error => errors.push(error.message))
      let submitted = false
      let failNext = true
      let listReadsAfterSubmit = 0
      let key: string | undefined
      await page.route('**/api/submit', async route => {
        expect(route.request().method()).toBe('POST')
        const body = route.request().postDataJSON()
        expect(body).toMatchObject({ problemInternalId: String(ids.problem), language: 'cpp', code, submitMethod: 'local', inputFilename: 'sum.in', outputFilename: null })
        const nextKey = route.request().headers()['idempotency-key']
        expect(nextKey).toBeTruthy()
        if (failNext) {
          key = nextKey
          failNext = false
          await route.fulfill({ status: 503, json: { success: false, message: '评测服务暂时不可用，请重试' } })
          return
        }
        expect(nextKey).toBe(key)
        submitted = true
        await route.fulfill({ json: { success: true, data: { submissionId: 910001 } } })
      })
      await page.route(`**/api/problems/${ids.problem}/submissions?*`, async route => {
        if (submitted) listReadsAfterSubmit++
        await route.fulfill({ json: { success: true, data: {
          submissions: submitted ? [{ id: 910001, username: 'personal_student1', result: 'accepted', language: 'cpp', submittedAt: new Date().toISOString() }] : [],
          total: submitted ? 1 : 0, totalPages: submitted ? 1 : 0, page: 1, pageSize: 20,
        } } })
      })
      await page.route('**/api/submissions/910001', route => route.fulfill({ json: { success: true, data: {
        id: 910001, username: 'personal_student1', oj: 'carits', problemId: 'E2E-1000',
        problemTitle: 'E2E A Plus B', result: 'accepted', timeUsed: 1, memoryUsed: 1024,
        codeLength: code.length, language: 'cpp', code, submitMethod: 'local', ojRemoteId: null,
        submittedAt: new Date().toISOString(), errorMessage: null, judgeMode: 'acm', score: 100,
        io: { input: { type: 'file', filename: 'sum.in' }, output: { type: 'stdout' } },
      } } }))
      await page.goto(`/personal/problems/${ids.problem}`)
      const opener = page.getByRole('button', { name: '提交代码', exact: true })
      await expect(opener).toBeVisible()
      await expect(page.getByLabel('提交源码')).toHaveCount(0)
      await expect(page.getByText('打开代码工作台')).toHaveCount(0)
      await opener.click()
      const dialog = page.getByRole('dialog', { name: /^提交代码 ·/ })
      await expect(dialog).toBeVisible()
      const editor = dialog.getByRole('textbox', { name: '提交源码' })
      await expect(editor).toBeVisible()
      await editor.fill(code)
      await dialog.getByRole('button', { name: '关闭对话框' }).click()
      await expect(dialog).toHaveCount(0)
      await opener.click()
      await expect.poll(() => editor.innerText()).toBe(code)
      await dialog.getByLabel('语言', { exact: true }).selectOption('python3')
      await editor.fill('print(3)')
      await dialog.getByLabel('语言', { exact: true }).selectOption('cpp')
      await expect.poll(() => editor.innerText()).toBe(code)
      await dialog.getByText('文件输入输出设置', { exact: true }).click()
      await dialog.getByRole('combobox', { name: /^输入方式/ }).selectOption('file')
      await dialog.getByLabel('输入文件名').fill('sum.in')
      await page.keyboard.press('Escape')
      await expect(dialog).toHaveCount(0)
      await opener.click()
      await expect.poll(() => editor.innerText()).toBe(code)
      await dialog.getByText('文件输入输出设置', { exact: true }).click()
      await expect(dialog.getByLabel('输入文件名')).toHaveValue('sum.in')
      const bounds = await dialog.boundingBox()
      expect(bounds?.x).toBeGreaterThanOrEqual(0)
      expect((bounds?.x || 0) + (bounds?.width || 0)).toBeLessThanOrEqual(width + 1)
      expect(await dialog.evaluate(element => element.scrollWidth <= element.clientWidth + 1)).toBe(true)
      await testInfo.attach(`submit-dialog-${width}`, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
      await dialog.getByRole('button', { name: '提交评测', exact: true }).click()
      await expect(page.getByText('服务暂时不可用，请稍后重试。', { exact: true })).toBeVisible()
      await expect(dialog).toBeVisible()
      await expect.poll(() => editor.innerText()).toBe(code)
      await dialog.getByRole('button', { name: '提交评测', exact: true }).click()
      await expect(dialog).toHaveCount(0)
      await expect(page.getByRole('dialog', { name: /提交 #910001/ })).toBeVisible()
      await expect(page.getByRole('dialog')).toHaveCount(1)
      await expect.poll(() => listReadsAfterSubmit).toBeGreaterThan(0)
      await page.getByRole('dialog').getByRole('button', { name: '关闭对话框' }).click()
      await page.getByRole('button', { name: '提交记录', exact: true }).click()
      await expect(page.getByRole('button', { name: '#910001', exact: true })).toBeVisible()
      await opener.click()
      await expect.poll(() => editor.innerText()).toBe(code)
      await dialog.getByText('文件输入输出设置', { exact: true }).click()
      await expect(dialog.getByLabel('输入文件名')).toHaveValue('sum.in')
      await dialog.getByRole('button', { name: '关闭对话框' }).click()
      await page.reload()
      await opener.click()
      await expect.poll(() => editor.innerText()).toBe(code)
      expect(errors).toEqual([])
    })
  })
}
