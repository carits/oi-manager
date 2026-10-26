import { isGlobalAdministrator } from '@/lib/capabilities'

export type DataLicense = 'PERSONAL' | 'ORGANIZATION' | 'CONTEST'

export function canManageDataMarketplace(role?: string, organizationRole?: string | null) {
  return isGlobalAdministrator(role) || organizationRole === 'teacher' || organizationRole === 'school_principal' || organizationRole === 'organization_admin'
}

export function buildDataPurchasePayload(license: DataLicense, organizationId: string, contestId: string) {
  if (license === 'ORGANIZATION') return { license, organizationId }
  if (license === 'CONTEST') return { license, contestId: Number(contestId) }
  return { license }
}

export function dataAccessPolicyDescription(updatePolicy: string) {
  if (updatePolicy === 'CURRENT_SLOT') return '当前数据访问权：可访问该授权范围内当前可用的数据，内容随维护更新；不包含固定副本、限期更新或终身更新承诺。'
  const historical: Record<string, string> = { SNAPSHOT: '固定快照', UPDATE_90D: '90 天更新', LIFETIME_UPDATES: '终身更新' }
  const label = historical[updatePolicy]
  return label ? `旧版购买承诺：${label}。原购买记录与权益保留，交付方式待核对；不自动改为当前数据访问权。` : '访问方式待确认，请联系平台核对。'
}

/** 结果未知时同账号、商品、范围复用原键；切换再返回也不能丢失原请求。 */
export function dataPurchaseAttempt(
  pending: Map<string, string>, actorId: number, productId: string,
  payload: ReturnType<typeof buildDataPurchasePayload>, createId: () => string,
) {
  const fingerprint = JSON.stringify([actorId, productId, payload])
  let idempotencyKey = pending.get(fingerprint)
  if (!idempotencyKey) {
    idempotencyKey = createId()
    pending.set(fingerprint, idempotencyKey)
  }
  return { fingerprint, idempotencyKey }
}
