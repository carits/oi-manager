import { buildDataPurchasePayload, dataPurchaseAttempt } from './data-market'

type PurchasePayload = ReturnType<typeof buildDataPurchasePayload>
type RecoveryStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>
const MAX_PENDING = 100
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const ID = /^[1-9]\d*$/
const recoveryError = () => new Error('无法安全保存购买进度，请允许当前页面使用浏览器存储后重试。')
const storageKey = (actorId: number) => `oi:data-purchases:v1:${actorId}`

/** 未知结果不按时间淘汰；账号隔离，不保存会话、价格或认证信息。 */
export function readDataPurchaseAttempts(storage: RecoveryStorage, actorId: number): Map<string, string> {
  if (!Number.isSafeInteger(actorId) || actorId <= 0) throw recoveryError()
  const raw = storage.getItem(storageKey(actorId))
  if (raw === null) return new Map()
  try {
    if (raw.length > 100_000) throw recoveryError()
    const rows: unknown = JSON.parse(raw)
    if (!Array.isArray(rows) || rows.length > MAX_PENDING) throw recoveryError()
    const pending = new Map<string, string>()
    for (const row of rows) {
      if (!Array.isArray(row) || row.length !== 2 || typeof row[0] !== 'string' || typeof row[1] !== 'string' || !UUID.test(row[1])) throw recoveryError()
      const tuple = JSON.parse(row[0])
      if (!Array.isArray(tuple) || tuple.length !== 3 || tuple[0] !== actorId || typeof tuple[1] !== 'string' || !ID.test(tuple[1])) throw recoveryError()
      const payload = tuple[2]
      if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw recoveryError()
      let normalized: PurchasePayload
      if (payload.license === 'PERSONAL') normalized = buildDataPurchasePayload('PERSONAL', '', '')
      else if (payload.license === 'ORGANIZATION' && typeof payload.organizationId === 'string' && ID.test(payload.organizationId)) normalized = buildDataPurchasePayload('ORGANIZATION', payload.organizationId, '')
      else if (payload.license === 'CONTEST' && Number.isSafeInteger(payload.contestId) && payload.contestId > 0) normalized = buildDataPurchasePayload('CONTEST', '', String(payload.contestId))
      else throw recoveryError()
      if (JSON.stringify([actorId, tuple[1], normalized]) !== row[0] || pending.has(row[0])) throw recoveryError()
      pending.set(row[0], row[1])
    }
    return pending
  } catch { throw recoveryError() }
}

function persist(storage: RecoveryStorage, actorId: number, pending: Map<string, string>) {
  const serialized = JSON.stringify([...pending])
  storage.setItem(storageKey(actorId), serialized)
  if (storage.getItem(storageKey(actorId)) !== serialized) throw recoveryError()
}

/** 必须先持久保存并回读成功，再发送财务写请求。 */
export function prepareDataPurchaseAttempt(storage: RecoveryStorage, actorId: number, productId: string, payload: PurchasePayload, createId: () => string) {
  const pending = readDataPurchaseAttempts(storage, actorId)
  const fingerprint = JSON.stringify([actorId, productId, payload])
  if (!pending.has(fingerprint) && pending.size >= MAX_PENDING) throw recoveryError()
  const attempt = dataPurchaseAttempt(pending, actorId, productId, payload, createId)
  if (!UUID.test(attempt.idempotencyKey)) throw recoveryError()
  // 保存前核对全部记录，非法输入不能破坏已有恢复进度。
  readDataPurchaseAttempts({ getItem: () => JSON.stringify([...pending]), setItem: () => {}, removeItem: () => {} }, actorId)
  persist(storage, actorId, pending)
  return attempt
}

export function completeDataPurchaseAttempt(storage: RecoveryStorage, actorId: number, attempt: { fingerprint: string; idempotencyKey: string }) {
  const pending = readDataPurchaseAttempts(storage, actorId)
  if (pending.get(attempt.fingerprint) !== attempt.idempotencyKey) throw recoveryError()
  pending.delete(attempt.fingerprint)
  persist(storage, actorId, pending)
}
