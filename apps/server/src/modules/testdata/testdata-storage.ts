import crypto from 'crypto'
import { inspectTestdataPairs } from '@oi-manager/contracts'
import fs from 'fs'
import path from 'path'
import multer from 'multer'
import type { Request } from 'express'
import yauzl from 'yauzl'
import type { Prisma } from '@prisma/client'

export const TESTDATA_DIR = process.env.TESTDATA_DIR || path.join(process.cwd(), 'testdata')
const STAGING_DIR = path.join(TESTDATA_DIR, '.staging')
const MAX_FILE_SIZE = Number(process.env.TESTDATA_MAX_FILE_SIZE || 100 * 1024 * 1024)
const MAX_TOTAL_SIZE = Number(process.env.TESTDATA_MAX_TOTAL_SIZE || 1024 * 1024 * 1024)
export const MAX_FILE_COUNT = Number(process.env.TESTDATA_MAX_FILE_COUNT || 500)
const MAX_ZIP_DEPTH = Number(process.env.TESTDATA_MAX_ZIP_DEPTH || 10)
// A ZIP entry can advertise a tiny compressed size and expand to the full
// per-file limit.  Keep the ratio bounded independently of the byte limits so
// a single highly-compressible entry cannot monopolise the extraction worker.
export const MAX_ZIP_COMPRESSION_RATIO = Number(process.env.TESTDATA_MAX_ZIP_COMPRESSION_RATIO || 200)

fs.mkdirSync(TESTDATA_DIR, { recursive: true })
fs.mkdirSync(STAGING_DIR, { recursive: true })

export type TestdataUploadRequest = Request & {
  testdataUploadId?: string
  testdataUploadPath?: string
}

export type StagedTestdataFile = {
  filename: string
  path: string
  size: number
  sha256: string
}

/** Metadata written by the durable testdata export. It is intentionally
 * limited to declarative data layout; uploaded packages never execute config
 * or scripts from this object. */
export type TestdataPackageManifest = {
  format: 'carits-testdata'
  version: number
  problemId: number
  slot: 'STABLE'
  graphHash?: string
  judgeConfigHash?: string
  judgeConfig?: string | null
  scoreSpec?: Prisma.InputJsonValue
  files: Array<{ filename: string; size: number; sha256: string; role?: 'input' | 'output' }>
  cases: Array<{ input: string; output: string; source?: 'sample' | 'official' | 'hack'; order?: number }>
}

export type CollectedTestdataFiles = StagedTestdataFile[] & { packageManifest?: TestdataPackageManifest }

function parseTestdataPackageManifest(filePath: string): TestdataPackageManifest {
  let value: unknown
  try { value = JSON.parse(fs.readFileSync(filePath, 'utf8')) } catch { throw new Error('Testdata package manifest is invalid') }
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Testdata package manifest is invalid')
  const raw = value as Record<string, unknown>
  if (raw.format !== 'carits-testdata' || !Number.isSafeInteger(raw.version) || Number(raw.version) < 2
    || !Number.isSafeInteger(raw.problemId) || raw.slot !== 'STABLE' || !Array.isArray(raw.files) || !Array.isArray(raw.cases)) {
    throw new Error('Testdata package manifest is invalid')
  }
  const files = raw.files.flatMap(item => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return []
    const file = item as Record<string, unknown>
    const size = Number(file.size)
    if (typeof file.filename !== 'string' || !Number.isSafeInteger(size) || size < 0 || typeof file.sha256 !== 'string') return []
    const role: 'input' | 'output' | undefined = file.role === 'input' || file.role === 'output' ? file.role : undefined
    return [{ filename: file.filename, size, sha256: file.sha256, ...(role ? { role } : {}) }]
  })
  const cases = raw.cases.flatMap(item => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return []
    const pair = item as Record<string, unknown>
    if (typeof pair.input !== 'string' || typeof pair.output !== 'string') return []
    const source: 'sample' | 'hack' | 'official' = pair.source === 'sample' || pair.source === 'hack' ? pair.source : 'official'
    return [{ input: pair.input, output: pair.output, source, ...(Number.isSafeInteger(pair.order) ? { order: Number(pair.order) } : {}) }]
  })
  if (!files.length || !cases.length || files.length > MAX_FILE_COUNT || cases.length > MAX_FILE_COUNT) throw new Error('Testdata package manifest is invalid')
  if (typeof raw.judgeConfig !== 'undefined' && raw.judgeConfig !== null && typeof raw.judgeConfig !== 'string') throw new Error('Testdata package manifest is invalid')
  return {
    format: 'carits-testdata', version: Number(raw.version), problemId: Number(raw.problemId), slot: 'STABLE',
    ...(typeof raw.graphHash === 'string' ? { graphHash: raw.graphHash } : {}),
    ...(typeof raw.judgeConfigHash === 'string' ? { judgeConfigHash: raw.judgeConfigHash } : {}),
    ...(typeof raw.judgeConfig === 'string' || raw.judgeConfig === null ? { judgeConfig: raw.judgeConfig } : {}),
    ...(typeof raw.scoreSpec !== 'undefined' ? { scoreSpec: raw.scoreSpec as Prisma.InputJsonValue } : {}), files, cases,
  }
}

