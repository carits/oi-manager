import { createServer, type Server } from 'node:net'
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
  // 不删除现存 socket：进程重启后的所有权必须由安装流程先核对。
  if (fs.existsSync(location)) throw new Error('OPS_JUDGE_SOCKET_EXISTS')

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
  server.listen(location, () => {
    fs.chmodSync(location, 0o600)
    inode = fs.lstatSync(location).ino
  })
  server.on('close', () => {
    const current = fs.lstatSync(location, { throwIfNoEntry: false })
    if (current?.isSocket() && current.uid === process.getuid?.() && current.ino === inode) fs.unlinkSync(location)
  })
  return server
}
