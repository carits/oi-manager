import { expect, it } from 'vitest'
import { activityClock, activityDuration, activityPeriod } from './activityTime'
import { localDateTimeToIso, toLocalDateTimeInput } from './localDateTime'

it('按天显示长时段，保留不足一天的时分秒', () => {
  expect(activityDuration(604800)).toBe('7 天')
  expect(activityDuration(90060)).toBe('1 天 1 小时 1 分钟')
  expect(activityClock(90060)).toBe('1 天 01:01:00')
  expect(activityClock(-2)).toBe('00:00:00')
  expect(activityDuration(null)).toBe('未设置')
})
it('本地表单时间往返，跨日保留结束日期', () => {
  const date = new Date(2026, 11, 15, 22, 30)
  expect(toLocalDateTimeInput(date)).toBe('2026-12-15T22:30')
  expect(localDateTimeToIso(toLocalDateTimeInput(date))).toBe(date.toISOString())
  expect(activityPeriod(date.toISOString(), '2026-12-15T23:30')).toMatch(/至 23:30$/)
  expect(activityPeriod(date.toISOString(), '2026-12-16T00:30')).toContain('2026/12/16')
})
