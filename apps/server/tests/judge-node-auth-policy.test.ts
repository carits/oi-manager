import { describe, it, expect } from 'vitest'
import { parseJudgeNodeCredentials, authenticateJudgeNode } from '../src/modules/judge/domain/judge-node-auth.policy'
describe('单 Home 节点凭据', () => {
  const a = 'a'.repeat(48), b = 'b'.repeat(48)
  it('凭据只允许其绑定的节点，不能伪装其他 judgeId', () => {
    const keys = parseJudgeNodeCredentials(JSON.stringify({ a, b }))
    expect(authenticateJudgeNode(keys, { judgeId: 'a', token: a })).toBe('a')
    expect(authenticateJudgeNode(keys, { judgeId: 'b', token: a })).toBeNull()
    expect(authenticateJudgeNode(keys, { judgeId: 'missing', token: b })).toBeNull()
    expect(authenticateJudgeNode(keys, { token: a })).toBeNull()
  })
  it('没有凭据、复用共享密钥和弱密钥不能启用 strict', () => {
    for (const input of [undefined, '[]', '{}', '{', JSON.stringify({ a: 'short' }), JSON.stringify({ a, b: a })])
      expect(() => parseJudgeNodeCredentials(input)).toThrow()
  })
})
