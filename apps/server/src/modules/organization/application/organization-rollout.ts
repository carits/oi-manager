export type OrganizationRolloutType = 'school' | 'training_institution' | 'coach_studio'

const GENERIC_TYPES = new Set<OrganizationRolloutType>(['training_institution', 'coach_studio'])

/**
 * 通用组织灰度开关。
 *
 * 生产环境默认关闭非学校组织；开发和测试默认全开，便于隔离回归。
 * 显式配置 ORGANIZATION_V3_ROLLOUT 时只接受 all、off、type:<类型>、organization:<数字 ID>。
 * 无法识别的类型或配置项一律按关闭处理。
 */
export function isOrganizationV3Enabled(type: string, organizationId?: number | null): boolean {
  if (type === 'school') return true
  if (!GENERIC_TYPES.has(type as OrganizationRolloutType)) return false
  const configured = process.env.ORGANIZATION_V3_ROLLOUT
  const raw = configured === undefined
    ? (process.env.NODE_ENV === 'production' ? 'off' : 'all')
    : configured
  const tokens = raw.split(',').map(value => value.trim().toLowerCase()).filter(Boolean)
  if (!tokens.length) return false
  if (tokens.includes('all') || tokens.includes('off')) return tokens.length === 1 && tokens[0] === 'all'
  const valid = tokens.every(token => {
    if (token === 'type:training_institution' || token === 'type:coach_studio') return true
    const match = /^organization:(\d+)$/.exec(token)
    return Boolean(match && Number(match[1]) > 0 && Number.isSafeInteger(Number(match[1])))
  })
  if (!valid) return false
  if (tokens.includes(`type:${type}`)) return true
  if (organizationId && Number.isSafeInteger(organizationId) && tokens.includes(`organization:${organizationId}`)) return true
  return false
}

export function isKnownOrganizationType(type: string): type is OrganizationRolloutType {
  return type === 'school' || GENERIC_TYPES.has(type as OrganizationRolloutType)
}
