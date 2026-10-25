import { describe, expect, it } from 'vitest'
import { generateStatementTags, statementHash } from '../src/modules/problem/problem-tags-rules'
import { isAutomaticallyMaintained } from '../src/modules/problem/problem-tags-freshness'
describe('保守题面规则与自动归属', () => {
  it.each([
    '输入两个正整数，输出它们的最大公约数。',
    '给定一个字符串，统计其中有多少个字符 a。字符串最大长度为 1000。',
    '输入一个字符串作为选手编号，输出该选手的积分。',
    '# 题目描述\n计算两个数之和。\n# 数据范围\n输出的值最大为 1000。',
  ])('约束和固定术语不是最优化：%s', text => {
    expect(generateStatementTags(text).map(item => item.code)).not.toContain('Q.OPTIMIZE')
  })
  it('字符串编号不构成核心结构', () => {
    expect(generateStatementTags('输入一个字符串作为选手编号，输出该选手的积分。').map(item => item.code)).not.toContain('S.STRING')
  })
  it('真实任务可跨维度生效，不被前两个任务标签截断', () => {
    const rows = generateStatementTags('统计字符串中有多少个字符 a。求最小成本。构造一个满足条件的字符串。')
    expect(rows.map(item => item.code)).toEqual(expect.arrayContaining(['Q.COUNT', 'Q.OPTIMIZE', 'Q.CONSTRUCT', 'S.STRING']))
    expect(new Set(rows.map(item => item.code)).size).toBe(rows.length)
  })
  it('记录原文摘要和可定位证据，不推断算法或学习用途', () => {
    const text = '背景说明。\n请计算字符串中出现的字符数量。'
    const rows = generateStatementTags(text)
    expect(rows.length).toBeGreaterThan(0)
    for (const row of rows) {
      const evidence = row.evidence.generation
      expect(evidence.inputHash).toBe(statementHash(text))
      expect(text.slice(evidence.start, evidence.end).trim()).toBe(row.evidence.statement)
      expect(row.code).toMatch(/^[QS]\./)
    }
  })
  function automatic() {
    const evidence = generateStatementTags('求最小成本。')[0].evidence
    return { scopeKey: 'problem', source: 'IMPORTED', role: 'SECONDARY', reviewedBy: null, reviewedAt: null,
      evidence, Tag: { code: 'Q.OPTIMIZE', dimension: 'Q' },
      Evaluations: [{ evaluatorRole: 'automatic', decision: 'APPROVED', evidenceSnapshot: evidence }] }
  }
  it('只有生成证据与最后评价一致才归自动维护', () => {
    expect(isAutomaticallyMaintained(automatic() as never)).toBe(true)
    expect(isAutomaticallyMaintained({ ...automatic(), Evaluations: [] } as never)).toBe(false)
    expect(isAutomaticallyMaintained({ ...automatic(), reviewedBy: 3 } as never)).toBe(false)
    expect(isAutomaticallyMaintained({ ...automatic(), source: 'MANUAL' } as never)).toBe(false)
    expect(isAutomaticallyMaintained({ ...automatic(), Evaluations: [{ evaluatorRole: 'platform_admin', decision: 'APPROVED' }] } as never)).toBe(false)
    expect(isAutomaticallyMaintained({ ...automatic(), evidence: { statement: '人工修订' } } as never)).toBe(false)
  })
})
