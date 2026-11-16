import { isSafeDatasetLogicalName } from './dataset'

export const HOME_INVENTORY_MAX_FILES = 100_000
export const HOME_INVENTORY_MAX_FILENAME_LENGTH = 512
export const HOME_INVENTORY_MAX_CHUNK_FILES = 10_000

export type HomeInventoryFileRole = 'input' | 'output'

export interface HomeInventoryFile {
  filename: string
  size: number
  sha256: string
  role: HomeInventoryFileRole
}

export interface HomeInventoryChunk {
  index: number
  count: number
  sha256: string
}

export interface HomeInventoryPayload {
  snapshotId: string
  /**
   * The platform request which caused this snapshot.  It is optional during
   * the compatibility window for older Judges, but new clients should always
   * echo it so inventory evidence can be attached to a durable operation.
   */
  requestId?: string
  problemId: string
  judgeId: string
  homeEpoch: string
  connectionId: string
  processBootId: string
  dataVolumeId: string
  inventoryEpoch: string
  sequence: string
  complete: boolean
  inventoryManifestHash: string
  fileCount: number
  objectCount: number
  totalBytes: number
  generatedAt: number
  files: HomeInventoryFile[]
  chunk?: HomeInventoryChunk
}

export interface HomeInventoryRequestPayload {
  problemId: string
  homeEpoch: string
  requestId: string
  maxEntries?: number
}

/** Canonical manifest serialization shared by Judge and platform hashing. */
export function homeInventoryManifestCanonical(files: readonly HomeInventoryFile[]) {
  return files.slice().sort((a, b) => a.filename.localeCompare(b.filename))
    .map(file => `${file.filename}:${file.sha256}:${file.size}:${file.role}\n`).join('')
}

/**
 * Canonical bytes covered by an individual inventory chunk.  A chunk digest
 * is deliberately defined over the same file identity tuple as the complete
 * manifest, so the receiver can reject a truncated or swapped chunk before
 * it is persisted.  The chunk index is transport metadata and is not part of
 * the digest; reordering files must therefore produce the same digest.
 */
export function homeInventoryChunkCanonical(files: readonly HomeInventoryFile[]) {
  return homeInventoryManifestCanonical(files)
}

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('HOME_INVENTORY_PAYLOAD_INVALID')
  return value as Record<string, unknown>
}

function identity(value: unknown, code = 'HOME_INVENTORY_IDENTITY_INVALID') {
  if (typeof value !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,127}$/.test(value)) throw new Error(code)
  return value
}

function decimal(value: unknown, code = 'HOME_INVENTORY_INTEGER_INVALID', allowZero = true) {
  if (typeof value !== 'string' || !/^(0|[1-9][0-9]{0,18})$/.test(value)) throw new Error(code)
  if (!allowZero && value === '0') throw new Error(code)
  return value
}

function count(value: unknown, code = 'HOME_INVENTORY_COUNT_INVALID') {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0 || value > HOME_INVENTORY_MAX_FILES) throw new Error(code)
  return value
}

function bytes(value: unknown) {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) throw new Error('HOME_INVENTORY_BYTES_INVALID')
  return value
}

function digest(value: unknown, code = 'HOME_INVENTORY_DIGEST_INVALID') {
  if (typeof value !== 'string' || !/^[a-f0-9]{64}$/.test(value)) throw new Error(code)
  return value
}

function parseFile(value: unknown): HomeInventoryFile {
  const item = object(value)
  if (typeof item.filename !== 'string' || item.filename.length === 0
    || item.filename.length > HOME_INVENTORY_MAX_FILENAME_LENGTH
    || !isSafeDatasetLogicalName(item.filename)) throw new Error('HOME_INVENTORY_FILENAME_INVALID')
  if (item.role !== 'input' && item.role !== 'output') throw new Error('HOME_INVENTORY_ROLE_INVALID')
  return { filename: item.filename, size: bytes(item.size), sha256: digest(item.sha256), role: item.role }
}

