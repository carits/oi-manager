import { describe, expect, it } from 'vitest'
import { externalRatingSummary } from '../src/modules/problem/problem-difficulty.service'

describe('外部评级公开摘要', () => {
  it('只投影已注册来源和值，不暴露观察历史与管理证据', () => {
    expect(externalRatingSummary({ codeforces: { value: 1800, observations: [{ privateNote: '不能返回' }], actorUserId: 99 }, luogu: { value: '提高+/省选-' }, carits: { value: '内部意见' }, secret: { value: '隐藏来源' } })).toEqual([{ platform: 'codeforces', value: '1800' }, { platform: 'luogu', value: '提高+/省选-' }])
  })
  it('异常值不回退为平台难度，也不透传结构化数据', () => {
    expect(externalRatingSummary(null)).toEqual([])
    expect(externalRatingSummary({ luogu: { value: { private: '不公开' } }, codeforces: 'x'.repeat(81) })).toEqual([])
  })
})
