import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { LoadedReleaseIdentitySchema, type RuntimeProcessIdentity } from '@oi-manager/contracts'

type WebBoot = Readonly<Omit<RuntimeProcessIdentity, 'observedAt' | 'state'>>
const bootKey = Symbol.for('oi-manager.ops.web-runtime.v1')

/** 仅由启动钩子调用，读取本次 Web 工作目录；请求处理不读取磁盘。 */
export function captureWebIdentity(directory: string): WebBoot {
  let releaseId: string | null = null, commit: string | null = null
  let identityStatus: RuntimeProcessIdentity['identityStatus'] = 'missing'
  let fd: number | null = null
  try {
    // 自动发布启动器已在同一进程验证清单和制品；只接受被冻结且属于本 PID 的启动事实。
    const startup = Object.getOwnPropertyDescriptor(globalThis, Symbol.for('oi-manager.runtime-identity'))?.value
    if (startup !== undefined) {
      if (!Object.isFrozen(startup) || startup.supported !== true || startup.component !== 'web' || startup.pid !== process.pid) {
        throw new Error('Web 启动身份未验证')
      }
      const identity = LoadedReleaseIdentitySchema.parse({
        schemaVersion: 1, component: 'web', releaseId: startup.releaseId, commit: startup.commit,
      })
      releaseId = identity.releaseId
      commit = identity.commit
      identityStatus = 'loaded'
    } else {
    const file = path.join(fs.realpathSync(directory), 'release-identity.json')
    const previous = fs.lstatSync(file)
    if (!previous.isFile() || previous.isSymbolicLink() || previous.nlink !== 1 || previous.size > 4096 || process.platform === 'linux' && previous.mode & 0o022) throw new Error('Web 运行清单不安全')
    fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0))
    const current = fs.fstatSync(fd)
    if (!current.isFile() || current.dev !== previous.dev || current.ino !== previous.ino || current.nlink !== 1 || current.size > 4096 || process.platform === 'linux' && current.mode & 0o022) throw new Error('Web 运行清单已变化')
    const bytes = Buffer.alloc(4097)
    let length = 0
    while (length < bytes.length) {
      const read = fs.readSync(fd, bytes, length, bytes.length - length, null)
      if (!read) break
      length += read
    }
    if (length > 4096) throw new Error('Web 运行清单过大')
    const identity = LoadedReleaseIdentitySchema.parse(JSON.parse(bytes.subarray(0, length).toString('utf8')))
    if (identity.component !== 'web') throw new Error('Web 运行清单组件不符')
    releaseId = identity.releaseId
    commit = identity.commit
    identityStatus = 'loaded'
    }
  } catch (error) { identityStatus = (error as NodeJS.ErrnoException).code === 'ENOENT' ? 'missing' : 'invalid' }
  finally { if (fd !== null) fs.closeSync(fd) }
  let kernelBootId: string | null = null, processStartTicks: string | null = null
  try {
    if (process.platform === 'linux') {
      const boot = fs.readFileSync('/proc/sys/kernel/random/boot_id', 'utf8').trim(), stat = fs.readFileSync('/proc/self/stat', 'utf8')
      const ticks = stat.slice(stat.lastIndexOf(')') + 1).trim().split(/\s+/)[19]
      if (Buffer.byteLength(stat) > 4096 || !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(boot) || !/^[1-9][0-9]{0,19}$/.test(ticks ?? '')) throw new Error('Web 进程起点未知')
      kernelBootId = boot
      processStartTicks = ticks!
    }
  } catch { /* 进程起点未知不补值；消费方不能据此放行。 */ }
  return Object.freeze({ schemaVersion: 1, component: 'web', instance: 0, identityStatus, releaseId, commit, processBootId: randomUUID(), pid: process.pid, startedAt: new Date().toISOString(), kernelBootId, processStartTicks })
}

export function initializeWebIdentity() {
  if (!Object.getOwnPropertyDescriptor(globalThis, bootKey))
    Object.defineProperty(globalThis, bootKey, { value: captureWebIdentity(process.cwd()), writable: false, configurable: false, enumerable: false })
}

export function webRuntimeSnapshot(): RuntimeProcessIdentity {
  const captured = Object.getOwnPropertyDescriptor(globalThis, bootKey)?.value as WebBoot | undefined
  return captured ? { ...captured, state: 'running', observedAt: new Date().toISOString() } : {
    schemaVersion: 1, component: 'web', instance: 0, identityStatus: 'uninitialized', releaseId: null, commit: null,
    processBootId: null, kernelBootId: null, processStartTicks: null, pid: null, startedAt: null, state: 'running', observedAt: new Date().toISOString(),
  }
}
