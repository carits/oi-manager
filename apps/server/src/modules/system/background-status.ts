import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import type { RuntimeProcessIdentity } from '@oi-manager/contracts'
import { captureProcessIdentity, processIdentitySnapshot, type CapturedProcessIdentity } from './release-identity'
import logger from '../../lib/logger'

/** 专用可写状态目录仅保存本进程身份；关闭配置时不创建任何文件。 */
export function backgroundStatus(captured: CapturedProcessIdentity, root = process.env.OPS_BACKGROUND_STATE_ROOT) {
  if (captured.component === 'api') throw new Error('后台运行身份组件无效')
  if (!root) return { enabled: false, write: (_state: RuntimeProcessIdentity['state']) => {} }
  if (!path.isAbsolute(root) || root === path.parse(root).root || root.split(/[\\/]/).includes('..'))
    throw new Error('后台状态目录配置无效')
  function checkDirectory() {
    let directory = path.resolve(root!)
    for (;;) {
      const stat = fs.lstatSync(directory)
      if (!stat.isDirectory() || stat.isSymbolicLink() || stat.mode & 0o022 || process.platform === 'linux' && stat.uid !== 0 && stat.uid !== process.getuid?.())
        throw new Error('后台状态目录权限无效')
      const parent = path.dirname(directory)
      if (parent === directory) break
      directory = parent
    }
  }
  checkDirectory()
  const file = path.join(root, captured.component === 'scheduler' ? 'scheduler.json' : `executor-${captured.instance}.json`)
  function checkTarget() {
    const stat = fs.lstatSync(file, { throwIfNoEntry: false })
    if (stat && (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1 || stat.mode & 0o077 || process.platform === 'linux' && stat.uid !== process.getuid?.()))
      throw new Error('后台状态文件权限无效')
  }
  return { enabled: true, write: (state: RuntimeProcessIdentity['state']) => {
    checkDirectory()
    checkTarget()
    const temporary = `${file}.${randomUUID()}.pending`
    const fd = fs.openSync(temporary, 'wx', 0o600)
    let published = false
    try {
      fs.fchmodSync(fd, 0o600)
      fs.writeFileSync(fd, JSON.stringify(processIdentitySnapshot(captured, state)))
      fs.fsyncSync(fd)
      checkTarget()
      fs.renameSync(temporary, file)
      published = true
      const directory = fs.openSync(root, fs.constants.O_RDONLY)
      try { fs.fsyncSync(directory) } finally { fs.closeSync(directory) }
    } finally {
      fs.closeSync(fd)
      if (!published) fs.unlinkSync(temporary)
    }
  } }
}

/** 运维状态写入故障只让证据变旧，不停止后台业务或跳过原排空。 */
export function createBackgroundReporter(component: 'scheduler' | 'executor', instance = 0) {
  let writer: ReturnType<typeof backgroundStatus> | null = null
  let unavailable = false
  const warn = () => { if (!unavailable) logger.warn('background_runtime_identity_unavailable', { action: 'background_runtime_identity', metadata: { component, configured: !!process.env.OPS_BACKGROUND_STATE_ROOT } }); unavailable = true }
  try { writer = backgroundStatus(captureProcessIdentity(component, instance)) } catch { warn() }
  return { write: (state: RuntimeProcessIdentity['state']) => {
    try { writer?.write(state); if (writer) unavailable = false } catch { warn() }
  } }
}
