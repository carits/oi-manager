import http from 'node:http'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import crypto from 'node:crypto'
import { pipeline } from 'node:stream/promises'

const root = process.env.JUDGE_LOCAL_DATA_ROOT || '/data/oi-judge/data'
const maxBytes = Number(process.env.JUDGE_DATA_RELAY_MAX_BYTES || 1024 * 1024 * 1024)
const single = process.env.JUDGE_SINGLE_HOME_ID !== undefined || process.env.JUDGE_DATA_RELAY_TOKEN !== undefined
if (single && (!process.env.JUDGE_SINGLE_HOME_ID || !process.env.JUDGE_DATA_RELAY_TOKEN)) {
  throw new Error('JUDGE_DATA_RELAY_NOT_CONFIGURED')
}
const configs = single
  ? { 13003: process.env.JUDGE_DATA_RELAY_TOKEN }
  : { 13003: process.env.JUDGE_DATA_RELAY_TOKEN_ALIYUN, 13004: process.env.JUDGE_DATA_RELAY_TOKEN_TENCENT }
function safeFilename(value) { return /^[A-Za-z0-9][A-Za-z0-9._-]{0,255}$/.test(value) && !value.includes('..') }
function respond(res, status, body) { res.statusCode = status; res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(body)) }
async function download(res, directory, target) {
  let file
  try {
    const rootPath = await fsp.realpath(root)
    const directoryPath = await fsp.realpath(directory)
    if (directoryPath !== path.join(rootPath, path.basename(directory))) return respond(res, 404, { error: 'FILE_NOT_FOUND' })
    file = await fsp.open(target, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK)
    const info = await file.stat()
    if (!info.isFile()) return respond(res, 404, { error: 'FILE_NOT_FOUND' })
    // 上传以原子改名发布。摘要与正文共用同一文件描述符，覆盖上传不会混读两个版本。
    const hash = crypto.createHash('sha256')
    const chunks = file.createReadStream({ start: 0, autoClose: false })
    for await (const chunk of chunks) {
      if (res.destroyed) return
      hash.update(chunk)
    }
    if (res.destroyed) return
    res.setHeader('content-type', 'application/octet-stream')
    res.setHeader('content-length', String(info.size))
    res.setHeader('x-content-sha256', hash.digest('hex'))
    await pipeline(file.createReadStream({ start: 0, autoClose: false }), res)
  } catch (error) {
    if (res.destroyed) return
    if (res.headersSent) { res.destroy(); return }
    if (['ENOENT', 'ENOTDIR', 'ELOOP'].includes(error?.code)) return respond(res, 404, { error: 'FILE_NOT_FOUND' })
    return respond(res, 500, { error: 'DOWNLOAD_FAILED' })
  } finally {
    await file?.close().catch(() => undefined)
  }
}
function handle(req, res, port) {
  const token = configs[port]
  if (!token || req.headers['x-judge-data-relay-token'] !== token) return respond(res, 401, { error: 'UNAUTHORIZED' })
  const url = new URL(req.url || '/', 'http://127.0.0.1')
  const match = url.pathname.match(/^\/v1\/files\/([1-9][0-9]{0,18})$/)
  const filename = url.searchParams.get('filename') || ''
  if (!match || !safeFilename(filename)) return respond(res, 400, { error: 'INVALID_PATH' })
  const directory = path.join(root, match[1]), target = path.join(directory, filename)
  if (req.method === 'GET') return download(res, directory, target)
  if (req.method === 'DELETE') return fsp.rm(target, { force: true }).then(() => respond(res, 200, { deleted: true })).catch(() => respond(res, 500, { error: 'DELETE_FAILED' }))
  if (req.method !== 'POST') return respond(res, 405, { error: 'METHOD_NOT_ALLOWED' })
  const advertised = Number(req.headers['content-length'] || 0)
  if (advertised > maxBytes) return respond(res, 413, { error: 'UPLOAD_TOO_LARGE' })
  return fsp.mkdir(directory, { recursive: true, mode: 0o750 }).then(async () => {
    if (await fsp.realpath(directory) !== path.join(await fsp.realpath(root), match[1])) return respond(res, 400, { error: 'INVALID_PATH' })
    const temporary = path.join(directory, `.upload-${crypto.randomUUID()}.tmp`)
    const output = fs.createWriteStream(temporary, { flags: 'wx', mode: 0o640 })
    const hash = crypto.createHash('sha256'); let size = 0; let settled = false
    const cleanup = async () => { if (!settled) { settled = true; await fsp.rm(temporary, { force: true }) } }
    req.on('data', chunk => { size += chunk.length; if (size > maxBytes) req.destroy(new Error('UPLOAD_TOO_LARGE')); else hash.update(chunk) })
    req.on('error', async () => { await cleanup(); if (!res.headersSent) respond(res, 413, { error: 'UPLOAD_TOO_LARGE' }) })
    output.on('error', async () => { await cleanup(); if (!res.headersSent) respond(res, 500, { error: 'UPLOAD_FAILED' }) })
    output.on('finish', async () => {
      try {
        const sha256 = hash.digest('hex')
        if (req.headers['if-none-match'] === '*') {
          // 离线导入只允许创建。校验后原子发布，重试绝不覆盖旧文件。
          if (sha256 !== req.headers['x-content-sha256'] || size !== advertised) {
            await cleanup()
            return respond(res, 422, { error: 'DIGEST_MISMATCH' })
          }
          await fsp.link(temporary, target)
          await cleanup()
        } else {
          await fsp.rename(temporary, target)
          settled = true
        }
        respond(res, 200, { sha256, size })
      } catch (error) {
        await cleanup()
        respond(res, error.code === 'EEXIST' ? 412 : 500, { error: 'UPLOAD_FAILED' })
      }
    })
    req.pipe(output)
  }).catch(() => respond(res, 500, { error: 'UPLOAD_FAILED' }))
}
for (const port of Object.keys(configs)) http.createServer((req, res) => handle(req, res, Number(port))).listen(Number(port), '127.0.0.1', () => process.stdout.write(`judge data relay listening on ${port}\n`))
