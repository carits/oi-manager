import { describe, expect, it } from 'vitest'
import { JUDGE_CAPABILITIES, JUDGE_PROTOCOL_VERSION, isCompatibleJudgeRegistration } from './index'

const registration = { judgeId: 'test-judge', judgeVersion: '1.0.0', protocolVersion: JUDGE_PROTOCOL_VERSION, capabilities: [...JUDGE_CAPABILITIES], languages: ['cpp17'] }
describe('独立 Judge 注册契约', () => {
  it('接受完整的当前协议节点', () => expect(isCompatibleJudgeRegistration(registration)).toBe(true))
  it('拒绝缺失版本、过旧及超前协议', () => {
    for (const protocolVersion of [undefined, 0, 2, '1', 1.5]) {
      expect(isCompatibleJudgeRegistration({ ...registration, protocolVersion })).toBe(false)
    }
  })
  it('拒绝缺少执行能力的节点', () => {
    for (const capability of JUDGE_CAPABILITIES) {
      expect(isCompatibleJudgeRegistration({ ...registration, capabilities: registration.capabilities.filter(value => value !== capability) })).toBe(false)
    }
  })
  it('拒绝不完整或异常注册信息', () => {
    for (const value of [null, {}, { ...registration, judgeVersion: '' }, { ...registration, languages: [] }, { ...registration, judgeId: '' }]) {
      expect(isCompatibleJudgeRegistration(value)).toBe(false)
    }
  })
})
