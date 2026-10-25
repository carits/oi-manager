import { describe, expect, it } from 'vitest'
import { contentBaseline, savedContentBasis } from './problemContentBaseline'

const basis = {
  platform: 'carits', problemId: '1000', title: '加法', difficulty: null, visibility: 'private', status: 'draft' as const, ojBindings: null,
  statements: [{ id: 'old', format: 'markdown' as const, language: 'zh' as const, content: '# 题面', fileUrl: null, isVisible: true }], solutions: [],
}

describe('内容版本核对与配置更新隔离', () => {
  it('独立难度评定不再制造题目内容冲突', () => {
    expect(contentBaseline({ ...basis, difficulty: 'D7' })).toBe(contentBaseline(basis))
    expect(savedContentBasis({ ...basis, difficulty: 'D7' }, { title: '编辑内容', expectedUpdatedAt: '2026-10-25T00:00:00.000Z' }, { platform: basis.platform, problemId: basis.problemId }).difficulty).toBe('D7')
  })
  it('仅配置或行 ID 变化不会冒充内容冲突', () => {
    expect(contentBaseline({ ...basis, statements: [{ ...basis.statements[0], id: 'new' }] })).toBe(contentBaseline(basis))
  })
  it('名称、身份、来源或内容变化不能采用别人新版作为旧草稿基准', () => {
    for (const latest of [{ ...basis, title: '别人修改' }, { ...basis, problemId: '1001' }, { ...basis, ojBindings: '[]' }, { ...basis, statements: [{ ...basis.statements[0], content: '别人题面' }] }]) {
      expect(contentBaseline(latest)).not.toBe(contentBaseline(basis))
    }
  })
  it('成功保存只固定本次提交，不纳入请求途中新的本地编辑', () => {
    const saved = savedContentBasis(basis, { title: '本次提交', statements: [{ ...basis.statements[0], content: '本次题面' }], expectedUpdatedAt: '2026-10-07T00:00:00.000Z' }, basis)
    expect(saved.title).toBe('本次提交')
    expect(saved.statements[0].content).toBe('本次题面')
    expect(saved.visibility).toBe(basis.visibility)
    expect(contentBaseline(saved)).not.toBe(contentBaseline({ ...saved, title: '晚到本地修改' }))
  })
})
