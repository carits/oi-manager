/** 表单使用浏览器当地时间；网络边界始终传输明确的 UTC 时间点。 */
export function toLocalDateTimeInput(value?: string | Date | null) {
  if (!value) return ''
  const date = new Date(value)
  if (!Number.isFinite(date.getTime())) return ''
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16)
}

export function localDateTimeToIso(value: string) {
  if (!value) return ''
  const date = new Date(value)
  return Number.isFinite(date.getTime()) ? date.toISOString() : ''
}

export function localDateTimeZoneLabel() {
  return `时间按 ${Intl.DateTimeFormat().resolvedOptions().timeZone} 设置`
}
