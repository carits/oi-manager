import { describe, expect, it } from 'vitest'
import {
  FETCHABLE_PLATFORMS,
  OJ_PLATFORMS_NO_ALL,
  getOjProblemUrl,
  getOjPlatformLabel,
  ojPlatformDisplayName,
  normalizeOjPlatformKey,
} from './oj-platforms'

describe('canonical OJ platform registry', () => {
  it('contains unique canonical keys and derives the fetch list', () => {
    const keys = OJ_PLATFORMS_NO_ALL.map(platform => platform.value)
    expect(new Set(keys).size).toBe(keys.length)
    expect(FETCHABLE_PLATFORMS.map(platform => platform.value)).toContain('ojuz')
    expect(FETCHABLE_PLATFORMS.map(platform => platform.value)).not.toContain('oj.uz')
  })

  it('normalizes historical aliases for labels and problem links', () => {
    expect(normalizeOjPlatformKey('oj.uz')).toBe('ojuz')
    expect(normalizeOjPlatformKey('LOJ')).toBe('libreoj')
    expect(getOjPlatformLabel('oj.uz')).toBe('oj.uz')
    expect(getOjProblemUrl('oj.uz', 'JOI20_ho_t1')).toBe('https://oj.uz/problem/view/JOI20_ho_t1')
    expect(getOjProblemUrl('loj', '100')).toBe('https://loj.ac/p/100')
  })

  it('builds structured Codeforces and AtCoder links without fake fallbacks', () => {
    expect(getOjProblemUrl('codeforces', '1454E')).toBe('https://codeforces.com/problemset/problem/1454/E')
    expect(getOjProblemUrl('atcoder', 'abc300_a')).toBe('https://atcoder.jp/contests/abc300/tasks/abc300_a?lang=en')
    expect(getOjProblemUrl('unknown', '1')).toBeNull()
  })

  it('统一显示信奥一本通并生成精确题号链接', () => {
    expect(normalizeOjPlatformKey('信奥一本通')).toBe('ybt')
    expect(normalizeOjPlatformKey('一本通')).toBe('ybt')
    expect(getOjPlatformLabel('ybt')).toBe('信奥一本通')
    expect(FETCHABLE_PLATFORMS.map(item => item.value)).toContain('ybt')
    expect(getOjProblemUrl('ybt', '1000')).toBe('https://ybt.ssoier.cn/problem_show.php?pid=1000')
    expect(getOjProblemUrl('ybt', '1000&pid=2')).toBeNull()
    expect(getOjProblemUrl('luogu', 'P1001')).toBe('https://www.luogu.com.cn/problem/P1001')
  })

  it('does not expose an unknown platform key', () => {
    expect(ojPlatformDisplayName('FUTURE_INTERNAL_VALUE')).toBe('平台未标注')
  })
})