export function validateZipEntryCompression(compressedSize: number, uncompressedSize: number) {
  if (!Number.isFinite(MAX_ZIP_COMPRESSION_RATIO) || MAX_ZIP_COMPRESSION_RATIO <= 0
    || !Number.isFinite(compressedSize) || compressedSize < 0 || !Number.isFinite(uncompressedSize) || uncompressedSize < 0) {
    throw new Error('Testdata operation failed')
  }
  // Empty entries are harmless; a non-empty entry with no compressed payload
  // is malformed (or a zip-bomb declaration) and must fail closed.
  if (uncompressedSize > 0 && compressedSize === 0) throw new Error('Testdata operation failed')
  if (compressedSize > 0 && uncompressedSize / compressedSize > MAX_ZIP_COMPRESSION_RATIO) {
    throw new Error('Testdata operation failed')
  }
}

/**
 * Testdata is append-only.  Upload names are presentation details supplied by
 * the user (or by a ZIP); storage names are always numeric so a later upload
 * can never replace an existing file.  A paired input/output keeps one index.
 */
export function assignNumericTestdataNames<T extends { filename: string }>(files: readonly T[], existingNames: readonly string[]) {
  const maxIndex = existingNames.reduce((max, filename) => {
    const match = path.posix.basename(filename.replace(/\\/g, '/')).match(/^(\d+)\.[^.]+$/)
    if (!match) return max
    const value = Number(match[1])
    return Number.isSafeInteger(value) ? Math.max(max, value) : max
  }, -1)
  let nextIndex = Math.max(1, maxIndex + 1)
  const detected = inspectTestdataPairs(files.map(file => file.filename))
  const pairGroupByIndex = new Map<number, string>()
  const pairedIndices = new Set<number>()
  for (const [pairIndex, pair] of detected.pairs.entries()) {
    const inputIndex = files.findIndex((file, index) => !pairedIndices.has(index) && file.filename === pair.input)
    const outputIndex = files.findIndex((file, index) => !pairedIndices.has(index) && index !== inputIndex && file.filename === pair.output)
    if (inputIndex < 0 || outputIndex < 0) continue
    const group = `pair:${pairIndex}`
    pairGroupByIndex.set(inputIndex, group)
    pairGroupByIndex.set(outputIndex, group)
    pairedIndices.add(inputIndex)
    pairedIndices.add(outputIndex)
  }
  const seen = new Set<string>()
  const assigned = new Map<string, number>()
  return files.map((file, index) => {
    const group = pairGroupByIndex.get(index) || `single:${index}`
    if (!assigned.has(group)) assigned.set(group, nextIndex++)
    const original = file.filename.replace(/\\/g, '/')
    const parts = original.split('/')
    const basename = parts[parts.length - 1]
    const extension = basename.includes('.') ? basename.slice(basename.lastIndexOf('.')) : ''
    const directory = parts.length > 1 && ['input', 'output', 'answer'].includes(parts[0].toLowerCase()) ? `${parts[0]}/` : ''
    const filename = `${directory}${assigned.get(group)}${extension}`
    const normalized = filename.toLowerCase()
    if (seen.has(normalized)) throw new Error('Testdata operation failed')
    seen.add(normalized)
    return { ...file, filename }
  })
}

