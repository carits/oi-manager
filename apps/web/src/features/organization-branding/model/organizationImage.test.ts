import { describe, expect, it } from 'vitest'
import { brandingImageError, clampLogoAspect, logoCanvasSize } from './organizationImage'
import { publicErrorMessage } from '@/lib/humanErrors'

describe('学校品牌画布', () => {
  it('自定义比例导出后仍落在服务端允许范围内，包括最窄和最宽边界', () => {
    for (let index = 0; index <= 620; index++) {
      const aspect = 1.8 + index / 100
      const { width, height } = logoCanvasSize(aspect)
      expect(width / height).toBeGreaterThanOrEqual(1.8)
      expect(width / height).toBeLessThanOrEqual(8)
      expect(height).toBeGreaterThanOrEqual(128)
      expect(Math.abs(width / height - aspect)).toBeLessThan(0.03)
    }
    expect(logoCanvasSize(1.8)).toEqual({ width: 1600, height: 888 })
    expect(logoCanvasSize(8)).toEqual({ width: 1600, height: 200 })
    expect(logoCanvasSize(2.75)).toEqual({ width: 1600, height: 582 })
  })

  it('只在超出允许范围时给原图增加留白，不强制套用常用比例', () => {
    expect(clampLogoAspect(900 / 650)).toBe(1.8)
    expect(clampLogoAspect(600 / 92)).toBeCloseTo(600 / 92)
    expect(clampLogoAspect(2.75)).toBe(2.75)
    expect(clampLogoAspect(12)).toBe(8)
    expect(clampLogoAspect(Number.NaN)).toBe(4)
  })

  it('已知图片处理错误可以安全呈现给用户', () => {
    expect(publicErrorMessage(brandingImageError('图片无法解码，请更换图片'), '处理失败')).toBe('图片无法解码，请更换图片')
  })
})
