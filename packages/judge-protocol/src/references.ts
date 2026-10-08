import { isSafeDatasetLogicalName, type JudgeDatasetIdentity } from './dataset'
import { capacityInteger, type JudgeHomeTaskReference } from './capacity'

export const DATASET_REFERENCES_CAPABILITY = 'dataset_references_v1'
export interface JudgeDatasetTaskPinBinding {
  taskType: 'submission' | 'hack' | 'candidate_evaluation' | 'quality_evaluation_verification'
  taskId: string
  judgeAttemptId?: string
  fencingToken: string
  home: JudgeHomeTaskReference
}
export interface JudgeDatasetReleasedTaskPin extends JudgeDatasetIdentity {
  leaseId: string
  binding: JudgeDatasetTaskPinBinding
  sandboxGenerationId: string
  pinDigest: string
  currentHome: JudgeHomeTaskReference
}
export interface JudgeDatasetTaskPin extends JudgeDatasetIdentity {
  leaseId: string
  /** 仅本地原启动身份和沙箱退出已被核实时为 true；控制面不能从 PID 推断。 */
  ownerStopped: boolean
  binding?: JudgeDatasetTaskPinBinding
  sandboxGenerationId?: string
  pinDigest?: string
}
export interface JudgeDatasetReferenceInventory {
  connectionId: string
  processBootId: string
  dataVolumeId: string
  taskPins: JudgeDatasetTaskPin[]
}
export interface JudgeDatasetReferenceSnapshot {
  complete: boolean
  sessionId: string
  processBootId: string
  dataVolumeId: string | null
  sequence: number
  expiresAt: number
  protectedManifestHashes: string[]
  unreferencedManifestHashes: string[]
  protectedObjects: Array<{ problemId: string; sha256: string }>
  releasedTaskLeaseIds: string[]
  /** 精确停止授权仅解除原任务 pin，不表示清单可以删除。 */
  releasedTaskPins?: JudgeDatasetReleasedTaskPin[]
}

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('DATA_GC_UNCERTAIN')
  return value as Record<string, unknown>
}
function identity(value: unknown): string {
  if (typeof value !== 'string' || value.length === 0 || value.length > 128 || /[\x00-\x1f\x7f]/.test(value)) throw new Error('DATA_GC_UNCERTAIN')
  return value
}
function home(value: unknown): JudgeHomeTaskReference {
  const data = record(value)
  if (capacityInteger(data.homeEpoch) === 0n) throw new Error('DATA_GC_UNCERTAIN')
  return { homeJudgeId: identity(data.homeJudgeId), homeEpoch: String(data.homeEpoch),
    connectionId: identity(data.connectionId), processBootId: identity(data.processBootId), dataVolumeId: identity(data.dataVolumeId) }
}
export function parseDatasetTaskPinBinding(value: unknown): JudgeDatasetTaskPinBinding {
  const data = record(value)
  if (!['submission', 'hack', 'candidate_evaluation', 'quality_evaluation_verification'].includes(String(data.taskType))
    || data.taskType === 'submission' && data.judgeAttemptId === undefined) throw new Error('DATA_GC_UNCERTAIN')
  return { taskType: data.taskType as JudgeDatasetTaskPinBinding['taskType'], taskId: identity(data.taskId),
    fencingToken: identity(data.fencingToken), home: home(data.home),
    ...(data.judgeAttemptId === undefined ? {} : { judgeAttemptId: identity(data.judgeAttemptId) }) }
}
function bindingEvidence(data: Record<string, unknown>) {
  const present = [data.binding, data.sandboxGenerationId, data.pinDigest].filter(value => value !== undefined).length
  if (present !== 0 && present !== 3) throw new Error('DATA_GC_UNCERTAIN')
  return present === 0 ? {} : { binding: parseDatasetTaskPinBinding(data.binding),
    sandboxGenerationId: digest(data.sandboxGenerationId), pinDigest: digest(data.pinDigest) }
}
function problem(value: unknown): string {
  const id = identity(value)
  if (!isSafeDatasetLogicalName(id) || id.includes('/')) throw new Error('DATA_GC_UNCERTAIN')
  return id
}
function digest(value: unknown): string {
  if (typeof value !== 'string' || !/^[a-f0-9]{64}$/.test(value)) throw new Error('DATA_GC_UNCERTAIN')
  return value
}
function lease(value: unknown): string {
  if (typeof value !== 'string' || !/^[a-f0-9-]{36}$/.test(value)) throw new Error('DATA_GC_UNCERTAIN')
  return value
}
function array(value: unknown): unknown[] {
  if (!Array.isArray(value) || value.length > 100_000) throw new Error('DATA_GC_UNCERTAIN')
  return value
}
function unique<T>(values: T[], key: (value: T) => string): T[] {
  if (new Set(values.map(key)).size !== values.length) throw new Error('DATA_GC_UNCERTAIN')
  return values
}
export function parseDatasetReferenceInventory(value: unknown): JudgeDatasetReferenceInventory {
  const data = record(value)
  const taskPins = array(data.taskPins).map(value => {
    const pin = record(value)
    if (!['STABLE', 'EVOLVING'].includes(String(pin.slot)) || typeof pin.ownerStopped !== 'boolean') throw new Error('DATA_GC_UNCERTAIN')
    return { leaseId: lease(pin.leaseId), problemId: problem(pin.problemId), slot: pin.slot as 'STABLE' | 'EVOLVING',
      manifestHash: digest(pin.manifestHash), ownerStopped: pin.ownerStopped, ...bindingEvidence(pin) }
  })
  return { connectionId: identity(data.connectionId), processBootId: identity(data.processBootId),
    dataVolumeId: identity(data.dataVolumeId), taskPins: unique(taskPins, pin => pin.leaseId) }
}
export function parseDatasetReferenceSnapshot(value: unknown, now = Date.now()): JudgeDatasetReferenceSnapshot {
  const data = record(value)
  if (typeof data.complete !== 'boolean' || !Number.isSafeInteger(data.sequence) || Number(data.sequence) < 1
    || !Number.isSafeInteger(data.expiresAt) || Number(data.expiresAt) <= now || Number(data.expiresAt) > now + 60_000)
    throw new Error('DATA_GC_UNCERTAIN')
  const protectedManifestHashes = unique(array(data.protectedManifestHashes).map(digest), hash => hash)
  const unreferencedManifestHashes = unique(array(data.unreferencedManifestHashes).map(digest), hash => hash)
  if (unreferencedManifestHashes.some(hash => protectedManifestHashes.includes(hash))) throw new Error('DATA_GC_UNCERTAIN')
  const protectedObjects = unique(array(data.protectedObjects).map(value => {
    const item = record(value)
    return { problemId: problem(item.problemId), sha256: digest(item.sha256) }
  }), item => item.problemId + ':' + item.sha256)
  return { complete: data.complete, sessionId: identity(data.sessionId), processBootId: identity(data.processBootId),
    dataVolumeId: data.dataVolumeId === null ? null : identity(data.dataVolumeId), sequence: Number(data.sequence), expiresAt: Number(data.expiresAt),
    protectedManifestHashes, unreferencedManifestHashes, protectedObjects,
    releasedTaskLeaseIds: unique(array(data.releasedTaskLeaseIds).map(lease), id => id),
    ...(data.releasedTaskPins === undefined ? {} : { releasedTaskPins: unique(array(data.releasedTaskPins).map(value => {
      const pin = record(value)
      if (!['STABLE', 'EVOLVING'].includes(String(pin.slot))) throw new Error('DATA_GC_UNCERTAIN')
      const currentHome = home(pin.currentHome)
      if (currentHome.connectionId !== data.sessionId || currentHome.processBootId !== data.processBootId
        || currentHome.dataVolumeId !== data.dataVolumeId) throw new Error('DATA_GC_UNCERTAIN')
      const binding = parseDatasetTaskPinBinding(pin.binding)
      if (binding.home.homeJudgeId !== currentHome.homeJudgeId || binding.home.homeEpoch !== currentHome.homeEpoch
        || binding.home.dataVolumeId !== currentHome.dataVolumeId) throw new Error('DATA_GC_UNCERTAIN')
      return { leaseId: lease(pin.leaseId), problemId: problem(pin.problemId), slot: pin.slot as 'STABLE' | 'EVOLVING',
        manifestHash: digest(pin.manifestHash), binding,
        sandboxGenerationId: digest(pin.sandboxGenerationId), pinDigest: digest(pin.pinDigest), currentHome }
    }), pin => pin.leaseId) }) }
}
