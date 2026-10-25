import { createHash } from 'node:crypto'
import { Prisma } from '@prisma/client'
import type { JwtPayload } from '@oi-manager/shared'
import { prisma } from '../../prisma'
import { canModifyProblem } from './problem.authorization'
import { ProblemTagError } from './problem-tags.service'

export const automaticTagRuleVersion = 'statement-v2'
const rules: ReadonlyArray<readonly [string, RegExp]> = [
  ['Q.COUNT', /(?:number of ways|how many|count the number|方案数|有多少|统计.{0,12}数量)/i],
  ['Q.OPTIMIZE', /(?:maximum|minimum|maximize|minimize|最大|最小)/i],
  ['Q.CONSTRUCT', /(?:construct (?:a|an|the)|构造|输出.{0,10}方案)/i],
  ['Q.DECIDE', /(?:determine whether|decide whether|是否存在|判断是否)/i],
  ['Q.COMPUTE', /(?:calculate|compute the (?:sum|value)|计算.{0,12}(?:和|值)|求.{0,6}之和)/i],
  ['S.STRING', /(?:\bstrings?\b|字符串)/i], ['S.TREE', /(?:rooted tree|undirected tree|无根树|有根树|一棵树)/i],
  ['S.SEQUENCE', /(?:sequence of|array of|permutation|序列|排列)/i], ['S.GRAPH', /(?:directed graph|undirected graph|有向图|无向图)/i],
]
export function generateStatementTags(description: string | null | undefined) {
  const statement = description || ''
  const inputHash = createHash('sha256').update(statement).digest('hex')
  return rules.flatMap(([code, pattern]) => {
    const match = pattern.exec(statement)
    if (!match) return []
    return [{ code, evidence: {
      statement: statement.slice(Math.max(0, match.index - 100), Math.min(statement.length, match.index + match[0].length + 160)),
      generation: { method: 'rule_based', ruleVersion: automaticTagRuleVersion, ruleId: code, inputHash },
    } }]
  }).slice(0, 2)
}
function snapshot(assignment: { id: number; status: string; evidence: Prisma.JsonValue; source: string; role: string }, tag: { code: string; name: string; dimension: string; definition: string; inclusionCriteria: string; exclusionCriteria: string; taxonomyId: number }) {
  return { id: assignment.id, status: assignment.status, evidence: assignment.evidence, source: assignment.source, role: assignment.role, tagDefinition: { code: tag.code, name: tag.name, dimension: tag.dimension, definition: tag.definition, inclusionCriteria: tag.inclusionCriteria, exclusionCriteria: tag.exclusionCriteria, taxonomyId: tag.taxonomyId } }
}
export async function autoGenerateProblemTags(user: JwtPayload, problemId: number) {
  if (!['platform_admin', 'super_admin'].includes(user.accountRole)) throw new ProblemTagError(403, 'TAG_AUTO_MANAGER_REQUIRED', '仅平台题库管理者可以自动生成正式标签')
  return prisma.$transaction(async tx => {
    // 同题生成串行化；人工修订仍由条件更新保护，不能被自动操作覆盖。
    await tx.$queryRaw`SELECT id FROM "Problem" WHERE id = ${problemId} FOR UPDATE`
    const problem = await tx.problem.findUnique({ where: { id: problemId } })
    if (!problem || !canModifyProblem(user, problem)) throw new ProblemTagError(404, 'PROBLEM_NOT_FOUND', '题目不存在')
    if (problem.status !== 'published' || problem.libraryScope !== 'platform') throw new ProblemTagError(409, 'TAG_AUTO_PUBLISHED_REQUIRED', '自动生成仅用于已发布的平台题目')
    const generated = generateStatementTags(problem.description)
    const result = { ruleVersion: automaticTagRuleVersion, generated: [] as string[], unchanged: [] as string[], skipped: [] as Array<{ code: string; reason: string }> }
    const taxonomy = await tx.problemTagTaxonomy.findFirst({ where: { status: 'ACTIVE' }, orderBy: { id: 'desc' } })
    if (!taxonomy) throw new ProblemTagError(409, 'TAG_TAXONOMY_NOT_READY', '当前没有可用的标签体系')
    for (const item of generated) {
      const tag = await tx.problemTag.findFirst({ where: { code: item.code, taxonomyId: taxonomy.id, status: 'ACTIVE' } })
      if (!tag) { result.skipped.push({ code: item.code, reason: '对应标签未启用' }); continue }
      if (!['Q', 'S'].includes(tag.dimension) || tag.dimension !== item.code[0]) { result.skipped.push({ code: item.code, reason: '标签维度与生成规则不一致' }); continue }
      const existing = await tx.problemTagAssignment.findUnique({ where: { problemId_tagId_scopeKey: { problemId, tagId: tag.id, scopeKey: 'problem' } } })
      const evidence = existing?.evidence as Record<string, unknown> | undefined
      const previousGeneration = evidence?.generation as Record<string, unknown> | undefined
      if (existing?.status === 'APPROVED') { result.unchanged.push(item.code); continue }
      const untouchedPilot = existing?.status === 'PROPOSED' && existing.reviewedAt === null && existing.source === 'IMPORTED' && existing.role === 'SECONDARY' && evidence?.importRuleVersion === 'pilot-text-v1'
      if (existing && !untouchedPilot) { result.skipped.push({ code: item.code, reason: '保留已有人工候选、修订或审核结论' }); continue }
      if (previousGeneration) { result.skipped.push({ code: item.code, reason: '保留已有生成记录' }); continue }
      const data = { role: 'SECONDARY' as const, source: 'IMPORTED' as const, status: 'APPROVED' as const, evidence: item.evidence, reviewedBy: null, reviewedAt: null }
      const next = existing
        ? await tx.problemTagAssignment.update({ where: { id: existing.id, updatedAt: existing.updatedAt, status: 'PROPOSED', reviewedAt: null }, data: { ...data, updatedAt: new Date(Math.max(Date.now(), existing.updatedAt.getTime() + 1)) } })
        : await tx.problemTagAssignment.create({ data: { ...data, problemId, tagId: tag.id, taxonomyId: taxonomy.id, scopeKey: 'problem', proposedBy: user.userId } })
      await tx.problemTagEvaluationRecord.create({ data: {
        assignmentId: next.id, problemId, tagId: tag.id, taxonomyId: taxonomy.id,
        evaluatorUserId: user.userId, evaluatorRole: 'automatic', decision: 'APPROVED',
        checklist: { evaluationMode: 'automatic', ruleMatched: true, statementEvidencePresent: true, dimension: tag.dimension, ruleVersion: automaticTagRuleVersion },
        evidenceSnapshot: item.evidence, beforeSnapshot: existing ? snapshot(existing, tag) : Prisma.JsonNull,
        afterSnapshot: snapshot(next, tag), reason: '按题面规则自动生成并生效，非人工审核',
        idempotencyKey: `auto-tag:${automaticTagRuleVersion}:${problemId}:${tag.id}:${item.evidence.generation.inputHash}`,
      } })
      result.generated.push(item.code)
    }
    return result
  })
}