export function prepareTestdataUpload(problemId: string) {
  const uploadId = crypto.randomUUID()
  const uploadPath = path.join(STAGING_DIR, problemId, uploadId)
  fs.mkdirSync(uploadPath, { recursive: true })
  return { uploadId, uploadPath }
}

/** Create/reopen the private staging directory for a durable import operation. */
export function prepareTestdataOperationUpload(problemId: string, operationId: string) {
  if (!/^[0-9a-f-]{36}$/i.test(operationId)) throw new Error('Testdata operation failed')
  const uploadPath = path.join(STAGING_DIR, problemId, operationId)
  fs.mkdirSync(uploadPath, { recursive: true })
  return uploadPath
}

// 只有持有清单的请求才能移交文件，待提交目录不与上传请求共用。
export function stageTestdataOperationFiles(problemId: string, operationId: string, uploadPath: string) {
  const operationPath = prepareTestdataOperationUpload(problemId, operationId)
  fs.renameSync(path.join(uploadPath, 'extracted'), path.join(operationPath, 'extracted'))
}

const storage = multer.diskStorage({
  destination: (req: TestdataUploadRequest, _file, callback) => {
    if (!req.testdataUploadPath) return callback(new Error('Testdata operation failed'), '')
    fs.mkdirSync(req.testdataUploadPath, { recursive: true })
    callback(null, req.testdataUploadPath)
  },
  filename: (_req, file, callback) => {
    callback(null, `${crypto.randomUUID()}${path.extname(file.originalname || '')}`)
  },
})

export const testdataUpload = multer({
  storage,
  limits: { files: MAX_FILE_COUNT, fileSize: MAX_FILE_SIZE },
})

export function cleanupTestdataStaging(dir: string | undefined) {
  if (!dir) return
  const resolved = path.resolve(dir)
  const staging = path.resolve(STAGING_DIR)
  if (resolved === staging || !resolved.startsWith(staging + path.sep)) return
  fs.rmSync(resolved, { recursive: true, force: true })
}

export function normalizeTestdataName(input: string): string {
  const normalized = input.replace(/\\/g, '/').replace(/^\.\//, '')
  if (!normalized || normalized.includes('\0')) throw new Error('Testdata operation failed')
  if (normalized.startsWith('/') || /^[A-Za-z]:/.test(normalized)) throw new Error('Testdata operation failed')
  const parts = normalized.split('/')
  if (parts.length > MAX_ZIP_DEPTH) throw new Error('Testdata operation failed')
  if (parts.some(part => !part || part === '.' || part === '..')) throw new Error('Testdata operation failed')
  if (parts.some(part => /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(part))) {
    throw new Error('Testdata operation failed')
  }
  return parts.join('/')
}

export function safeTestdataJoin(baseDir: string, relativeName: string): string {
  const safeName = normalizeTestdataName(relativeName)
  const resolved = path.resolve(baseDir, safeName.split('/').join(path.sep))
  const base = path.resolve(baseDir)
  if (!resolved.startsWith(base + path.sep) && resolved !== base) throw new Error('Testdata operation failed')
  return resolved
}

function streamHashFile(filePath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256')
    const stream = fs.createReadStream(filePath)
    stream.on('data', chunk => hash.update(chunk))
    stream.on('error', reject)
    stream.on('end', () => resolve(hash.digest('hex')))
  })
}

