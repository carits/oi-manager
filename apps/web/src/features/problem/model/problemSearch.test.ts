import { describe, expect, it } from 'vitest'
import { parseProblemSearchInput } from '@oi-manager/shared'

describe('题库题号搜索输入', () => {
  it.each([
    ['1037', { platform: null, problemId: '1037', qualified: false }],
    ['  P1001  ', { platform: null, problemId: 'P1001', qualified: false }],
    ['Codeforces: 123A', { platform: 'codeforces', problemId: '123A', qualified: true }],
    ['Carits平台　1037', { platform: 'carits', problemId: '1037', qualified: true }],
    ['OpenJudge 百炼 1000', { platform: 'openj_bailian', problemId: '1000', qualified: true }],
  ] as const)('解析 %s', (input, expected) => {
    expect(parseProblemSearchInput(input)).toMatchObject({ text: input.trim().replace(/\u3000/g, ' '), ...expected })
  })

  it('空输入不创建查询条件', () => {
    expect(parseProblemSearchInput('　 ')).toBeNull()
    expect(parseProblemSearchInput(undefined)).toBeNull()
  })

  it('未知平台前缀按普通关键词处理，不扩大查询范围', () => {
    expect(parseProblemSearchInput('Unknown: 1037')).toMatchObject({
      platform: null,
      problemId: 'Unknown: 1037',
      qualified: false,
    })
  })
})
