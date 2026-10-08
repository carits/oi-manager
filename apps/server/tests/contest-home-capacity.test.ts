import { describe, expect, it } from 'vitest'
import { assessContestHomeCapacity, contestCapacityPlanSchema } from '../src/modules/judge/application/contest-home-capacity.policy'

const baseline = { slots: 4, queue: 8, occupied: 1, serviceTimesMs: [1000, 1000, 1000, 1000, 1000], peak: 1, safetyFactor: 1.3, maxPressure: 0.8 }
describe('比赛唯一 Home 聚合容量规划', () => {
  it('未提供预期负载不冒充通过', () => {
    expect(assessContestHomeCapacity({ ...baseline, peak: undefined })).toMatchObject({ status: 'unassessed', reason: 'EXPECTED_LOAD_UNKNOWN', pressure: null })
  })
  it('缺少有效样本和执行槽不冒充通过', () => {
    expect(assessContestHomeCapacity({ ...baseline, serviceTimesMs: [1000, -2, NaN] }).status).toBe('unassessed')
    expect(assessContestHomeCapacity({ ...baseline, slots: null }).status).toBe('unassessed')
  })
  it('使用同 Home 全部比赛题目的负载，而不是逐题独立绿灯', () => {
    expect(assessContestHomeCapacity(baseline)).toMatchObject({ status: 'pass', pressure: 0.325, estimatedQueueDrainSeconds: 2.25 })
    expect(assessContestHomeCapacity({ ...baseline, peak: 3 })).toMatchObject({ status: 'risk', reason: 'CONTEST_HOME_LOAD_RISK' })
  })
  it('当前执行槽已占满即使预测负载小也报告繁忙', () => {
    expect(assessContestHomeCapacity({ ...baseline, occupied: 4, peak: 0 })).toMatchObject({ status: 'risk', reason: 'EXECUTION_CAPACITY_BUSY' })
  })
  it('只接受固定参数，不允许重复 Home、未知字段、负负载或取消安全系数', () => {
    const valid = { homes: [{ judgeId: 'a', expectedSubmissionsPerSecond: 1 }], languages: ['cpp17'] }
    expect(contestCapacityPlanSchema.parse(valid)).toMatchObject({ safetyFactor: 1.3, maxPressure: 0.8 })
    for (const bad of [{ ...valid, homes: [...valid.homes, ...valid.homes] }, { ...valid, migrate: true },
      { ...valid, safetyFactor: 0 }, { ...valid, maxPressure: 1 }, { ...valid, languages: [] },
      { ...valid, homes: [{ judgeId: 'a', expectedSubmissionsPerSecond: -1 }] }]) expect(contestCapacityPlanSchema.safeParse(bad).success).toBe(false)
  })
})
