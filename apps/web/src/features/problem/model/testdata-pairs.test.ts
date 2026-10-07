import { describe, expect, it } from 'vitest'
import { inspectTestdataPairs } from '@oi-manager/contracts'

describe('测试数据唯一配对', () => {
  it('乱序文件仍按确定顺序匹配目录与扩展名', () => {
    expect(inspectTestdataPairs(['output/10.ans', 'input/2.in', 'input/10.in', 'output/2.out']).pairs).toEqual([
      { input: 'input/2.in', output: 'output/2.out' }, { input: 'input/10.in', output: 'output/10.ans' },
    ])
  })
  it('同名 out 与 ans 同时存在时不猜测答案', () => {
    expect(inspectTestdataPairs(['1.in', '1.ans', '1.out'])).toMatchObject({ pairs: [], issues: [{ key: '1', kind: 'ambiguous' }] })
  })
  it('缺输入、缺答案与大小写重复都明确列为问题', () => {
    const result = inspectTestdataPairs(['a.in', 'b.out', 'c.in', 'C.IN', 'c.out'])
    expect(result.pairs).toEqual([])
    expect(result.issues.map(item => item.kind)).toEqual(['missing_output', 'missing_input', 'ambiguous'])
  })
  it('不把配置和无关附件变为测试点', () => {
    expect(inspectTestdataPairs(['config.yaml', 'notes.md', 'readme.txt'])).toEqual({ pairs: [], issues: [] })
  })
})
