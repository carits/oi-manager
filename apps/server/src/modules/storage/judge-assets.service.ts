import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import type { JudgeAssetManifest } from '@oi-manager/shared'

type Grant = { file: string; sha256: string; size: number; expires: number }
const MAX_FILE_BYTES = 100 * 1024 * 1024
function root() { return path.resolve(process.env.TESTDATA_DIR || path.join(process.cwd(), 'testdata')) }
function secret() {
  const value = process.env.JUDGE_ASSET_SECRET
  if (!value || value.length < 32) throw new Error('评测文件签名配置缺失')
  return value
}
function signature(value: string) { return crypto.createHmac('sha256', secret()).update(value).digest('base64url') }
function contained(base: string, target: string) { return target.startsWith(base + path.sep) }
async function digest(file: string) {
  const hash = crypto.createHash('sha256')
  for await (const chunk of fs.createReadStream(file)) hash.update(chunk)
  return hash.digest('hex')
}

export async function createJudgeAssetManifest(source: string): Promise<JudgeAssetManifest> {
  const base = await fs.promises.realpath(root())
  const sourceRoot = await fs.promises.realpath(source)
  if (!contained(base, sourceRoot)) throw new Error('评测文件目录不在正式存储范围内')
  const files: JudgeAssetManifest['files'] = []
  let total = 0
  async function scan(directory: string) {
    for (const entry of await fs.promises.readdir(directory, { withFileTypes: true })) {
      if (entry.name.startsWith('.')) continue
      const full = path.join(directory, entry.name)
      if (entry.isSymbolicLink()) throw new Error('评测文件不允许符号链接')
      if (entry.isDirectory()) { await scan(full); continue }
      if (!entry.isFile()) throw new Error('评测文件类型无效')
      const stat = await fs.promises.stat(full)
      total += stat.size
      if (stat.size > MAX_FILE_BYTES || total > 2 * 1024 ** 3 || files.length >= 1000) throw new Error('评测文件清单超出容量限制')
      const sha256 = await digest(full)
      const grant: Grant = { file: path.relative(base, full).split(path.sep).join('/'), sha256, size: stat.size, expires: Date.now() + 2 * 60 * 60_000 }
      const encoded = Buffer.from(JSON.stringify(grant)).toString('base64url')
      files.push({ name: path.relative(sourceRoot, full).split(path.sep).join('/'), sha256, size: stat.size, grant: `${encoded}.${signature(encoded)}` })
    }
  }
  await scan(sourceRoot)
  files.sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0)
  const id = crypto.createHash('sha256').update(JSON.stringify(files.map(({ name, sha256, size }) => ({ name, sha256, size })))).digest('hex')
  return { id, files }
}

export function verifyJudgeAssetGrant(sha256: string, authorization: string | undefined): Grant {
  const token = authorization || ''
  const parts = token.split('.')
  if (parts.length !== 2 || token.length > 8192 || !/^[a-f0-9]{64}$/.test(sha256)) throw new Error('评测文件读取授权无效')
  const expected = Buffer.from(signature(parts[0]))
  const received = Buffer.from(parts[1])
  if (expected.length !== received.length || !crypto.timingSafeEqual(expected, received)) throw new Error('评测文件读取授权无效')
  const grant = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8')) as Grant
  if (grant.sha256 !== sha256 || !Number.isSafeInteger(grant.expires) || grant.expires < Date.now() || !Number.isSafeInteger(grant.size) || grant.size < 0 || grant.size > MAX_FILE_BYTES) throw new Error('评测文件读取授权无效')
  return grant
}

export async function openJudgeAsset(sha256: string, authorization: string | undefined) {
  const grant = verifyJudgeAssetGrant(sha256, authorization)
  const base = await fs.promises.realpath(root())
  if (typeof grant.file !== 'string' || grant.file.includes('\\') || grant.file.split('/').some(part => !part || part === '.' || part === '..')) throw new Error('评测文件路径无效')
  const target = await fs.promises.realpath(path.resolve(base, grant.file))
  if (!contained(base, target)) throw new Error('评测文件路径无效')
  const handle = await fs.promises.open(target, 'r')
  try {
    const stat = await handle.stat()
    if (!stat.isFile() || stat.size !== grant.size) throw new Error('评测文件校验失败')
    const hash = crypto.createHash('sha256')
    for await (const chunk of handle.createReadStream({ autoClose: false })) hash.update(chunk)
    if (hash.digest('hex') !== sha256) throw new Error('评测文件校验失败')
    return { size: grant.size, stream: handle.createReadStream({ start: 0, autoClose: true }) }
  } catch (error) { await handle.close(); throw error }
}
