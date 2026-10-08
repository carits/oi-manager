import { z } from 'zod'

export const contestCapacityPlanSchema = z.object({
  homes: z.array(z.object({
    judgeId: z.string().min(1).max(128),
    expectedSubmissionsPerSecond: z.number().finite().min(0).max(100_000),
  }).strict()).max(1000),
  languages: z.array(z.string().min(1).max(128)).min(1).max(100),
  safetyFactor: z.number().finite().min(1).max(10).default(1.3),
  maxPressure: z.number().finite().gt(0).max(0.95).default(0.8),
}).strict().superRefine((value, ctx) => {
  if (new Set(value.homes.map(home => home.judgeId)).size !== value.homes.length)
    ctx.addIssue({ code: 'custom', message: '节点峰值不可重复' })
  if (new Set(value.languages).size !== value.languages.length)
    ctx.addIssue({ code: 'custom', message: '比赛语言不可重复' })
})
export type ContestCapacityPlan = z.infer<typeof contestCapacityPlanSchema>

// 只作规划风险评估；它不能代替同执行配额的压测，也不保证没有排队。
export function assessContestHomeCapacity(input: {
  slots: number | null; queue: number; occupied: number; serviceTimesMs: number[]
  peak: number | undefined; safetyFactor: number; maxPressure: number
}) {
  const samples = input.serviceTimesMs.filter(value => Number.isFinite(value) && value > 0)
  const base = { queue: input.queue, occupiedSlots: input.occupied, effectiveSlots: input.slots, sampleCount: samples.length }
  if (!Number.isInteger(input.slots) || !input.slots || input.slots < 1)
    return { ...base, status: 'unassessed' as const, reason: 'EXECUTION_SLOTS_UNCONFIRMED', pressure: null, meanServiceTimeMs: null, estimatedQueueDrainSeconds: null }
  if (input.peak === undefined || !Number.isFinite(input.peak) || input.peak < 0 || samples.length < 5)
    return { ...base, status: 'unassessed' as const, reason: input.peak === undefined ? 'EXPECTED_LOAD_UNKNOWN' : 'MEASURED_THROUGHPUT_INSUFFICIENT', pressure: null, meanServiceTimeMs: null, estimatedQueueDrainSeconds: null }
  const meanServiceTimeMs = samples.reduce((sum, time) => sum + time, 0) / samples.length
  const pressure = input.peak * meanServiceTimeMs / 1000 * input.safetyFactor / input.slots
  const saturated = input.occupied >= input.slots
  return { ...base, status: pressure > input.maxPressure || saturated ? 'risk' as const : 'pass' as const,
    reason: saturated ? 'EXECUTION_CAPACITY_BUSY' : pressure > input.maxPressure ? 'CONTEST_HOME_LOAD_RISK' : null,
    pressure, meanServiceTimeMs, estimatedQueueDrainSeconds: (input.queue + input.occupied) * meanServiceTimeMs / 1000 / input.slots }
}
