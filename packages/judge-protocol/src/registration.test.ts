import { describe, expect, it } from 'vitest'
import { INTERACTIVE_STD_PREFLIGHT_CAPABILITY, JUDGE_OPTIONAL_CAPABILITIES, STD_FIXTURE_CHECKER_CAPABILITY } from './index'
import { JUDGE_CAPABILITIES, JUDGE_PROTOCOL_RANGE, JUDGE_PROTOCOL_VERSION, isCompatibleJudgeRegistration, supportsDatasetReplication, supportsSingleHomeCapacity, supportsSingleHomeInventory, SINGLE_HOME_INVENTORY_CAPABILITY } from './index'

const registration = { judgeId: 'test-judge', judgeVersion: '1.0.0', protocolVersion: JUDGE_PROTOCOL_VERSION, capabilities: [...JUDGE_CAPABILITIES], languages: ['cpp17'] }
describe('独立 Judge 注册契约', () => {
  it('接受完整的当前协议节点', () => expect(isCompatibleJudgeRegistration(registration)).toBe(true))
  it('交互 STD 预检能力不改变基础注册要求', () => {
    expect(JUDGE_OPTIONAL_CAPABILITIES).toContain(INTERACTIVE_STD_PREFLIGHT_CAPABILITY)
    expect(JUDGE_OPTIONAL_CAPABILITIES).toContain(STD_FIXTURE_CHECKER_CAPABILITY)
    expect(isCompatibleJudgeRegistration(registration)).toBe(true)
    expect(isCompatibleJudgeRegistration({ ...registration,
      capabilities: [...registration.capabilities, INTERACTIVE_STD_PREFLIGHT_CAPABILITY, STD_FIXTURE_CHECKER_CAPABILITY] })).toBe(true)
  })
  it('仅接受规范的启动制品身份，旧节点可省略', () => {
    expect(isCompatibleJudgeRegistration({ ...registration, releaseId: 'a'.repeat(64) })).toBe(true)
    for (const releaseId of ['', 'A'.repeat(64), 'a'.repeat(63), 42])
      expect(isCompatibleJudgeRegistration({ ...registration, releaseId })).toBe(false)
  })
  it('拒绝缺失版本、过旧及超前协议', () => {
    for (const protocolVersion of [undefined, 0, 4, '1', 1.5]) {
      expect(isCompatibleJudgeRegistration({ ...registration, protocolVersion })).toBe(false)
    }
  })
  it('拒绝缺少执行能力的节点', () => {
    for (const capability of JUDGE_CAPABILITIES) {
      expect(isCompatibleJudgeRegistration({ ...registration, capabilities: registration.capabilities.filter(value => value !== capability) })).toBe(false)
    }
  })
  it('保留 v1 六项基础能力与 v2 的复制能力可选兼容窗口', () => {
    expect(JUDGE_PROTOCOL_VERSION).toBe(3)
    expect(JUDGE_PROTOCOL_RANGE).toEqual({ minimum: 1, maximum: 3 })
    expect(JUDGE_CAPABILITIES).toHaveLength(6)
    for (const protocolVersion of [1, 2]) {
      expect(isCompatibleJudgeRegistration({ ...registration, protocolVersion })).toBe(true)
      expect(supportsDatasetReplication({ ...registration, protocolVersion })).toBe(false)
    }
  })
  it('远程数据模式同时要求 v2、基础能力与 dataset_replication_v1', () => {
    const capabilities = [...registration.capabilities, 'dataset_replication_v1']
    expect(supportsDatasetReplication({ ...registration, protocolVersion: 1, capabilities })).toBe(false)
    expect(supportsDatasetReplication({ ...registration, protocolVersion: 2, capabilities })).toBe(true)
    expect(supportsDatasetReplication({ ...registration, capabilities: ['dataset_replication_v1'] })).toBe(false)
    expect(supportsDatasetReplication(null)).toBe(false)
  })
  it('单 Home 节点要求协议3、复制能力与进程启动身份', () => {
    const home = { ...registration, processBootId: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', capabilities: [...registration.capabilities, 'dataset_replication_v1', 'single_home_capacity_v1'] }
    expect(supportsSingleHomeCapacity(home)).toBe(true)
    for (const changes of [{ protocolVersion: 2 }, { processBootId: undefined }, { capabilities: registration.capabilities }]) expect(supportsSingleHomeCapacity({ ...home, ...changes })).toBe(false)
  })
  it('固定 Home 库存节点要求协议3、库存能力与进程启动身份', () => {
    const home = { ...registration, processBootId: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', capabilities: [...registration.capabilities, SINGLE_HOME_INVENTORY_CAPABILITY] }
    expect(supportsSingleHomeInventory(home)).toBe(true)
    for (const changes of [{ protocolVersion: 2 }, { processBootId: undefined }, { capabilities: registration.capabilities }]) expect(supportsSingleHomeInventory({ ...home, ...changes })).toBe(false)
  })
  it('拒绝不完整或异常注册信息', () => {
    for (const value of [null, {}, { ...registration, judgeVersion: '' }, { ...registration, languages: [] }, { ...registration, judgeId: '' }]) {
      expect(isCompatibleJudgeRegistration(value)).toBe(false)
    }
  })
})
