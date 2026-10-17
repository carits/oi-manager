import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { LoadedReleaseIdentitySchema, type LoadedReleaseIdentity, type RuntimeProcessIdentity } from '@oi-manager/contracts'

export type CapturedProcessIdentity = Readonly<{
  component: 'api' | 'scheduler' | 'executor'
  instance: number
  release: Readonly<LoadedReleaseIdentity> | null
  identityStatus: 'loaded' | 'missing' | 'invalid'
  processBootId: string
  kernelBootId: string | null
  processStartTicks: string | null
  pid: number
  startedAt: string
}>

// 与真实 /proc PID 起点关联，避免陈旧文件在 PID 复用后被当作新进程。
function kernelProcessIdentity() {
  try {
    if (process.platform !== 'linux') return { kernelBootId: null, processStartTicks: null }
    const boot = fs.readFileSync('/proc/sys/kernel/random/boot_id', 'utf8').trim()
    const stat = fs.readFileSync('/proc/self/stat', 'utf8')
    const start = stat.slice(stat.lastIndexOf(')') + 1).trim().split(/\s+/)[19]
    if (Buffer.byteLength(stat) > 4096 || !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(boot) || !/^[1-9][0-9]{0,19}$/.test(start ?? '')) throw new Error('进程起点未知')
    return { kernelBootId: boot, processStartTicks: start! }
  } catch { return { kernelBootId: null, processStartTicks: null } }
}

/** 启动时只读本组件目录一次；不读取全局 current、环境声明或 package version。 */
export function captureProcessIdentity(
  component: CapturedProcessIdentity['component'],
  instance = 0,
  identityFile = path.resolve(__dirname, '../../..', 'release-identity.json'),
): CapturedProcessIdentity {
  if (!Number.isInteger(instance) || instance < 0 || instance > 15 || component !== 'executor' && instance !== 0)
    throw new Error('运行实例编号无效')
  const startupIdentity = (globalThis as unknown as Record<symbol, unknown>)[Symbol.for('oi-manager.runtime-identity')] as
    | { component?: string; supported?: boolean; releaseId?: string; commit?: string }
    | undefined
  const startupComponent = component === 'scheduler' ? 'worker' : component
  if (startupIdentity?.supported === true && startupIdentity.component === startupComponent) {
    const release = Object.freeze(LoadedReleaseIdentitySchema.parse({
      schemaVersion: 1, component, releaseId: startupIdentity.releaseId, commit: startupIdentity.commit,
    }))
    return Object.freeze({
      component, instance, release, identityStatus: 'loaded' as const,
      processBootId: randomUUID(), ...kernelProcessIdentity(), pid: process.pid, startedAt: new Date().toISOString(),
    })
  }
  let release: Readonly<LoadedReleaseIdentity> | null = null
  let identityStatus: CapturedProcessIdentity['identityStatus'] = 'missing'
  let fd: number | null = null
  try {
    const previous = fs.lstatSync(identityFile)
    if (!previous.isFile() || previous.isSymbolicLink() || previous.nlink !== 1 || previous.size > 4096 || process.platform === 'linux' && previous.mode & 0o022)
      throw new Error('运行清单文件不安全')
    fd = fs.openSync(identityFile, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0))
    const current = fs.fstatSync(fd)
    if (!current.isFile() || current.dev !== previous.dev || current.ino !== previous.ino || current.nlink !== 1 || current.size > 4096 || process.platform === 'linux' && current.mode & 0o022)
      throw new Error('运行清单文件已变化')
    const bytes = Buffer.alloc(4097)
    let length = 0
    while (length < bytes.length) {
      const read = fs.readSync(fd, bytes, length, bytes.length - length, null)
      if (!read) break
      length += read
    }
    if (length > 4096) throw new Error('运行清单文件过大')
    const value = LoadedReleaseIdentitySchema.parse(JSON.parse(bytes.subarray(0, length).toString('utf8')))
    if (value.component !== component) throw new Error('运行清单组件不匹配')
    release = Object.freeze(value)
    identityStatus = 'loaded'
  } catch (error) {
    identityStatus = (error as NodeJS.ErrnoException).code === 'ENOENT' ? 'missing' : 'invalid'
  } finally {
    if (fd !== null) fs.closeSync(fd)
  }
  return Object.freeze({ component, instance, release, identityStatus, processBootId: randomUUID(), ...kernelProcessIdentity(), pid: process.pid, startedAt: new Date().toISOString() })
}

export function processIdentitySnapshot(captured: CapturedProcessIdentity, state: RuntimeProcessIdentity['state'] = 'running'): RuntimeProcessIdentity {
  return { schemaVersion: 1, component: captured.component, instance: captured.instance, identityStatus: captured.identityStatus, releaseId: captured.release?.releaseId ?? null, commit: captured.release?.commit ?? null, processBootId: captured.processBootId, kernelBootId: captured.kernelBootId, processStartTicks: captured.processStartTicks, pid: captured.pid, startedAt: captured.startedAt, state, observedAt: new Date().toISOString() }
}
