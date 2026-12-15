export function activityDuration(seconds?: number | null) {
  if (seconds == null || !Number.isFinite(seconds) || seconds < 0) return '未设置'
  const days = Math.floor(seconds / 86400)
  const hours = Math.floor(seconds / 3600) % 24
  const minutes = Math.floor(seconds / 60) % 60
  const rest = Math.floor(seconds) % 60
  return [days && days + ' 天', hours && hours + ' 小时', minutes && minutes + ' 分钟', rest && rest + ' 秒'].filter(Boolean).join(' ') || '0 秒'
}

export function activityClock(seconds: number) {
  const total = Math.max(0, Math.floor(seconds))
  const days = Math.floor(total / 86400)
  const time = [Math.floor(total / 3600) % 24, Math.floor(total / 60) % 60, total % 60]
    .map(n => String(n).padStart(2, '0')).join(':')
  return (days ? days + ' 天 ' : '') + time
}

export function activityPeriod(start?: string | null, end?: string | null) {
  const format = (date: Date, withDate: boolean) => date.toLocaleString('zh-CN', {
    ...(withDate ? { year: 'numeric', month: 'numeric', day: 'numeric' } as const : {}),
    hour: '2-digit', minute: '2-digit', hour12: false,
  })
  const a = new Date(start || '')
  const b = new Date(end || '')
  if (!Number.isFinite(a.getTime())) return Number.isFinite(b.getTime()) ? '结束于 ' + format(b, true) : '时间未记录'
  if (!Number.isFinite(b.getTime())) return '开始于 ' + format(a, true)
  return format(a, true) + ' 至 ' + format(b, a.toDateString() !== b.toDateString())
}
