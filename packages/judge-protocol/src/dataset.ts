export type JudgeDatasetSlot = 'STABLE' | 'EVOLVING'
export type JudgeDatasetFileRole = 'input' | 'output'

export interface JudgeDatasetFile {
  logicalName: string
  objectSha256: string
  size: number
  role: JudgeDatasetFileRole
}

export interface JudgeDatasetManifest {
  schemaVersion: 1
  problemId: string
  slot: JudgeDatasetSlot
  graphHash: string
  judgeConfigHash: string
  manifestHash: string
  objectCount: number
  totalBytes: number
  files: JudgeDatasetFile[]
}

export type JudgeDatasetManifestPayload = Omit<JudgeDatasetManifest, 'manifestHash'>
export type JudgeDatasetManifestInput = Omit<JudgeDatasetManifestPayload, 'objectCount' | 'totalBytes'>

export type JudgeDatasetReplicaStatus = 'missing' | 'syncing' | 'verifying' | 'ready' | 'failed' | 'corrupted' | 'stale'

export interface JudgeDatasetIdentity {
  problemId: string
  slot: JudgeDatasetSlot
  manifestHash: string
}

export interface JudgeDatasetReplicaInventoryEntry extends JudgeDatasetIdentity {
  replicaId: string
  status: JudgeDatasetReplicaStatus
  transferredBytes?: number
  verifiedObjectCount?: number
}

export function isDatasetDigest(value: unknown): value is string {
  return typeof value === 'string' && /^[a-fA-F0-9]{64}$/.test(value)
}

/** 使用可跨平台物化的相对 POSIX 逻辑名，不接受路径别名。 */
export function isSafeDatasetLogicalName(value: unknown): value is string {
  if (typeof value !== 'string' || value.length === 0 || value.length > 1024) return false
  return value.split('/').every(segment =>
    segment.length > 0 && segment.length <= 255
    && /^[A-Za-z0-9._-]+$/.test(segment)
    && segment !== '.' && segment !== '..' && !segment.endsWith('.')
    && !/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(segment))
}

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('DATASET_MANIFEST_INVALID')
  return value as Record<string, unknown>
}

function digest(value: unknown): string {
  if (!isDatasetDigest(value)) throw new Error('DATASET_DIGEST_INVALID')
  return value.toLowerCase()
}

function size(value: unknown): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) throw new Error('DATASET_SIZE_INVALID')
  return value === 0 ? 0 : value
}

/** 白名单重建载荷，绝对路径、凭据等未知字段不会参与序列化或哈希。 */
export function canonicalizeJudgeDatasetManifest(value: unknown): JudgeDatasetManifestPayload {
  const source = record(value)
  if (source.schemaVersion !== 1) throw new Error('DATASET_SCHEMA_UNSUPPORTED')
  if (typeof source.problemId !== 'string' || !isSafeDatasetLogicalName(source.problemId) || source.problemId.includes('/')) {
    throw new Error('DATASET_PROBLEM_ID_INVALID')
  }
  if (source.slot !== 'STABLE' && source.slot !== 'EVOLVING') throw new Error('DATASET_SLOT_INVALID')
  const graphHash = digest(source.graphHash)
  const judgeConfigHash = digest(source.judgeConfigHash)
  if (!Array.isArray(source.files)) throw new Error('DATASET_FILES_INVALID')
  const names = new Set<string>()
  const objects = new Map<string, number>()
  const files: JudgeDatasetFile[] = []
  for (const item of source.files) {
    const file = record(item)
    if (!isSafeDatasetLogicalName(file.logicalName)) throw new Error('DATASET_LOGICAL_NAME_INVALID')
    if (names.has(file.logicalName)) throw new Error('DATASET_LOGICAL_NAME_DUPLICATE')
    names.add(file.logicalName)
    if (file.role !== 'input' && file.role !== 'output') throw new Error('DATASET_ROLE_INVALID')
    const objectSha256 = digest(file.objectSha256)
    const objectSize = size(file.size)
    if (objects.has(objectSha256) && objects.get(objectSha256) !== objectSize) throw new Error('DATASET_OBJECT_SIZE_CONFLICT')
    objects.set(objectSha256, objectSize)
    files.push({ logicalName: file.logicalName, objectSha256, size: objectSize, role: file.role })
  }
  // 文件与子目录不能互相覆盖；排序不使用受运行环境语言影响的 localeCompare。
  for (const name of names) {
    const segments = name.split('/')
    for (let index = 1; index < segments.length; index++) {
      if (names.has(segments.slice(0, index).join('/'))) throw new Error('DATASET_LOGICAL_NAME_CONFLICT')
    }
  }
  files.sort((left, right) => left.logicalName < right.logicalName ? -1 : left.logicalName > right.logicalName ? 1 : 0)
  let totalBytes = 0
  for (const objectSize of objects.values()) totalBytes = size(totalBytes + objectSize)
  const objectCount = objects.size
  if (source.objectCount !== undefined && size(source.objectCount) !== objectCount) throw new Error('DATASET_OBJECT_COUNT_MISMATCH')
  if (source.totalBytes !== undefined && size(source.totalBytes) !== totalBytes) throw new Error('DATASET_TOTAL_BYTES_MISMATCH')
  return { schemaVersion: 1, problemId: source.problemId, slot: source.slot, graphHash, judgeConfigHash, objectCount, totalBytes, files }
}

/** manifestHash 不属于 canonical payload；键顺序由白名单构建顺序固定。 */
export function serializeJudgeDatasetManifest(value: unknown): string {
  return JSON.stringify(canonicalizeJudgeDatasetManifest(value))
}

export async function computeJudgeDatasetManifestHash(value: unknown): Promise<string> {
  const bytes = new TextEncoder().encode(serializeJudgeDatasetManifest(value))
  const hash = await globalThis.crypto.subtle.digest('SHA-256', bytes)
  return Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join('')
}

export async function createJudgeDatasetManifest(value: unknown): Promise<JudgeDatasetManifest> {
  const payload = canonicalizeJudgeDatasetManifest(value)
  return { ...payload, manifestHash: await computeJudgeDatasetManifestHash(payload) }
}

/** 不可信清单校验失败返回 false；成功后仍应以 canonical payload 物化文件。 */
export async function verifyJudgeDatasetManifest(value: unknown): Promise<boolean> {
  try {
    const source = record(value)
    if (!isDatasetDigest(source.manifestHash) || source.objectCount === undefined || source.totalBytes === undefined) return false
    return digest(source.manifestHash) === await computeJudgeDatasetManifestHash(value)
  } catch {
    return false
  }
}
