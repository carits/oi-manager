import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { RuntimeProcessIdentitySchema } from '@oi-manager/contracts'
import { captureProcessIdentity, processIdentitySnapshot } from '../src/modules/system/release-identity'
import { createBackgroundReporter } from '../src/modules/system/background-status'

vi.mock('../src/lib/logger', () => ({ default: { warn: vi.fn() } }))
const roots: string[] = []
afterEach(() => { for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }); vi.unstubAllEnvs() })
function fixture(component = 'api') {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'oi-runtime-unit-')); roots.push(root)
  const file = path.join(root, 'release-identity.json'), identity = { schemaVersion: 1, component, releaseId: 'a'.repeat(64), commit: 'c'.repeat(40) }
  fs.writeFileSync(file, JSON.stringify(identity), { mode: 0o600 })
  return { root, file, identity }
}

describe('启动运行身份的隔离文件契约', () => {
  it('捕获后替换磁盘清单不会改变当前进程的身份', () => {
    const f = fixture(), captured = captureProcessIdentity('api', 0, f.file)
    fs.writeFileSync(f.file, JSON.stringify({ ...f.identity, releaseId: 'b'.repeat(64), commit: 'd'.repeat(40) }))
    const current = RuntimeProcessIdentitySchema.parse(processIdentitySnapshot(captured))
    expect(current.releaseId).toBe(f.identity.releaseId); expect(current.commit).toBe(f.identity.commit); expect(current.pid).toBe(process.pid)
    expect(Object.isFrozen(captured)).toBe(true); expect(Object.isFrozen(captured.release)).toBe(true)
    const next = captureProcessIdentity('api', 0, f.file)
    expect(next.release?.releaseId).toBe('b'.repeat(64)); expect(next.processBootId).not.toBe(captured.processBootId)
  })
  it('缺失或非法清单不借用环境与软件包版本，也不泄漏文件内容', () => {
    const f = fixture(); fs.unlinkSync(f.file)
    vi.stubEnv('RELEASE_REVISION', 'e'.repeat(40)); vi.stubEnv('OPS_BOE_API_RELEASE_ID', 'f'.repeat(64))
    expect(processIdentitySnapshot(captureProcessIdentity('api', 0, f.file))).toMatchObject({ identityStatus: 'missing', releaseId: null, commit: null })
    fs.writeFileSync(f.file, JSON.stringify({ ...f.identity, unexpected: 'isolated-secret-not-for-response' }), { mode: 0o600 })
    const invalid = processIdentitySnapshot(captureProcessIdentity('api', 0, f.file))
    expect(invalid).toMatchObject({ identityStatus: 'invalid', releaseId: null, commit: null }); expect(JSON.stringify(invalid)).not.toContain('isolated-secret')
  })
  it('组件错配及超过四 KiB的内容保持未知', () => {
    const f = fixture('scheduler'); expect(captureProcessIdentity('api', 0, f.file).identityStatus).toBe('invalid')
    fs.writeFileSync(f.file, ' '.repeat(4097)); expect(captureProcessIdentity('scheduler', 0, f.file).identityStatus).toBe('invalid')
  })
  it('同一后台捕获在排空各阶段保留启动身份与实例编号', () => {
    const f = fixture('executor'), captured = captureProcessIdentity('executor', 3, f.file)
    for (const state of ['running', 'draining', 'drained'] as const) expect(RuntimeProcessIdentitySchema.parse(processIdentitySnapshot(captured, state))).toMatchObject({ component: 'executor', instance: 3, processBootId: captured.processBootId, releaseId: f.identity.releaseId, state })
    expect(() => captureProcessIdentity('executor', 16, f.file)).toThrow(); expect(() => captureProcessIdentity('scheduler', 1, f.file)).toThrow()
  })
  it('Linux 起点来自实际内核，不以随机 UUID 代替 PID 起点', () => {
    const f = fixture(), captured = captureProcessIdentity('api', 0, f.file)
    if (process.platform === 'linux') {
      const stat = fs.readFileSync('/proc/self/stat', 'utf8')
      expect(captured.kernelBootId).toBe(fs.readFileSync('/proc/sys/kernel/random/boot_id', 'utf8').trim())
      expect(captured.processStartTicks).toBe(stat.slice(stat.lastIndexOf(')') + 1).trim().split(/\s+/)[19])
    } else { expect(captured.kernelBootId).toBeNull(); expect(captured.processStartTicks).toBeNull() }
  })
  it('非法运维目录只使后台身份不可用，不阻断任何状态阶段', () => {
    vi.stubEnv('OPS_BACKGROUND_STATE_ROOT', 'invalid-relative-directory')
    const reporter = createBackgroundReporter('scheduler')
    for (const state of ['running', 'draining', 'drained'] as const) expect(() => reporter.write(state)).not.toThrow()
  })
})