function openZip(zipPath: string): Promise<yauzl.ZipFile> {
  return new Promise((resolve, reject) => {
    yauzl.open(zipPath, { lazyEntries: true, autoClose: true, strictFileNames: true }, (error, zipFile) => {
      if (error || !zipFile) return reject(error || new Error('Testdata operation failed'))
      resolve(zipFile)
    })
  })
}

function readZipEntry(zipFile: yauzl.ZipFile, entry: yauzl.Entry): Promise<NodeJS.ReadableStream> {
  return new Promise((resolve, reject) => {
    zipFile.openReadStream(entry, (error, stream) => {
      if (error || !stream) return reject(error || new Error('Testdata operation failed'))
      resolve(stream)
    })
  })
}

function writeEntry(stream: NodeJS.ReadableStream, targetPath: string, expectedSize: number) {
  return new Promise<{ size: number; sha256: string }>((resolve, reject) => {
    const hash = crypto.createHash('sha256')
    let size = 0
    fs.mkdirSync(path.dirname(targetPath), { recursive: true })
    const output = fs.createWriteStream(targetPath, { flags: 'wx' })
    stream.on('data', chunk => {
      size += Buffer.byteLength(chunk)
      if (size > MAX_FILE_SIZE) return (stream as any).destroy(new Error('Testdata operation failed'))
      hash.update(chunk)
    })
    stream.on('error', reject)
    output.on('error', reject)
    output.on('finish', () => {
      if (expectedSize >= 0 && size !== expectedSize) return reject(new Error('Testdata operation failed'))
      resolve({ size, sha256: hash.digest('hex') })
    })
    stream.pipe(output)
  })
}

async function extractZip(zipPath: string, destinationDir: string): Promise<StagedTestdataFile[]> {
  const zipFile = await openZip(zipPath)
  const files: StagedTestdataFile[] = []
  let totalSize = 0
  const seen = new Set<string>()
  return new Promise((resolve, reject) => {
    const fail = (error: Error) => {
      try { zipFile.close() } catch { /* ignore */ }
      reject(error)
    }
    zipFile.on('entry', async entry => {
      try {
        if (/\/$/.test(entry.fileName)) return zipFile.readEntry()
        const mode = (entry.externalFileAttributes >>> 16) & 0o170000
        if (mode === 0o120000 || entry.uncompressedSize > MAX_FILE_SIZE) throw new Error('Testdata operation failed')
        validateZipEntryCompression(entry.compressedSize, entry.uncompressedSize)
        totalSize += entry.uncompressedSize
        if (totalSize > MAX_TOTAL_SIZE || files.length >= MAX_FILE_COUNT) throw new Error('Testdata operation failed')
        const filename = normalizeTestdataName(entry.fileName)
        const key = filename.toLowerCase()
        if (seen.has(key)) throw new Error('Testdata operation failed')
        seen.add(key)
        const targetPath = safeTestdataJoin(destinationDir, filename)
        const written = await writeEntry(await readZipEntry(zipFile, entry), targetPath, entry.uncompressedSize)
        files.push({ filename, path: targetPath, ...written })
        zipFile.readEntry()
      } catch (error) {
        fail(error instanceof Error ? error : new Error('Testdata operation failed'))
      }
    })
    zipFile.on('end', () => resolve(files))
    zipFile.on('error', fail)
    zipFile.readEntry()
  })
}

