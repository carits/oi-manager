import { describe, expect, it } from 'vitest'
import { assignmentCreateInput } from '../src/modules/assignment/assignment.input'

describe('作业时间输入边界', () => {
  const body = { title: '作业', openAt: '2026-10-26T09:00:00+08:00', dueAt: '2026-10-26T18:00:00+08:00', closeAt: '2026-10-26T18:00:00+08:00' }
  it('明确偏移量固定时间点，截止等于关闭合法', () => {
    const parsed = assignmentCreateInput(body)
    expect(parsed.openAt.toISOString()).toBe('2026-10-26T01:00:00.000Z')
    expect(parsed.dueAt).toEqual(parsed.closeAt)
  })
  it('无时区输入被拒绝，存量Date合并仍保留毫秒', () => {
    expect(() => assignmentCreateInput({ ...body, openAt: '2026-10-26T09:00' })).toThrow('必须包含明确时区')
    const openAt = new Date('2026-10-26T01:00:00.123Z')
    expect(assignmentCreateInput({ ...body, openAt }).openAt).toEqual(openAt)
  })
  it('截止不能早于或等于开放，关闭不能早于截止', () => {
    expect(() => assignmentCreateInput({ ...body, dueAt: body.openAt })).toThrow('截止时间必须晚于开放时间')
    expect(() => assignmentCreateInput({ ...body, closeAt: body.openAt })).toThrow('关闭时间不能早于截止时间')
  })
})
