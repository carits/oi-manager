import { describe, expect, it } from 'vitest'
import { assertTrainingFileReferences, trainingFileId } from '../src/modules/training-engine/training-file-reference'

describe('训练附件数字资源边界', () => {
  it.each(['', '0', '-1', '1.5', '1e3', '+1', '01', ' 1', '2147483648', 'NaN', '91656a75-31a5-4af4-8d1c-d02be06ef790'])('在查询数据库前拒绝 %s', value => {
    expect(() => trainingFileId(value)).toThrow(expect.objectContaining({ statusCode: 400, code: 'INVALID_TRAINING_FILE_ID' }))
  })
  it.each(['1', '2147483647'])('接受规范 Int 文件编号 %s', value => {
    expect(trainingFileId(value)).toBe(Number(value))
  })
  it('阻止新快照复制嵌套 Markdown 中的旧文件编号', () => {
    expect(() => assertTrainingFileReferences({ statements: [{ content: '![](/api/files/old-uuid/download)' }] })).toThrow(expect.objectContaining({ statusCode: 409 }))
  })
  it('合法文件引用不改变正文、附件编号或外部题号', () => {
    const snapshot = { attachments: [{ id: 28, fileUrl: '/api/files/55/download', problemCode: 'P1000' }] }
    expect(() => assertTrainingFileReferences(snapshot)).not.toThrow()
    expect(snapshot.attachments[0].id).toBe(28)
  })
})