function validateFiles(files: HomeInventoryFile[]) {
  const names = new Set<string>()
  const objects = new Map<string, number>()
  let totalBytes = 0
  for (const file of files) {
    if (names.has(file.filename)) throw new Error('HOME_INVENTORY_FILENAME_DUPLICATE')
    names.add(file.filename)
    const previousSize = objects.get(file.sha256)
    if (previousSize !== undefined && previousSize !== file.size) throw new Error('HOME_INVENTORY_OBJECT_SIZE_CONFLICT')
    if (previousSize === undefined) {
      objects.set(file.sha256, file.size)
      if (file.size > Number.MAX_SAFE_INTEGER - totalBytes) throw new Error('HOME_INVENTORY_BYTES_INVALID')
      totalBytes += file.size
    }
  }
  // A regular file cannot coexist with a child path on the same volume.
  for (const filename of names) {
    const segments = filename.split('/')
    for (let index = 1; index < segments.length; index++) {
      if (names.has(segments.slice(0, index).join('/'))) throw new Error('HOME_INVENTORY_FILENAME_CONFLICT')
    }
  }
  return { objectCount: objects.size, totalBytes }
}

export function parseHomeInventoryPayload(value: unknown): HomeInventoryPayload {
  const item = object(value)
  const files = Array.isArray(item.files) && item.files.length <= HOME_INVENTORY_MAX_CHUNK_FILES
    ? item.files.map(parseFile)
    : (() => { throw new Error('HOME_INVENTORY_FILES_INVALID') })()
  const fileSummary = validateFiles(files)
  const fileCount = count(item.fileCount)
  const objectCount = count(item.objectCount)
  if (typeof item.complete !== 'boolean' || typeof item.generatedAt !== 'number'
    || !Number.isSafeInteger(item.generatedAt) || item.generatedAt <= 0
    || fileCount < files.length || objectCount < fileSummary.objectCount
    || bytes(item.totalBytes) < fileSummary.totalBytes
    || item.complete && (fileCount !== files.length || objectCount !== fileSummary.objectCount || item.totalBytes !== fileSummary.totalBytes)) throw new Error('HOME_INVENTORY_SUMMARY_INVALID')
  const chunk = item.chunk === undefined ? undefined : (() => {
    const value = object(item.chunk)
    if (typeof value.index !== 'number' || !Number.isSafeInteger(value.index) || value.index < 0
      || typeof value.count !== 'number' || !Number.isSafeInteger(value.count) || value.count <= 0
      || value.index >= value.count) throw new Error('HOME_INVENTORY_CHUNK_INVALID')
    return { index: value.index, count: value.count, sha256: digest(value.sha256, 'HOME_INVENTORY_CHUNK_DIGEST_INVALID') }
  })()
  if (!item.complete && !chunk) throw new Error('HOME_INVENTORY_CHUNK_REQUIRED')
  const requestId = item.requestId === undefined ? undefined : identity(item.requestId, 'HOME_INVENTORY_REQUEST_ID_INVALID')
  return {
    snapshotId: identity(item.snapshotId), problemId: decimal(item.problemId, 'HOME_INVENTORY_PROBLEM_ID_INVALID', false),
    judgeId: identity(item.judgeId), homeEpoch: decimal(item.homeEpoch, 'HOME_INVENTORY_HOME_EPOCH_INVALID', false),
    connectionId: identity(item.connectionId), processBootId: identity(item.processBootId), dataVolumeId: identity(item.dataVolumeId),
    ...(requestId === undefined ? {} : { requestId }),
    inventoryEpoch: decimal(item.inventoryEpoch), sequence: decimal(item.sequence), complete: item.complete,
    inventoryManifestHash: digest(item.inventoryManifestHash), fileCount, objectCount, totalBytes: bytes(item.totalBytes),
    generatedAt: item.generatedAt, files, ...(chunk ? { chunk } : {}),
  }
}

export function parseHomeInventoryRequest(value: unknown): HomeInventoryRequestPayload {
  const item = object(value)
  const maxEntries = item.maxEntries === undefined ? undefined : count(item.maxEntries, 'HOME_INVENTORY_MAX_ENTRIES_INVALID')
  if (maxEntries !== undefined && (maxEntries === 0 || maxEntries > HOME_INVENTORY_MAX_CHUNK_FILES)) throw new Error('HOME_INVENTORY_MAX_ENTRIES_INVALID')
  return {
    problemId: decimal(item.problemId, 'HOME_INVENTORY_PROBLEM_ID_INVALID', false),
    homeEpoch: decimal(item.homeEpoch, 'HOME_INVENTORY_HOME_EPOCH_INVALID', false),
    requestId: identity(item.requestId, 'HOME_INVENTORY_REQUEST_ID_INVALID'),
    ...(maxEntries === undefined ? {} : { maxEntries }),
  }
}

