import { describe, expect, it } from 'vitest'
import { learningTagFilterHref } from './learningTagLinks'

describe('已审核学习用途的题库链接', () => {
  it.each(['/personal', '/org/7', '/platform-admin', '/admin'])('%s沿用当前工作区题库而非硬编码个人库', prefix => {
    expect(learningTagFilterHref(`${prefix}/problem-lists/9`, 10, { problemListId: 9 })).toBe(`${prefix}/problems?tagL=10&tagProblemListId=9`)
  })
  it('训练链接保留精确阶段，使用标签ID而非关联ID', () => {
    expect(learningTagFilterHref('/org/7/training-sessions/20', 10, { trainingRoundId: 30 })).toBe('/org/7/problems?tagL=10&tagTrainingRoundId=30')
  })
  it.each([{}, { problemListId: 9, trainingRoundId: 30 }, { problemListId: 0 }, { trainingRoundId: NaN }])('上下文缺失或无效时不产生全局L链接：%j', scope => {
    expect(learningTagFilterHref('/personal/problem-lists/9', 10, scope)).toBeNull()
  })
  it('无效标签不产生链接', () => {
    expect(learningTagFilterHref('/personal/problem-lists/9', 0, { problemListId: 9 })).toBeNull()
  })
})
