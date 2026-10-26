import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { rewriteTrainingFileReferences as rewrite } from './training-file-repair.mjs'

const mapping = new Map([['old-file', 55]])
const files = new Set([55])
test('修正嵌套文件地址，不混淆附件编号或外部题号', () => {
  const before = { attachments: [{ id: 28, fileUrl: '/api/files/old-file/download' }], problemCode: 'old-file' }
  assert.deepEqual(rewrite(before, mapping, files), { attachments: [{ id: 28, fileUrl: '/api/files/55/download' }], problemCode: 'old-file' })
  assert.equal(before.attachments[0].fileUrl, '/api/files/old-file/download')
})
test('Markdown、查询参数和重复执行保持正确', () => {
  const after = rewrite('![图](/api/files/old-file/download?inline=1)', mapping, files)
  assert.equal(after, '![图](/api/files/55/download?inline=1)')
  assert.equal(rewrite(after, mapping, files), after)
})
test('不修改外站及伪装下载路径', () => {
  const value = 'https://other.test/api/files/old-file/download /api/files/old-file/download-other'
  assert.equal(rewrite(value, mapping, files), value)
})
test('映射缺失、文件缺失和溢出不猜测转换', () => {
  for (const [map, targets] of [[new Map(), files], [mapping, new Set()], [new Map([['old-file', 2147483648]]), files]]) {
    const issues = []
    const value = '/api/files/old-file/download'
    assert.equal(rewrite(value, map, targets, issues), value)
    assert.equal(issues.length, 1)
  }
})
