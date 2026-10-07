import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import http from 'node:http'
import https from 'node:https'
import { Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import type { JudgeAssetManifest } from '@oi-manager/shared'
import { judgeTelemetry } from './telemetry'

function nameValid(name: string) {
  return !!name && !name.includes('\\') && !name.includes(':') && !name.includes('\0') && !name.startsWith('/') && name.split('/').every(part => !!part && part !== '.' && part !== '..')
}
async function verified(file: string, sha256: string, size: number) {
  try {
    const stat = await fs.promises.lstat(file)
    if (!stat.isFile() || stat.size !== size) return false
    const hash = crypto.createHash('sha256')
    for await (const chunk of fs.createReadStream(file)) hash.update(chunk)
    return hash.digest('hex') === sha256
  } catch { return false }
}

async function download(url: URL, grant: string, target: string, size: number, sha256: string) {
  const transport = url.protocol === 'https:' ? https : url.protocol === 'http:' ? http : null
  if (!transport) throw new Error('评测文件传输协议无效')
  await new Promise<void>((resolve, reject) => {
    const request = transport.get(url, { headers: { 'X-Judge-Asset-Grant': `${grant}` }, timeout: 30_000 }, response => {
      if (response.statusCode !== 200) { response.resume(); reject(new Error('评测文件下载失败')); return }
      let received = 0
      const hash = crypto.createHash('sha256')
      const validate = new Transform({ transform(chunk, _encoding, done) {
        received += chunk.length
        hash.update(chunk)
        done(received > size ? new Error('评测文件大小不匹配') : null, chunk)
      } })
      pipeline(response, validate, fs.createWriteStream(target, { flags: 'wx', mode: 0o600 }))
        .then(() => {
          if (received !== size || hash.digest('hex') !== sha256) {
            judgeTelemetry.recordAsset('verificationFailures')
            throw new Error('评测文件哈希不匹配')
          }
        })
        .then(resolve, reject)
    })
    request.once('timeout', () => request.destroy(new Error('评测文件下载超时')))
    request.once('error', reject)
  })
}

const pending = new Map<string, Promise<string>>()
export async function prepareJudgeAssets(manifest: JudgeAssetManifest, cacheRoot: string, backendUrl: string): Promise<string> {
  const files = [...manifest.files].sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0)
  if (!/^[a-f0-9]{64}$/.test(manifest.id) || files.length > 1000 || new Set(files.map(file => file.name)).size !== files.length || files.some(file => !nameValid(file.name) || !/^[a-f0-9]{64}$/.test(file.sha256) || !Number.isSafeInteger(file.size) || file.size < 0 || file.size > 100 * 1024 ** 2) || files.reduce((sum, file) => sum + file.size, 0) > 2 * 1024 ** 3) throw new Error('评测文件清单无效')
  const hash = crypto.createHash('sha256').update(JSON.stringify(files.map(({ name, sha256, size }) => ({ name, sha256, size })))).digest('hex')
  if (hash !== manifest.id) throw new Error('评测文件清单校验失败')
  const cache = path.resolve(cacheRoot)
  judgeTelemetry.noteDataCacheRoot(cache)
  const destination = path.join(cache, 'sets', manifest.id)
  const key = destination
  const active = pending.get(key)
  if (active) return active
  const operation = (async () => {
    if ((await Promise.all(files.map(file => verified(path.join(destination, file.name), file.sha256, file.size)))).every(Boolean) && await fs.promises.stat(destination).catch(() => null)) {
      judgeTelemetry.recordAsset('setHits')
      return destination
    }
    judgeTelemetry.recordAsset('setMisses')
    await fs.promises.mkdir(path.join(cache, 'objects'), { recursive: true })
    await fs.promises.mkdir(path.join(cache, 'sets'), { recursive: true })
    const staging = await fs.promises.mkdtemp(path.join(cache, 'sets', '.prepare-'))
    try {
      for (const file of files) {
        const object = path.join(cache, 'objects', file.sha256)
        if (!await verified(object, file.sha256, file.size)) {
          const temporary = `${object}.${crypto.randomUUID()}.partial`
          try {
            const base = new URL(backendUrl.replace(/^ws:/, 'http:').replace(/^wss:/, 'https:'))
            const url = new URL(`/api/judge-assets/${file.sha256}`, base)
            judgeTelemetry.recordAsset('objectMisses')
            const started = performance.now()
            try { await download(url, file.grant, temporary, file.size, file.sha256) }
            catch (error) { judgeTelemetry.recordAsset('downloadFailures'); throw error }
            judgeTelemetry.recordAsset('downloadMs', Math.round(performance.now() - started))
            judgeTelemetry.recordAsset('downloadBytes', file.size)
            await fs.promises.chmod(temporary, 0o440)
            await fs.promises.rename(temporary, object)
          } finally { await fs.promises.rm(temporary, { force: true }) }
        } else judgeTelemetry.recordAsset('objectHits')
        const target = path.join(staging, file.name)
        await fs.promises.mkdir(path.dirname(target), { recursive: true })
        await fs.promises.copyFile(object, target)
        await fs.promises.chmod(target, 0o440)
      }
      // 目录内容完整且已校验才启用；损坏的旧副本保留供排障。
      if (await fs.promises.stat(destination).catch(() => null)) await fs.promises.rename(destination, `${destination}.invalid-${crypto.randomUUID()}`)
      await fs.promises.rename(staging, destination)
      return destination
    } finally { await fs.promises.rm(staging, { recursive: true, force: true }) }
  })()
  pending.set(key, operation)
  try { return await operation } finally { pending.delete(key) }
}
