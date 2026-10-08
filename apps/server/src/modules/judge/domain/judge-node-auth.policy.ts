import crypto from 'node:crypto'

export function parseJudgeNodeCredentials(input: string | undefined): ReadonlyMap<string, Buffer> {
  if (!input) throw new Error('JUDGE_NODE_CREDENTIALS_REQUIRED')
  let value: unknown
  try { value = JSON.parse(input) } catch { throw new Error('JUDGE_NODE_CREDENTIALS_INVALID') }
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('JUDGE_NODE_CREDENTIALS_INVALID')
  const entries = Object.entries(value)
  if (!entries.length || entries.length > 1000) throw new Error('JUDGE_NODE_CREDENTIALS_INVALID')
  const credentials = new Map<string, Buffer>(), unique = new Set<string>()
  for (const [judgeId, token] of entries) {
    if (!/^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/.test(judgeId) || typeof token !== 'string'
      || token.length < 32 || token.length > 512 || token.trim() !== token) throw new Error('JUDGE_NODE_CREDENTIALS_INVALID')
    const digest = crypto.createHash('sha256').update(token).digest()
    if (unique.has(digest.toString('hex'))) throw new Error('JUDGE_NODE_CREDENTIALS_SHARED')
    unique.add(digest.toString('hex'))
    credentials.set(judgeId, digest)
  }
  return credentials
}
export function authenticateJudgeNode(credentials: ReadonlyMap<string, Buffer>, payload: unknown): string | null {
  if (!payload || typeof payload !== 'object') return null
  const item = payload as { judgeId?: unknown; token?: unknown }
  if (typeof item.judgeId !== 'string' || typeof item.token !== 'string' || item.token.length > 512) return null
  const expected = credentials.get(item.judgeId)
  const actual = crypto.createHash('sha256').update(item.token).digest()
  return expected && crypto.timingSafeEqual(expected, actual) ? item.judgeId : null
}
