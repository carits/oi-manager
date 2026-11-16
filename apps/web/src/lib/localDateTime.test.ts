import { afterEach, describe, expect, it } from 'vitest'
import { CreateAssignmentBodySchema, isAssignmentRequirementSatisfied } from '@oi-manager/contracts'
import { localDateTimeToIso, toLocalDateTimeInput } from './localDateTime'
const originalZone = process.env.TZ
afterEach(() => { if (originalZone) process.env.TZ = originalZone; else delete process.env.TZ })
describe('作业时间与完成语义', () => {
  it('上海表单提交UTC时间，服务器时区变化不改变时间点', () => {
    process.env.TZ = 'Asia/Shanghai'
    const wire = localDateTimeToIso('2026-10-26T09:00')
    expect(wire).toBe('2026-10-26T01:00:00.000Z')
    expect(toLocalDateTimeInput(wire)).toBe('2026-10-26T09:00')
    process.env.TZ = 'UTC'
    expect(new Date(wire).toISOString()).toBe('2026-10-26T01:00:00.000Z')
    expect(toLocalDateTimeInput(wire)).toBe('2026-10-26T01:00')
  })
  it('拒绝无时区请求并允许UTC或明确偏移量', () => {
    const body = {
      workflowVersion: 'PRACTICE_V1' as const,
      intent: 'publish' as const,
      title: '作业',
      deadlineAt: '2026-10-26T01:00:00Z',
      recipientMembershipIds: [1],
      problems: [{ problemId: 1, required: true, goal: { type: 'AC' as const } }],
    }
    expect(CreateAssignmentBodySchema.safeParse(body).success).toBe(true)
    expect(CreateAssignmentBodySchema.safeParse({ ...body, deadlineAt: '2026-10-26T09:00:00+08:00' }).success).toBe(true)
    expect(CreateAssignmentBodySchema.safeParse({ ...body, deadlineAt: '2026-10-26T09:00' }).success).toBe(false)
  })
  it('免做满足要求，但不能伪装成实际完成或未开始', () => {
    expect(['COMPLETED', 'EXEMPT'].every(isAssignmentRequirementSatisfied)).toBe(true)
    expect(isAssignmentRequirementSatisfied('NOT_STARTED')).toBe(false)
    expect(isAssignmentRequirementSatisfied(undefined)).toBe(false)
  })
})
