import { createConnection, createServer, type Server } from 'node:net'
import fs from 'node:fs'
import path from 'node:path'
import { OpsJudgeFactsSchema, OpsJudgeRequestSchema, type OpsJudgeFacts, type OpsJudgeRequest } from '@oi-manager/contracts'

/** 每个 API 槽使用自己的私有 Unix socket；未配置时业务可独立启动。 */
export function startOpsJudgeControlSocket(handle: (request: OpsJudgeRequest) => Promise<OpsJudgeFacts>): Server | null {
  const location = process.env.OPS_JUDGE_CONTROL_SOCKET
  if (!location) return null
  if (process.platform !== 'linux' || !path.isAbsolute(location) || location.includes('..') || location.length > 100)
    throw new Error('OPS_JUDGE_SOCKET_PATH_UNSAFE')
  const parent = fs.lstatSync(path.dirname(location))
  if (!parent.isDirectory() || parent.isSymbolicLink() || (parent.mode & 0o077) !== 0 || parent.uid !== process.getuid?.())
    throw new Error('OPS_JUDGE_SOCKET_DIRECTORY_UNSAFE')
  const existing = fs.lstatSync(location, { throwIfNoEntry: false })
  if (existing && (!existing.isSocket() || existing.uid !== process.getuid?.())) throw new Error('OPS_JUDGE_SOCKET_EXISTS')

  // Ops 客户端写完请求即 half-close；保留服务端写侧直到异步状态查询结束。
  const server = createServer({ allowHalfOpen: true }, socket => {
    socket.setTimeout(5_000, () => socket.destroy())
    let buffer = Buffer.alloc(0)
    let handled = false
    socket.on('error', () => {})
    socket.on('data', chunk => {
      if (handled) return
      buffer = Buffer.concat([buffer, chunk])
      if (buffer.length > 16_384) { socket.destroy(); return }
      const newline = buffer.indexOf(10)
      if (newline < 0) return
      handled = true
      void (async () => {
        try {
          if (newline !== buffer.length - 1) throw new Error('OPS_JUDGE_REQUEST_TRAILING_DATA')
          const request = OpsJudgeRequestSchema.parse(JSON.parse(buffer.subarray(0, newline).toString('utf8')))
          const facts = OpsJudgeFactsSchema.parse(await handle(request))
          socket.end(JSON.stringify({ success: true, data: facts }) + '\n')
        } catch {
          socket.end(JSON.stringify({ success: false, error: { code: 'JUDGE_CONTROL_DENIED' } }) + '\n')
        }
      })()
    })
  })
  let inode: number | null = null
  let recovering = false
  const listen = () => {
    server.listen(location, () => {
      fs.chmodSync(location, 0o600)
      inode = fs.lstatSync(location).ino
    })
  }
  server.on('error', error => {
    if ((error as NodeJS.ErrnoException).code !== 'EADDRINUSE' || recovering) {
      process.nextTick(() => { throw error })
      return
    }
    recovering = true
    void probeExistingSocket(location).then(isActive => {
      if (isActive) throw new Error('OPS_JUDGE_SOCKET_EXISTS')
      const stale = fs.lstatSync(location, { throwIfNoEntry: false })
      if (stale?.isSocket() && stale.uid === process.getuid?.()) fs.unlinkSync(location)
      recovering = false
      listen()
    }).catch(error => {
      process.nextTick(() => { throw error })
    })
  })
  listen()
  server.on('close', () => {
    const current = fs.lstatSync(location, { throwIfNoEntry: false })
    if (current?.isSocket() && current.uid === process.getuid?.() && current.ino === inode) fs.unlinkSync(location)
  })
  return server
}

/**
 * A Unix socket path survives an unclean shutdown even though its listener
 * does not. Probe the path before removing it so a second live API process is
 * still rejected rather than having its control channel unlinked.
 */
function probeExistingSocket(location: string): Promise<boolean> {
  return new Promise(resolve => {
    const probe = createConnection(location)
    let settled = false
    const finish = (active: boolean) => {
      if (settled) return
      settled = true
      probe.destroy()
      resolve(active)
    }
    probe.once('connect', () => finish(true))
    probe.once('error', error => {
      const code = (error as NodeJS.ErrnoException).code
      finish(code !== 'ECONNREFUSED' && code !== 'ENOENT')
    })
    probe.setTimeout(500, () => finish(true))
  })
}
