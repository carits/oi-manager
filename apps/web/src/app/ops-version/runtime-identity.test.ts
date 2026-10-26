import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { RuntimeProcessIdentitySchema } from '@oi-manager/contracts'
import { captureWebIdentity, initializeWebIdentity } from './runtime-identity'
import { GET } from './route'

const roots: string[] = []
afterEach(() => { delete (globalThis as unknown as Record<symbol, unknown>)[Symbol.for('oi-manager.runtime-identity')]; vi.restoreAllMocks(); for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }) })
function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'oi-web-runtime-unit-')); roots.push(root)
  const file = path.join(root, 'release-identity.json'), identity = { schemaVersion: 1, component: 'web', releaseId: 'a'.repeat(64), commit: 'c'.repeat(40) }
  fs.writeFileSync(file, JSON.stringify(identity), { mode: 0o600 }); return { root, file, identity }
}
describe('Web 启动身份与真实入口的隔离契约', () => {
  it('启动钩子未注册时请求保持未知，不临时从磁盘补一个绿色版本', async () => {
    const f = fixture(); vi.spyOn(process, 'cwd').mockReturnValue(f.root)
    const response = await GET(); expect(response.status).toBe(503); expect(response.headers.get('Cache-Control')).toBe('no-store')
    expect(RuntimeProcessIdentitySchema.parse(await response.json())).toMatchObject({ identityStatus: 'uninitialized', releaseId: null, commit: null, processBootId: null, pid: null })
  })
  it('缺失、错组件和超限清单都只报告未知', () => {
    const f = fixture(); fs.unlinkSync(f.file); expect(captureWebIdentity(f.root)).toMatchObject({ identityStatus: 'missing', releaseId: null, commit: null })
    fs.writeFileSync(f.file, JSON.stringify({ ...f.identity, component: 'api' }), { mode: 0o600 }); expect(captureWebIdentity(f.root)).toMatchObject({ identityStatus: 'invalid', releaseId: null, commit: null })
    fs.writeFileSync(f.file, ' '.repeat(4097)); expect(captureWebIdentity(f.root).identityStatus).toBe('invalid')
  })
  it('同 PID 的可信启动身份无需复制清单，捕获后不跟随指针变化', () => {
    const f = fixture()
    fs.unlinkSync(f.file)
    const key = Symbol.for('oi-manager.runtime-identity')
    const globals = globalThis as unknown as Record<symbol, unknown>
    globals[key] = Object.freeze({ supported: true, ...f.identity, pid: process.pid })
    const captured = captureWebIdentity(f.root)
    expect(captured).toMatchObject({ identityStatus: 'loaded', releaseId: f.identity.releaseId, commit: f.identity.commit, pid: process.pid })
    globals[key] = Object.freeze({ supported: true, ...f.identity, pid: process.pid, commit: 'd'.repeat(40) })
    expect(captured.commit).toBe(f.identity.commit)
  })
  it('未验证、错组件、错 PID 和可变启动对象不能伪装成已加载', () => {
    const f = fixture()
    const globals = globalThis as unknown as Record<symbol, unknown>
    for (const value of [
      Object.freeze({ supported: false, ...f.identity, pid: process.pid }),
      Object.freeze({ supported: true, ...f.identity, component: 'api', pid: process.pid }),
      Object.freeze({ supported: true, ...f.identity, pid: process.pid + 1 }),
      { supported: true, ...f.identity, pid: process.pid },
    ]) {
      globals[Symbol.for('oi-manager.runtime-identity')] = value
      expect(captureWebIdentity(f.root)).toMatchObject({ identityStatus: 'invalid', releaseId: null, commit: null })
    }
  })
  it('启动捕获后、第一次请求前替换文件，仍只返回启动时版本且重复注册不覆盖', async () => {
    const f = fixture(); vi.spyOn(process, 'cwd').mockReturnValue(f.root); initializeWebIdentity()
    fs.writeFileSync(f.file, JSON.stringify({ ...f.identity, releaseId: 'b'.repeat(64), commit: 'd'.repeat(40) }))
    initializeWebIdentity(); const first = await GET(), second = await GET()
    expect(first.status).toBe(200); const before = RuntimeProcessIdentitySchema.parse(await first.json()), after = RuntimeProcessIdentitySchema.parse(await second.json())
    expect(before).toMatchObject({ identityStatus: 'loaded', component: 'web', releaseId: f.identity.releaseId, commit: f.identity.commit, pid: process.pid })
    expect(after.processBootId).toBe(before.processBootId); expect(after.startedAt).toBe(before.startedAt)
  })
})
