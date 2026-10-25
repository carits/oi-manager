import { describe, expect, it } from 'vitest'
import { tagDimensionLabel } from './problemTagPresentation'

describe('标签六维规范文案', () => {
  it.each([['K', '知识'], ['S', '问题结构'], ['T', '解题技术'], ['P', '思维模式'], ['Q', '任务类型'], ['L', '学习用途']])('%s 展示为 %s', (dimension, label) => {
    expect(tagDimensionLabel(dimension)).toBe(label)
  })
  it('未知维度使用业务兜底文案，不暴露原枚举', () => {
    expect(tagDimensionLabel('PRIVATE_INTERNAL_DIMENSION')).toBe('其他维度')
  })
})
