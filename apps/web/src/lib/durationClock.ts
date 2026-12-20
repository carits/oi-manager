export const MAX_TRAINING_DURATION_MINUTES = 365 * 24 * 60

export function formatDurationClock(totalMinutes: number): string {
  if (!Number.isFinite(totalMinutes) || totalMinutes <= 0) return ''
  const whole = Math.round(totalMinutes)
  const hours = Math.floor(whole / 60)
  const minutes = whole % 60
  return `${hours}:${String(minutes).padStart(2, '0')}`
}

/**
 * 解析 `HH:MM`、`HH:MM:SS` 或纯整数（按分钟）为总分钟数；无效时返回 null。
 */
export function parseDurationClock(raw: string): number | null {
  const trimmed = raw.trim()
  if (!trimmed) return null
  if (/^\d+$/.test(trimmed)) {
    const minutes = Number(trimmed)
    return Number.isFinite(minutes) && minutes > 0 ? minutes : null
  }
  const match = trimmed.match(/^(\d+)\s*:\s*(\d{1,2})(?:\s*:\s*(\d{1,2}))?$/)
  if (!match) return null
  const hours = Number(match[1])
  const minutes = Number(match[2])
  const seconds = match[3] ? Number(match[3]) : 0
  if (minutes >= 60 || seconds >= 60) return null
  const total = hours * 60 + minutes + (seconds > 0 ? Math.ceil(seconds / 60) : 0)
  return total > 0 ? total : null
}

function pad2(value: number) {
  return String(value).padStart(2, '0')
}

export function formatDateTimeMinute(value?: string | Date | null, short = false): string {
  if (!value) return '—'
  const date = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(date.getTime())) return '—'
  const datePart = short
    ? `${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`
    : `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`
  return `${datePart} ${pad2(date.getHours())}:${pad2(date.getMinutes())}`
}

export function toDateTimeLocalString(date: Date): string {
  if (Number.isNaN(date.getTime())) return ''
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}T${pad2(date.getHours())}:${pad2(date.getMinutes())}`
}