export async function collectUploadedTestdata(
  files: Express.Multer.File[],
  stagingDir: string,
): Promise<CollectedTestdataFiles> {
  const collected: CollectedTestdataFiles = []
  let packageManifest: TestdataPackageManifest | undefined
  const extractedDir = path.join(stagingDir, 'extracted')
  fs.mkdirSync(extractedDir, { recursive: true })
  for (const file of files) {
    if (file.originalname.toLowerCase().endsWith('.zip')) {
      const extracted = await extractZip(file.path, extractedDir)
      const manifest = extracted.find(item => /^(?:data\/)?manifest\.json$/i.test(item.filename))
      if (manifest) {
        const parsed = parseTestdataPackageManifest(manifest.path)
        if (packageManifest && JSON.stringify(packageManifest) !== JSON.stringify(parsed)) throw new Error('Multiple testdata package manifests conflict')
        packageManifest = parsed
        await fs.promises.unlink(manifest.path).catch(() => undefined)
        extracted.splice(extracted.indexOf(manifest), 1)
      }
      collected.push(...extracted)
      continue
    }
    // Preserve a browser directory upload's relative path so pairing is based
    // on the batch's logical layout.  Flattening here would make
    // `subtask1/1.in` and `subtask2/1.in` collide before the parser can report
    // an ambiguity.  Absolute paths are rejected by normalizeTestdataName.
    const filename = normalizeTestdataName(file.originalname)
    const targetPath = safeTestdataJoin(extractedDir, filename)
    if (fs.existsSync(targetPath)) throw new Error('Testdata operation failed')
    fs.renameSync(file.path, targetPath)
    collected.push({ filename, path: targetPath, size: file.size, sha256: await streamHashFile(targetPath) })
  }
  if (collected.length > MAX_FILE_COUNT || collected.reduce((sum, file) => sum + file.size, 0) > MAX_TOTAL_SIZE) {
    throw new Error('Testdata operation failed')
  }
  const names = new Set<string>()
  for (const file of collected) {
    const key = file.filename.toLowerCase()
    if (names.has(key)) throw new Error('Testdata operation failed')
    names.add(key)
  }
  const sorted = naturalSortTestdata(collected) as CollectedTestdataFiles
  if (packageManifest) sorted.packageManifest = packageManifest
  return sorted
}

export function naturalCompareTestdata(a: string, b: string) {
  return a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' })
}

export function naturalSortTestdata<T extends { filename: string }>(files: T[]): T[] {
  return [...files].sort((a, b) => naturalCompareTestdata(a.filename, b.filename))
}

function pairKey(filename: string): { key: string; role: 'input' | 'output' } | null {
  const normalized = filename.replace(/\\/g, '/')
  const lower = normalized.toLowerCase()
  const ext = lower.match(/\.(in|out|ans|txt)$/)?.[1]
  if (!ext) return null
  if (lower.startsWith('input/')) return { key: normalized.slice(6).replace(/\.[^.]+$/, ''), role: 'input' }
  if (lower.startsWith('output/')) return { key: normalized.slice(7).replace(/\.[^.]+$/, ''), role: 'output' }
  if (lower.startsWith('answer/')) return { key: normalized.slice(7).replace(/\.[^.]+$/, ''), role: 'output' }
  if (ext === 'in') return { key: normalized.replace(/\.[^.]+$/, ''), role: 'input' }
  if (ext === 'out' || ext === 'ans') return { key: normalized.replace(/\.[^.]+$/, ''), role: 'output' }
  return null
}

export function autoDetectTestdataPairs(filenames: string[]) {
  return inspectTestdataPairs(filenames).pairs
}

export function unmatchedTestdataFiles(filenames: string[], pairs: Array<{ input: string; output: string }>) {
  const matched = new Set(pairs.flatMap(pair => [pair.input, pair.output]))
  return filenames.filter(filename => !matched.has(filename)).sort(naturalCompareTestdata)
}

export function testdataProblemDir(problemId: string) {
  return path.join(TESTDATA_DIR, problemId)
}

export function testdataFilePath(problemId: string, filename: string) {
  return safeTestdataJoin(testdataProblemDir(problemId), filename)
}

export function promoteStagedTestdata(problemId: string, file: StagedTestdataFile) {
  const target = testdataFilePath(problemId, file.filename)
  fs.mkdirSync(path.dirname(target), { recursive: true })
  // The staging directory lives below TESTDATA_DIR, so a hard-link gives us a
  // no-overwrite publish primitive.  renameSync would silently replace a
  // stray physical file between the DB check and the publish.
  try {
    fs.linkSync(file.path, target)
    fs.unlinkSync(file.path)
  } catch (error: any) {
    if (error?.code !== 'EXDEV') throw error
    fs.copyFileSync(file.path, target, fs.constants.COPYFILE_EXCL)
    fs.unlinkSync(file.path)
  }
  return target
}

