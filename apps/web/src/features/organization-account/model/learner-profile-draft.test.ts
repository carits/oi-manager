import { describe, expect, it } from 'vitest'
import { learnerProfileDraft, learnerProfileErrors } from './learner-profile-draft'

describe('学员编辑输入校验', () => {
  const baseline = learnerProfileDraft({ name: '学员', tags: ['基础'] })
  it('可选资料为空不阻止保存，取消可从原档案重建', () => {
    expect(learnerProfileErrors(baseline)).toEqual({})
    const draft = { ...baseline, notes: '尚未保存' }
    expect(draft).not.toEqual(baseline)
    expect(learnerProfileDraft({ name: '学员', tags: ['基础'] })).toEqual(baseline)
  })
  it('空姓名和非法年份返回可定位字段错误，不修改输入', () => {
    const draft = { ...baseline, name: ' ', enrollmentYear: '2026.5', notes: '必须保留' }
    expect(learnerProfileErrors(draft)).toEqual({ name: '请填写姓名', enrollmentYear: '入学年份须为 1900 至 2200 的整数' })
    expect(draft.notes).toBe('必须保留')
    expect(learnerProfileErrors({ ...baseline, enrollmentYear: '1899' })).toHaveProperty('enrollmentYear')
    expect(learnerProfileErrors({ ...baseline, enrollmentYear: '2201' })).toHaveProperty('enrollmentYear')
  })
  it('允许边界年份并从组织档案回显，不读取账号姓名', () => {
    for (const year of [1900, 2026, 2200]) {
      const draft = learnerProfileDraft({ name: '本组织姓名', enrollmentYear: year, tags: [] })
      expect(draft.enrollmentYear).toBe(String(year))
      expect(learnerProfileErrors(draft)).toEqual({})
    }
  })
})
