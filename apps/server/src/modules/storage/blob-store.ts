import fs from 'node:fs'
import path from 'node:path'
import { Readable } from 'node:stream'

export type BlobContent = Buffer | Uint8Array | string

export interface PutBlobOptions {
  ifAbsent?: boolean
  contentType?: string
}

export interface BlobReadOptions {
  maxBytes?: number
  signal?: AbortSignal
}

export interface BlobStore {
  put(key: string, content: BlobContent, options?: PutBlobOptions): Promise<void>
  get(key: string, options?: BlobReadOptions): Promise<Buffer>
  exists(key: string): Promise<boolean>
  delete(key: string): Promise<void>
  materialize(key: string, target: string): Promise<void>
}

function normalizedKey(key: string) {
  const value = String(key || '').replace(/\\/g, '/')
  const parts = value.split('/')
  if (!value || value.startsWith('/') || parts.some((part: string) => !part || part === '.' || part === '..') || value.includes('\0')) {
    throw new Error(`Invalid blob key: ${key}`)
  }
  return parts.join('/')
}

export class LocalBlobStore implements BlobStore {
  constructor(private readonly root: string) {}

  private resolve(key: string) {
    const root = path.resolve(this.root)
    const target = path.resolve(root, ...normalizedKey(key).split('/'))
    if (!target.startsWith(`${root}${path.sep}`)) throw new Error(`Blob key escapes store root: ${key}`)
    return target
  }

  async put(key: string, content: BlobContent, options: PutBlobOptions = {}) {
    const target = this.resolve(key)
    await fs.promises.mkdir(path.dirname(target), { recursive: true })
    try {
      await fs.promises.writeFile(target, content, options.ifAbsent ? { flag: 'wx' } : undefined)
    } catch (error: any) {
      if (!(options.ifAbsent && error?.code === 'EEXIST')) throw error
    }
  }

  async get(key: string, options: BlobReadOptions = {}) {
    validateReadOptions(options)
    return toBuffer(fs.createReadStream(this.resolve(key), { signal: options.signal }), options)
  }

  async exists(key: string) {
    try {
      await fs.promises.access(this.resolve(key), fs.constants.R_OK)
      return true
    } catch {
      return false
    }
  }

  async delete(key: string) {
    await fs.promises.rm(this.resolve(key), { force: true })
  }

  async materialize(key: string, target: string) {
    const source = this.resolve(key)
    await fs.promises.mkdir(path.dirname(target), { recursive: true })
    try {
      await fs.promises.link(source, target)
    } catch (error: any) {
      if (error?.code === 'EEXIST') return
      await fs.promises.copyFile(source, target)
    }
  }
}

/** Minimal adapter contract shared by the S3 and Aliyun OSS implementations.
 * SDK-specific clients are injected at composition time, keeping the problem
 * domain independent from a cloud vendor package.
 */
export interface ObjectStorageAdapter {
  putObject(key: string, content: BlobContent, options?: PutBlobOptions): Promise<void>
  getObject(key: string, options?: BlobReadOptions): Promise<Buffer | Uint8Array | Readable>
  headObject(key: string): Promise<boolean>
  deleteObject(key: string): Promise<void>
}

function validateReadOptions(options: BlobReadOptions) {
  const maxBytes = options.maxBytes ?? Number.MAX_SAFE_INTEGER
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 0) throw new Error('文件读取上限无效')
  if (options.signal?.aborted) throw new Error('文件读取已取消')
}

async function toBuffer(value: Buffer | Uint8Array | Readable, options: BlobReadOptions = {}) {
  const maxBytes = options.maxBytes ?? Number.MAX_SAFE_INTEGER
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 0) throw new Error('文件读取上限无效')
  const check = (size: number) => {
    if (options.signal?.aborted) throw new Error('文件读取已取消')
    if (size > maxBytes) throw new Error('文件超过读取上限')
  }
  if (Buffer.isBuffer(value) || value instanceof Uint8Array) {
    check(value.byteLength)
    return Buffer.from(value)
  }
  const abort = () => { value.destroy(new Error('文件读取已取消')) }
  if (options.signal?.aborted) {
    // 适配器可能在 await 期间已取消；接住销毁时排队的流错误，不留下未处理异常。
    value.once('error', () => {})
    value.destroy()
    throw new Error('文件读取已取消')
  }
  options.signal?.addEventListener('abort', abort, { once: true })
  try {
    const chunks: Buffer[] = []
    let size = 0
    for await (const chunk of value) {
      const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
      size += bytes.length
      check(size)
      chunks.push(bytes)
    }
    check(size)
    return Buffer.concat(chunks, size)
  } finally { options.signal?.removeEventListener('abort', abort) }
}

abstract class RemoteBlobStore implements BlobStore {
  constructor(private readonly prefix: string, private readonly adapter: ObjectStorageAdapter) {}

  private key(key: string) {
    const suffix = normalizedKey(key)
    return this.prefix ? `${normalizedKey(this.prefix)}/${suffix}` : suffix
  }

  put(key: string, content: BlobContent, options?: PutBlobOptions) {
    return this.adapter.putObject(this.key(key), content, options)
  }

  async get(key: string, options: BlobReadOptions = {}) {
    validateReadOptions(options)
    return toBuffer(await this.adapter.getObject(this.key(key), options), options)
  }

  exists(key: string) {
    return this.adapter.headObject(this.key(key))
  }

  delete(key: string) {
    return this.adapter.deleteObject(this.key(key))
  }

  async materialize(key: string, target: string) {
    const content = await this.get(key)
    await fs.promises.mkdir(path.dirname(target), { recursive: true })
    await fs.promises.writeFile(target, content, { flag: 'wx' })
  }
}

export class S3BlobStore extends RemoteBlobStore {}
export class AliyunOssBlobStore extends RemoteBlobStore {}

let singleton: BlobStore | null = null

export function getTestdataBlobStore(): BlobStore {
  if (singleton) return singleton
  const root = process.env.TESTDATA_DIR || path.join(process.cwd(), 'testdata')
  singleton = new LocalBlobStore(root)
  return singleton
}

export function setTestdataBlobStoreForTests(store: BlobStore | null) {
  singleton = store
}

export function problemBlobKey(problemId: string, storageKey: string) {
  return `${normalizedKey(problemId)}/${normalizedKey(storageKey)}`
}