export function testdataFileExists(problemId: string, filename: string) {
  return fs.existsSync(testdataFilePath(problemId, filename))
}

export async function testdataFileMatches(problemId: string, file: { filename: string; size: number; sha256?: string | null }) {
  try {
    const filePath = testdataFilePath(problemId, file.filename)
    // Local evaluation data is an evidence source, not just a convenient
    // pathname.  Do not follow a symlink (including a symlinked parent
    // directory) while checking the bytes; otherwise a later filesystem
    // change could make a previously registered file point at another
    // problem or volume without changing the database row.
    const root = path.resolve(testdataProblemDir(problemId))
    const resolvedPath = path.resolve(filePath)
    const rootReal = await fs.promises.realpath(root)
    const fileReal = await fs.promises.realpath(resolvedPath)
    if (rootReal !== root || fileReal !== resolvedPath || !fileReal.startsWith(root + path.sep)) return false
    const stat = await fs.promises.lstat(filePath)
    if (stat.isSymbolicLink() || !stat.isFile() || stat.size !== file.size) return false
    if (!file.sha256) return false
    const hash = crypto.createHash('sha256')
    for await (const chunk of fs.createReadStream(filePath)) hash.update(chunk)
    return hash.digest('hex') === file.sha256
  } catch {
    return false
  }
}

export function removeTestdataFile(problemId: string, filename: string) {
  const filePath = testdataFilePath(problemId, filename)
  if (fs.existsSync(filePath)) fs.unlinkSync(filePath)
}

function backupPath(stagingDir: string, filename: string) {
  const digest = crypto.createHash('sha256').update(filename).digest('hex')
  const dir = path.join(stagingDir, '.rollback')
  fs.mkdirSync(dir, { recursive: true })
  return path.join(dir, digest)
}

export function copyTestdataBackup(problemId: string, filename: string, stagingDir: string) {
  const source = testdataFilePath(problemId, filename)
  if (!fs.existsSync(source)) return null
  const backup = backupPath(stagingDir, filename)
  fs.copyFileSync(source, backup, fs.constants.COPYFILE_EXCL)
  return backup
}

export function moveTestdataToBackup(problemId: string, filename: string, stagingDir: string) {
  const source = testdataFilePath(problemId, filename)
  if (!fs.existsSync(source)) return null
  const backup = backupPath(stagingDir, filename)
  fs.renameSync(source, backup)
  return backup
}

export function restoreTestdataBackup(problemId: string, filename: string, backup: string | null) {
  const target = testdataFilePath(problemId, filename)
  if (fs.existsSync(target)) fs.unlinkSync(target)
  if (!backup || !fs.existsSync(backup)) return
  fs.mkdirSync(path.dirname(target), { recursive: true })
  fs.renameSync(backup, target)
}

export function createTestdataReadStream(problemId: string, filename: string) {
  return fs.createReadStream(testdataFilePath(problemId, filename))
}

/**
 * Open a file that was produced by the current multipart staging operation.
 * Routes must not read arbitrary filesystem paths directly; validating the
 * path here keeps the Judge relay behind the storage boundary and prevents a
 * future caller from turning the durable upload endpoint into a file reader.
 */
export function createStagedTestdataReadStream(stagingDir: string, filePath: string) {
  const root = path.resolve(stagingDir)
  const resolved = path.resolve(filePath)
  if (!resolved.startsWith(root + path.sep) || resolved === root) throw new Error('Testdata operation failed')
  return fs.createReadStream(resolved)
}

export function testdataDownloadName(filename: string) {
  return path.basename(filename)
}

export function testdataContentDisposition(filename: string) {
  return `attachment; filename*=UTF-8''${encodeURIComponent(filename)}`
}
