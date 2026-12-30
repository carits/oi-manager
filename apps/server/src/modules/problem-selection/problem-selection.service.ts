import { normalizeOjPlatformKey } from '@oi-manager/shared'
import type { EndpointBody, ResolvedProblemSelection } from '@oi-manager/contracts'
import { ProblemSelectionContracts } from '@oi-manager/contracts'
import { findPrimaryProblemIdentities, primaryIdentityKey } from '../problem/problem.identity'
import { prisma } from '../../prisma'
import { publicDifficulty } from '../problem/problem-difficulty-policy'

type AuthUser = NonNullable<Express.Request['user']>
type Body = EndpointBody<typeof ProblemSelectionContracts.resolve>

/** Read-only primary-identity lookup. No bindings, UUID fallback or remote IO. */
export async function resolveProblemSelection(user: AuthUser, body: Body) {
  const inputs = body.items.map(input => ({
    canonicalProblemId: input.canonicalProblemId,
    clientKey: input.clientKey,
    platform: normalizeOjPlatformKey(input.platform),
    problemId: input.problemId.trim(),
  }))
  const identities = inputs.flatMap(input => input.platform
    ? [{ platform: input.platform, problemId: input.problemId, canonicalProblemId: input.canonicalProblemId }]
    : [])

  // Selection, legacy callers and ordinary submissions share the same authorization
  // and conflict rules. Stable readiness is enrichment, never identity resolution.
  const matches = await findPrimaryProblemIdentities(user, identities)
  const visibleIds = [...new Set([...matches.values()].flatMap(match =>
    match.kind === 'found' && match.usable ? [match.problem.id] : []))]
  const slots = visibleIds.length ? await prisma.problemTestSetSlot.findMany({
    where: { problemId: { in: visibleIds }, slot: { in: ['STABLE', 'EVOLVING'] } },
    select: { problemId: true, slot: true, graphHash: true, fencingToken: true, mode: true },
  }) : []
  const stableByProblem = new Map(slots.filter(slot => slot.slot === 'STABLE').map(slot => [slot.problemId, slot]))
  const evolvingByProblem = new Map(slots.filter(slot => slot.slot === 'EVOLVING').map(slot => [slot.problemId, slot]))

  const items: ResolvedProblemSelection[] = inputs.map(input => {
    const base = { clientKey: input.clientKey, platform: input.platform || '', problemId: input.problemId }
    if (!input.platform) return { ...base, status: 'invalid_input', message: '平台名称未注册，请选择有效的 OJ 平台' }
    const match = matches.get(primaryIdentityKey({ platform: input.platform, problemId: input.problemId, canonicalProblemId: input.canonicalProblemId }))
    if (match?.kind === 'identity_conflict') return {
      ...base, status: 'identity_conflict',
      message: '当前范围存在多个相同平台和题号的记录，请从题库选择具体题目',
    }
    if (!match || match.kind !== 'found') return {
      ...base, status: 'not_found', message: '当前可访问题库中未找到该题',
    }
    const selected = match.problem
    if (!match.usable) return {
      ...base, status: 'not_published',
      message: selected.status === 'archived' ? '该题已归档，暂不能添加' : '该题尚未发布，暂不能添加',
    }
    const stable = stableByProblem.get(selected.id)
    const evolving = evolvingByProblem.get(selected.id)
    const problem = {
      id: String(selected.id), platform: selected.platform, problemId: selected.problemId,
      title: selected.title, difficulty: publicDifficulty(selected),
      ...(stable ? { stableData: {
        slot: 'STABLE' as const, graphHash: stable.graphHash, fencingToken: stable.fencingToken,
        mode: stable.mode === 'oi' ? 'oi' as const : 'acm' as const,
      } } : {}),
      ...(evolving ? { evolvingData: {
        slot: 'EVOLVING' as const, graphHash: evolving.graphHash, fencingToken: evolving.fencingToken,
        mode: evolving.mode === 'oi' ? 'oi' as const : 'acm' as const,
      } } : {}),
    }
    // Business save commands remain responsible for their own assessment requirements.
    return { ...base, status: 'resolved', problem }
  })
  return { items }
}
