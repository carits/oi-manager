import type { JwtPayload } from '@oi-manager/shared'

export class ProblemTagAdminError extends Error {
  constructor(public statusCode: number, public code: string, message: string) { super(message) }
}
export function adminFail(status: number, code: string, message: string): never {
  throw new ProblemTagAdminError(status, code, message)
}
export function requireTagAdministrator(user: JwtPayload) {
  if (user.accountRole !== 'platform_admin' && user.accountRole !== 'super_admin') adminFail(403, 'TAG_ADMIN_REQUIRED', '仅平台管理者可以维护标签体系')
}
export function checkAdminVersion(actual: Date, expected: string) {
  if (actual.toISOString() !== expected) adminFail(409, 'TAG_ADMIN_STALE', '内容已发生变化，请重新打开后再修改')
}
export function assertAcyclic(edges: Array<{ from: number, to: number }>) {
  const adjacency = new Map<number, number[]>()
  for (const { from, to } of edges) adjacency.set(from, [...(adjacency.get(from) || []), to])
  const state = new Map<number, number>()
  // 使用显式栈，避免较深字典递归耗尽调用栈。
  for (const start of adjacency.keys()) {
    if (state.get(start) === 2) continue
    const stack: Array<[number, boolean]> = [[start, false]]
    while (stack.length) {
      const [node, leaving] = stack.pop()!
      if (leaving) { state.set(node, 2); continue }
      if (state.get(node) === 1) adminFail(422, 'TAG_ADMIN_CYCLE', '关系不能形成循环')
      if (state.get(node) === 2) continue
      state.set(node, 1)
      stack.push([node, true])
      for (const next of adjacency.get(node) || []) stack.push([next, false])
    }
  }
}
export function assertRelationScope(source: { taxonomyId: number, dimension: string }, target: { taxonomyId: number, dimension: string, status: string } | undefined) {
  if (!target || source.taxonomyId !== target.taxonomyId || source.dimension !== target.dimension || !['DRAFT', 'ACTIVE'].includes(target.status)) {
    adminFail(422, 'TAG_ADMIN_RELATION_INVALID', '关联标签必须属于同一体系和维度，且未废弃或合并')
  }
}
