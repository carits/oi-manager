import crypto from 'crypto'
import yaml from 'js-yaml'
import { inspectTestdataPairs, testdataFileRole } from '@oi-manager/contracts'
import { prisma } from '../../prisma'
import {
  TestSetSlotFenceConflict,
  ensureInitialTestSetSlots,
  loadTestSetGraph as loadSlotGraph,
  loadTestSetSlotSpec,
  replaceTestSetSlot,
  resolveGraphDraft,
} from './problem.testset-slot.service'
import { OI_CANDIDATE_LIMITS, uniqueSubtaskCases } from './problem.oi-candidate-policy'
import { resolveSubtaskReadiness } from './problem.subtask-readiness.service'
import { invalidateProblemDataStatusProjection } from './problem-data-status-projection.service'
import { parseContributorUserId, resolveProblemTestdataContributors } from '../testdata/application/testdata-contributor.service'

export type TestGraphIssue = { problemId: number; problemNumber: string; title: string; issues: string[] }
export type TestGraphValidationError = { path: string; message: string }

function parseConfig(text: string | null): Record<string, any> {
  if (!text?.trim()) return {}
  const value = yaml.load(text)
  return value && typeof value === 'object' ? value as Record<string, any> : {}
}

export function isOiConfig(config: Record<string, any>): boolean {
  return config.mode === 'oi' || (config.mode !== 'acm' && Array.isArray(config.subtasks) && config.subtasks.length > 0)
}

function legacySubtaskId(raw: any, index: number, count: number): number {
  if (Number.isInteger(Number(raw?.id)) && Number(raw.id) > 0) return Number(raw.id)
  // Historical single-subtask imports used the symbolic id `all`. Its meaning is
  // unambiguous, so normalize it deterministically instead of blocking migration.
  if (count === 1 && String(raw?.id || '').toLowerCase() === 'all') return 1
  return Number.NaN
}

function normalizeCase(item: any) {
  if (typeof item === 'number') return { input: `${item}.in`, output: `${item}.ans` }
  return {
    input: String(item?.input || ''),
    output: String(item?.output || ''),
    score: item?.score === undefined ? null : Number(item.score),
    time: item?.time ? String(item.time) : null,
    memory: item?.memory ? String(item.memory) : null,
  }
}

export async function inspectLegacyTestGraph(problemId: number) {
  const problem = await prisma.problem.findUnique({
    where: { id: problemId },
    include: { TestdataFile: true, ProblemSubtask: { select: { id: true } } },
  })
  if (!problem) return { ok: false, issues: ['题目不存在'], problem: null, config: null }
  const config = parseConfig(problem.judgeConfig)
  const issues: string[] = []
  if (!isOiConfig(config)) issues.push('不是 OI 评测配置')
  if (!Array.isArray(config.subtasks) || config.subtasks.length === 0) issues.push('缺少 subtasks')
  if (Array.isArray(config.subtasks) && config.subtasks.length > OI_CANDIDATE_LIMITS.MAX_SUBTASKS) issues.push(`每道 OI 题最多允许 ${OI_CANDIDATE_LIMITS.MAX_SUBTASKS} 个 Subtask`)
  if (problem.ProblemSubtask.length > 0) return { ok: true, issues: [], problem, config, alreadyMigrated: true }

  const files = new Set(problem.TestdataFile.map(file => file.filename))
  const ids = new Set<number>()
  let totalScore = 0
  for (const [index, raw] of (config.subtasks || []).entries()) {
    const id = legacySubtaskId(raw, index, config.subtasks.length)
    if (!Number.isInteger(id) || id <= 0) issues.push(`Subtask #${index + 1} ID 无效`)
    if (ids.has(id)) issues.push(`Subtask ID ${id} 重复`)
    ids.add(id)
    const score = Number(raw.score || 0)
    if (!Number.isInteger(score) || score < 0) issues.push(`Subtask ${id} 分值无效`)
    totalScore += score
    if (!Array.isArray(raw.cases) || raw.cases.length === 0) issues.push(`Subtask ${id} 没有测试点`)
    const uniqueCaseKeys = new Set<string>()
    for (const item of raw.cases || []) {
      const testCase = normalizeCase(item)
      if (testCase.input && testCase.output) uniqueCaseKeys.add(`${testCase.input}\0${testCase.output}`)
      if (!testCase.input || !testCase.output) issues.push(`Subtask ${id} 存在无效测试点`)
      if (testCase.input && !files.has(testCase.input)) issues.push(`缺少输入文件 ${testCase.input}`)
      if (testCase.output && !files.has(testCase.output)) issues.push(`缺少答案文件 ${testCase.output}`)
    }
    if (uniqueCaseKeys.size > OI_CANDIDATE_LIMITS.MAX_CASES_PER_SUBTASK) issues.push(`Subtask ${id} 包含 ${uniqueCaseKeys.size} 个唯一正式测试点，最多允许 ${OI_CANDIDATE_LIMITS.MAX_CASES_PER_SUBTASK} 个`)
  }
  if (totalScore !== 100) issues.push(`Subtask 总分为 ${totalScore}，必须为 100`)
  for (const [index, raw] of (config.subtasks || []).entries()) {
    const id = legacySubtaskId(raw, index, config.subtasks.length)
    for (const dep of raw.if || []) if (!ids.has(Number(dep))) issues.push(`Subtask ${id} 依赖不存在的 Subtask ${dep}`)
  }
  return { ok: issues.length === 0, issues: [...new Set(issues)], problem, config, alreadyMigrated: false }
}

export async function migrateLegacyTestGraph(problemId: number) {
  const inspected = await inspectLegacyTestGraph(problemId)
  if (!inspected.ok || !inspected.problem || !inspected.config) return inspected
  if (inspected.alreadyMigrated) return inspected
  const problem = inspected.problem
  const config = inspected.config
  const files = new Map(problem.TestdataFile.map(file => [file.filename, file]))

  await prisma.$transaction(async tx => {
    const subtaskDbIds = new Map<number, number>()
    const testcaseIds = new Map<string, number>()
    for (const [subtaskIndex, raw] of config.subtasks.entries()) {
      const subtaskId = legacySubtaskId(raw, subtaskIndex, config.subtasks.length)
      const subtaskData = await tx.problemSubtask.create({
        data: { problemId, subtaskId, score: Number(raw.score || 0), orderIndex: subtaskIndex },
      })
      const dbId = subtaskData.id
      subtaskDbIds.set(subtaskId, dbId)
      const officialGroup = await tx.problemTestGroup.create({
        data: {
          problemId,
          subtaskId: dbId,
          key: 'official-legacy',
          name: '官方测试组',
          kind: 'official',
          score: Number(raw.score || 0),
          aggregation: String(raw.type || raw.scoring || 'min'),
          orderIndex: 0,
        },
      })
      const officialGroupId = officialGroup.id
      await tx.problemTestGroup.create({
        data: {
          problemId,
          subtaskId: dbId,
          key: 'hack-gate',
          name: 'Hack 得分门槛',
          kind: 'hack_gate',
          score: 0,
          aggregation: 'min',
          orderIndex: 1,
        },
      })
      for (const [caseIndex, rawCase] of (raw.cases || []).entries()) {
        const testCase = normalizeCase(rawCase)
        const inputFile = files.get(testCase.input)!
        const outputFile = files.get(testCase.output)!
        const key = String(inputFile.id) + "\\0" + String(outputFile.id)
        let testcaseId = testcaseIds.get(key)
        if (!testcaseId) {
          const testcase = await tx.problemTestcase.create({
            data: {
              problemId,
              inputFileId: inputFile.id,
              outputFileId: outputFile.id,
              source: /^hack_[0-9a-f-]+\\.in$/i.test(testCase.input) ? 'hack' : 'official',
              inputSha256: inputFile.sha256,
              outputSha256: outputFile.sha256,
              orderIndex: testcaseIds.size,
            },
          })
          testcaseId = testcase.id
          testcaseIds.set(key, testcaseId)
        }
        await tx.problemTestcaseGroup.create({
          data: {
            id: crypto.randomUUID(),
            testcaseId,
            groupId: officialGroupId,
            orderIndex: caseIndex,
            score: testCase.score,
            time: testCase.time,
            memory: testCase.memory,
          },
        })
      }
    }
    for (const [subtaskIndex, raw] of config.subtasks.entries()) {
      const sourceId = subtaskDbIds.get(legacySubtaskId(raw, subtaskIndex, config.subtasks.length))!
      for (const dep of raw.if || []) {
        await tx.problemSubtaskDependency.create({
          data: { id: crypto.randomUUID(), subtaskId: sourceId, dependsOnId: subtaskDbIds.get(Number(dep))! },
        })
      }
    }
    await tx.problem.update({ where: { id: problemId }, data: { testGraphRevision: 1 } })
  })
  return { ...inspected, alreadyMigrated: false, migrated: true }
}

export async function loadTestGraph(problemId: number, slot?: 'STABLE' | 'EVOLVING') {
  await ensureInitialTestSetSlots(problemId)
  const slotGraph = slot ? await loadSlotGraph(problemId, slot) : await loadSlotGraph(problemId, 'EVOLVING') || await loadSlotGraph(problemId, 'STABLE')
  return slotGraph ? { ...slotGraph, migrated: true } : null
}

function naturalCompare(left: string, right: string) {
  return left.localeCompare(right, undefined, { numeric: true, sensitivity: 'base' })
}

function detectTestdataPairs(files: Array<{ id: number; filename: string }>) {
  const byName = new Map(files.map(file => [file.filename, file]))
  const result = inspectTestdataPairs(files.map(file => file.filename))
  const pairs = result.pairs.map(pair => ({ ...pair, inputFileId: byName.get(pair.input)!.id, outputFileId: byName.get(pair.output)!.id }))
  return { pairs, issues: result.issues, used: new Set(pairs.flatMap(pair => [pair.inputFileId, pair.outputFileId])) }
}

export async function loadTestGraphWorkspace(problemId: number, slot?: 'STABLE' | 'EVOLVING') {
  const [graph, files, testcases] = await Promise.all([
    loadTestGraph(problemId, slot),
    prisma.testdataFile.findMany({ where: { problemId }, orderBy: { filename: 'asc' } }),
    prisma.problemTestcase.findMany({
      where: { problemId },
      orderBy: [{ orderIndex: 'asc' }, { createdAt: 'asc' }],
      include: {
        InputFile: true,
        OutputFile: true,
        GroupLinks: { include: { Group: { include: { Subtask: true } } } },
      },
    }),
  ])
  const initialProblem = !graph ? await prisma.problem.findUnique({ where: { id: problemId }, select: { judgeConfig: true } }) : null
  if (!graph && !initialProblem) return null
  const contributors = await resolveProblemTestdataContributors(problemId, files, testcases)
  const rawGraphState = graph || { slot: slot || 'STABLE', graphHash: '', fencingToken: 0, migrated: false, initialSetup: !initialProblem?.judgeConfig, subtasks: [] }
  const graphState = {
    ...rawGraphState,
    subtasks: rawGraphState.subtasks.map(subtask => ({
      ...subtask,
      groups: subtask.groups.map(group => ({
        ...group,
        cases: group.cases.map(item => ({
          ...item,
          contributor: contributors.forTestcase(Number(item.testcaseId)),
        })),
      })),
    })),
  }
  const registeredByPair = new Map(testcases.map(item => [`${item.inputFileId}\0${item.outputFileId}`, item.id]))
  const detected = detectTestdataPairs(files)
  return {
    ...graphState,
    files: files.map(file => ({
      id: file.id,
      filename: file.filename,
      size: file.size,
      sha256: file.sha256,
      contributor: contributors.forFile(file.id),
      uploadedAt: file.uploadedAt,
    })),
    pairIssues: detected.issues,
    pairs: detected.pairs.map(pair => {
      const testcaseId = registeredByPair.get(`${pair.inputFileId}\0${pair.outputFileId}`) || null
      return {
        ...pair,
        testcaseId,
        contributor: contributors.forPair(pair.inputFileId, pair.outputFileId, testcaseId),
      }
    }),
    unmatchedFiles: files.filter(file => !detected.used.has(file.id)).map(file => ({ id: file.id, filename: file.filename, size: file.size })),
    testcases: testcases.map(item => ({
      id: item.id,
      inputFileId: item.inputFileId,
      outputFileId: item.outputFileId,
      input: item.InputFile.filename,
      output: item.OutputFile.filename,
      source: item.source,
      contributor: contributors.forTestcase(item.id),
      enabled: item.enabled,
      isProtected: item.isProtected,
      protectionReason: item.protectionReason,
      protectedUntil: item.protectedUntil,
      assignments: item.GroupLinks.map(link => ({
        subtaskId: link.Group.Subtask.subtaskId,
        groupId: link.Group.id,
        groupKey: link.Group.key,
        groupName: link.Group.name,
        groupKind: link.Group.kind,
      })),
    })),
  }
}

export async function setProblemTestcaseProtection(input: { problemId: number; testcaseId: number; isProtected: boolean; reason?: string; userId: number }) {
  const testcase = await prisma.problemTestcase.findFirst({ where: { id: input.testcaseId, problemId: input.problemId } })
  if (!testcase) return { ok: false as const, code: 'TESTCASE_NOT_FOUND', issues: ['测试点不存在'] }
  const reason = String(input.reason || '').trim()
  if (input.isProtected && reason.length < 5) return { ok: false as const, code: 'PROTECTION_REASON_REQUIRED', issues: ['永久保护测试点需要填写至少 5 字原因'] }
  const updated = await prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`testcase-protection:${input.problemId}`}, 0)) IS NULL AS locked`
    const item = await tx.problemTestcase.update({ where: { id: testcase.id }, data: { isProtected: input.isProtected, protectionReason: input.isProtected ? `manual:${reason.slice(0, 500)}` : null, protectedUntil: input.isProtected ? null : testcase.protectedUntil } })
    await tx.platformAuditLog.create({ data: { actorUserId: input.userId, action: input.isProtected ? 'testcase_protected' : 'testcase_unprotected', targetType: 'problem_testcase', targetId: String(testcase.id), metadata: { problemId: input.problemId, reason: reason.slice(0, 500) || null } } })
    return item
  })
  return { ok: true as const, testcase: updated }
}

function testGraphResourceId(value: unknown): number | null {
  if (typeof value !== 'number' && (typeof value !== 'string' || !/^[1-9]\d*$/.test(value))) return null
  const id = Number(value)
  return Number.isInteger(id) && id > 0 && id <= 2147483647 ? id : null
}

export async function registerOfficialTestcases(problemId: number, pairs: Array<{ inputFileId: number; outputFileId: number }>, source: 'official' | 'sample' = 'official', actorUserId?: number | string | null) {
  const normalized: Array<{ inputFileId: number; outputFileId: number }> = []
  for (const pair of pairs) {
    const inputFileId = testGraphResourceId(pair?.inputFileId)
    const outputFileId = testGraphResourceId(pair?.outputFileId)
    if (inputFileId === null || outputFileId === null) {
      return { ok: false as const, code: 'INVALID_TESTCASE_PAIR', issues: ['测试数据文件编号无效，请重新选择输入与答案文件'] }
    }
    normalized.push({ inputFileId, outputFileId })
  }
  if (normalized.length === 0) return { ok: false as const, code: 'INVALID_TESTCASE_PAIR', issues: ['请选择至少一组输入与答案文件'] }
  const fileIds = [...new Set(normalized.flatMap(pair => [pair.inputFileId, pair.outputFileId]))]
  const files = await prisma.testdataFile.findMany({ where: { problemId, id: { in: fileIds } } })
  if (files.length !== fileIds.length) return { ok: false as const, code: 'INVALID_TESTCASE_PAIR', issues: ['存在不属于当前题目的测试数据文件'] }
  if (files.some(file => file.pendingDeleteAt)) return { ok: false as const, code: 'TESTDATA_DELETE_PENDING', issues: ['存在正在删除的测试数据文件，请等待删除完成后再选择'] }
  const byId = new Map(files.map(file => [file.id, file]))
  for (const pair of normalized) {
    const input = byId.get(pair.inputFileId)!
    const output = byId.get(pair.outputFileId)!
    if (input.id === output.id || testdataFileRole(input.filename) !== 'input' || testdataFileRole(output.filename) !== 'output') {
      return { ok: false as const, code: 'INVALID_TESTCASE_PAIR', issues: [`${input.filename} / ${output.filename} 不是有效的输入与答案配对`] }
    }
  }
  const registered = await prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(CAST(${problemId} AS text), 0)) IS NULL AS locked`
    // Re-read the rows after acquiring the same problem mutation lock used by
    // fixed-Judge deletion. The first validation above is only a fast path;
    // without this check a delete could mark a file pending between the read
    // and this transaction, and the registration would recreate a reference
    // that the delete finalizer is about to remove.
    const liveFiles = await tx.testdataFile.findMany({ where: { problemId, id: { in: fileIds } } })
    if (liveFiles.length !== fileIds.length) return { conflict: 'INVALID_TESTCASE_PAIR' as const }
    if (liveFiles.some(file => file.pendingDeleteAt)) return { conflict: 'TESTDATA_DELETE_PENDING' as const }
    const liveById = new Map(liveFiles.map(file => [file.id, file]))
    const currentMax = await tx.problemTestcase.aggregate({ where: { problemId }, _max: { orderIndex: true } })
    let nextOrder = (currentMax._max.orderIndex ?? -1) + 1
    const result = []
    const fallbackContributorId = parseContributorUserId(actorUserId)
    for (const pair of normalized) {
      const input = liveById.get(pair.inputFileId)!
      const output = liveById.get(pair.outputFileId)!
      const contributorUserId = input.contributorUserId ?? output.contributorUserId ?? fallbackContributorId
      const item = await tx.problemTestcase.upsert({
        where: { problemId_inputFileId_outputFileId: { problemId, inputFileId: input.id, outputFileId: output.id } },
        update: { enabled: true, source, ...(contributorUserId ? { contributorUserId } : {}) },
        create: {
          problemId, inputFileId: input.id, outputFileId: output.id,
          source, ...(contributorUserId ? { contributorUserId } : {}), inputSha256: input.sha256, outputSha256: output.sha256, orderIndex: nextOrder++,
        },
      })
      result.push(item)
    }
    return { items: result }
  })
  if ('conflict' in registered) {
    return registered.conflict === 'TESTDATA_DELETE_PENDING'
      ? { ok: false as const, code: registered.conflict, issues: ['存在正在删除的测试数据文件，请等待删除完成后再选择'] }
      : { ok: false as const, code: registered.conflict, issues: ['存在不属于当前题目的测试数据文件'] }
  }
  await invalidateProblemDataStatusProjection(problemId, undefined, 'TESTCASE_REGISTRATION_CHANGED').catch(() => undefined)
  return { ok: true as const, registeredCount: registered.items.length, testcases: registered.items }
}

export async function projectTestGraph(problemId: number, baseConfigText?: string | null): Promise<string | null> {
  const graph = await loadTestGraph(problemId)
  if (!graph?.migrated) return baseConfigText ?? null
  const problem = baseConfigText === undefined
    ? await prisma.problem.findUnique({ where: { id: problemId }, select: { judgeConfig: true } })
    : null
  const base = parseConfig(baseConfigText === undefined ? problem?.judgeConfig || null : baseConfigText)
  const subtasks = graph.subtasks.map(subtask => ({
    id: subtask.id,
    score: subtask.score,
    if: subtask.if,
    groups: subtask.groups.map(group => ({
      id: group.key,
      name: group.name,
      kind: group.kind,
      score: group.score,
      type: group.type,
      cases: group.cases.map(testCase => ({
        input: testCase.input,
        output: testCase.output,
        source: testCase.source,
        ...(testCase.score === null ? {} : { score: testCase.score }),
        ...(testCase.time ? { time: testCase.time } : {}),
        ...(testCase.memory ? { memory: testCase.memory } : {}),
      })),
    })),
  }))
  return yaml.dump({ ...base, mode: 'oi', subtasks }, { lineWidth: -1 })
}

export async function refreshProblemJudgeProjection(problemId: number) {
  const slots = await prisma.problemTestSetSlot.findMany({ where: { problemId }, orderBy: { slot: 'asc' } })
  const current = slots.find(item => item.slot === 'EVOLVING') || slots.find(item => item.slot === 'STABLE')
  if (current) return prisma.problem.update({ where: { id: problemId }, data: { judgeConfig: current.judgeConfig } })
  const projected = await projectTestGraph(problemId)
  if (projected === null) return null
  return prisma.problem.update({ where: { id: problemId }, data: { judgeConfig: projected } })
}

export async function inspectAllOiGraphs() {
  const problems = await prisma.problem.findMany({
    where: { judgeConfig: { not: null } },
    select: { id: true, problemId: true, title: true },
    orderBy: { createdAt: 'asc' },
  })
  const valid: Array<{ problemId: number; problemNumber: string; title: string; alreadyMigrated: boolean }> = []
  const invalid: TestGraphIssue[] = []
  for (const item of problems) {
    const result = await inspectLegacyTestGraph(item.id)
    if (result.ok) valid.push({ problemId: item.id, problemNumber: item.problemId, title: item.title, alreadyMigrated: Boolean(result.alreadyMigrated) })
    else if (!result.issues.includes('不是 OI 评测配置')) invalid.push({ problemId: item.id, problemNumber: item.problemId, title: item.title, issues: result.issues })
  }
  return { valid, invalid, validCount: valid.length, invalidCount: invalid.length }
}


export function validateTestGraphInput(input: any): TestGraphValidationError[] {
  const subtasks = Array.isArray(input?.subtasks) ? input.subtasks : []
  const errors: TestGraphValidationError[] = []
  const add = (path: string, message: string) => errors.push({ path, message })
  if (subtasks.length === 0) add('subtasks', '至少需要一个 Subtask')
  if (subtasks.length > OI_CANDIDATE_LIMITS.MAX_SUBTASKS) add('subtasks', `每道 OI 题最多允许 ${OI_CANDIDATE_LIMITS.MAX_SUBTASKS} 个 Subtask`)
  const ids = new Set<number>()
  let total = 0
  for (const [subtaskIndex, subtask] of subtasks.entries()) {
    const id = Number(subtask.id)
    const subtaskPath = `subtasks.${subtaskIndex}`
    if (!Number.isInteger(id) || id <= 0 || ids.has(id)) add(`${subtaskPath}.id`, `Subtask ID ${subtask.id} 无效或重复`)
    ids.add(id)
    const score = Number(subtask.score)
    if (!Number.isInteger(score) || score < 0) add(`${subtaskPath}.score`, `Subtask ${id} 分值无效`)
    total += score || 0
    const groups = Array.isArray(subtask.groups) ? subtask.groups : []
    const official = groups.filter((group: any) => group.kind === 'official')
    const gates = groups.filter((group: any) => group.kind === 'hack_gate')
    if (official.length === 0) add(`${subtaskPath}.groups`, `Subtask ${id} 至少需要一个 Official Group`)
    if (gates.length !== 1) add(`${subtaskPath}.groups`, `Subtask ${id} 必须恰好有一个 Hack Gate`)
    if (official.reduce((sum: number, group: any) => sum + Number(group.score || 0), 0) !== score) {
      add(`${subtaskPath}.groups`, `Subtask ${id} 的 Official Group 分值之和必须等于 Subtask 分值`)
    }
    const groupKeys = new Set<string>()
    const uniqueCases = new Set<number>()
    for (const [groupIndex, group] of groups.entries()) {
      const groupPath = `${subtaskPath}.groups.${groupIndex}`
      const key = String(group.key || '').trim()
      if (!key || groupKeys.has(key)) add(`${groupPath}.key`, `Subtask ${id} Group key 不能为空或重复`)
      groupKeys.add(key)
      if (!String(group.name || '').trim()) add(`${groupPath}.name`, `Subtask ${id} Group 名称不能为空`)
      if (!['official', 'hack_gate'].includes(group.kind)) add(`${groupPath}.kind`, `Subtask ${id} Group 类型无效`)
      if (!['min', 'max', 'sum'].includes(group.type)) add(`${groupPath}.type`, `Subtask ${id} Group 聚合方式无效`)
      if (group.kind === 'hack_gate' && Number(group.score || 0) !== 0) add(`${groupPath}.score`, `Subtask ${id} Hack Gate 分值必须为 0`)
      const cases = Array.isArray(group.cases) ? group.cases : []
      if (group.kind === 'official' && cases.length === 0) add(`${groupPath}.cases`, `Subtask ${id} 的 Official Group ${group.name || key} 至少需要一个 Testcase`)
      const testcaseIds = cases.map((item: any) => testGraphResourceId(item?.testcaseId))
      testcaseIds.forEach((testcaseId: number | null) => { if (testcaseId !== null) uniqueCases.add(testcaseId) })
      if (testcaseIds.some((testcaseId: number | null) => testcaseId === null) || new Set(testcaseIds).size !== testcaseIds.length) {
        add(`${groupPath}.cases`, `Subtask ${id} Group ${group.name || key} 存在空或重复 Testcase`)
      }
    }
    if (uniqueCases.size > OI_CANDIDATE_LIMITS.MAX_CASES_PER_SUBTASK) {
      add(`${subtaskPath}.groups`, `Subtask ${id} 包含 ${uniqueCases.size} 个唯一正式测试点，最多允许 ${OI_CANDIDATE_LIMITS.MAX_CASES_PER_SUBTASK} 个；满额后必须通过 Selector 替换`)
    }
  }
  if (total !== 100) add('subtasks', `Subtask 总分为 ${total}，必须为 100`)
  for (const [subtaskIndex, subtask] of subtasks.entries()) for (const dep of subtask.if || []) {
    if (Number(dep) === Number(subtask.id)) add(`subtasks.${subtaskIndex}.if`, `Subtask ${subtask.id} 不能依赖自身`)
    else if (!ids.has(Number(dep))) add(`subtasks.${subtaskIndex}.if`, `Subtask ${subtask.id} 依赖不存在的 Subtask ${dep}`)
  }
  const visiting = new Set<number>(), visited = new Set<number>()
  const byId = new Map<number, any>(subtasks.map((subtask: any) => [Number(subtask.id), subtask]))
  function visit(id: number): boolean {
    if (visiting.has(id)) return false
    if (visited.has(id)) return true
    visiting.add(id)
    for (const dep of byId.get(id)?.if || []) if (!visit(Number(dep))) return false
    visiting.delete(id); visited.add(id); return true
  }
  for (const id of ids) if (!visit(id)) { add('subtasks', 'Subtask 依赖不能形成环'); break }
  return errors.filter((item, index) => errors.findIndex(other => other.path === item.path && other.message === item.message) === index)
}

export async function replaceTestGraph(problemId: number, input: any) {
  const subtasks = Array.isArray(input?.subtasks) ? input.subtasks : []
  const errors = validateTestGraphInput(input)
  if (errors.length > 0) {
    const code = errors.some(item => item.message.includes(`最多允许 ${OI_CANDIDATE_LIMITS.MAX_SUBTASKS} 个 Subtask`))
      ? 'OI_SUBTASK_LIMIT_EXCEEDED'
      : errors.some(item => item.message.includes('唯一正式测试点'))
        ? 'OI_SUBTASK_CASE_LIMIT_REACHED'
        : 'INVALID_TEST_GRAPH'
    return { ok: false as const, code, issues: errors.map(item => item.message), errors }
  }

  const testcaseIds = [...new Set(subtasks.flatMap((subtask: any) => (subtask.groups || []).flatMap((group: any) => (group.cases || []).map((item: any) => Number(item.testcaseId)))))]
  const testcaseCount = await prisma.problemTestcase.count({ where: { problemId, id: { in: testcaseIds as number[] } } })
  if (testcaseCount !== testcaseIds.length) return { ok: false as const, code: 'INVALID_TEST_GRAPH', issues: ['存在不属于当前题目的 Testcase'], errors: [{ path: 'subtasks', message: '存在不属于当前题目的 Testcase' }] }

  const current = await loadTestGraph(problemId, input.slot)
  if (current?.migrated) {
    if (Number(input?.expectedFencingToken) !== current.fencingToken) {
      return { ok: false as const, code: 'TEST_GRAPH_STALE', issues: ['题目测试数据已变化，请刷新后重试'], errors: [{ path: 'expectedFencingToken', message: '题目测试数据已变化，请刷新后重试' }] }
    }
    const currentGates = new Map(current.subtasks.map(subtask => [subtask.id,
      subtask.groups.filter(group => group.kind === 'hack_gate').map(group => ({
        key: group.key,
        cases: group.cases.map(item => item.testcaseId),
      })),
    ]))
    for (const subtask of subtasks) {
      const submitted = (subtask.groups || []).filter((group: any) => group.kind === 'hack_gate').map((group: any) => ({
        key: String(group.key),
        cases: (group.cases || []).map((item: any) => Number(item.testcaseId)),
      }))
      const existingGate = currentGates.get(Number(subtask.id))
      const validNewGate = !existingGate && submitted.length === 1 && submitted[0].key === 'hack-gate' && submitted[0].cases.length === 0
      if (!validNewGate && JSON.stringify(submitted) !== JSON.stringify(existingGate || [])) {
        return { ok: false as const, code: 'HACK_GATE_READ_ONLY', issues: [`Subtask ${subtask.id} 的 Hack Gate 由系统维护，不能手动修改`], errors: [{ path: 'subtasks', message: `Subtask ${subtask.id} 的 Hack Gate 由系统维护，不能手动修改` }] }
      }
    }
  }

  const problem = await prisma.problem.findUnique({ where: { id: problemId }, select: { judgeConfig: true, dataContributionEnabled: true } })
  if (!problem) return { ok: false as const, code: 'INVALID_TEST_GRAPH', issues: ['题目不存在'], errors: [{ path: 'problemId', message: '题目不存在' }] }
  await ensureInitialTestSetSlots(problemId)
  const slot: 'STABLE' | 'EVOLVING' = input.slot || current?.slot || 'STABLE'
  const currentSlot = await prisma.problemTestSetSlot.findUnique({ where: { problemId_slot: { problemId, slot } } })
  let mutation: { status: 'applied' | 'queued' | 'rejected'; operationId: string; message: string } | undefined
  const expectedFencingToken = Number.isInteger(Number(input?.expectedFencingToken))
    ? Number(input.expectedFencingToken)
    : currentSlot?.fencingToken || null
  try {
    const spec = await resolveGraphDraft(problemId, input)
    const previousSpec = await loadTestSetSlotSpec(problemId, slot)
    const readiness = await resolveSubtaskReadiness(Number(problemId), slot)
    const bootstrapTestcaseIds = new Set<number>()
    const overrideReason = String(input?.overrideReason || '').trim()
    let usedOverride = false
    if (spec.mode === 'oi') for (const subtask of spec.subtasks || []) {
      const previousSubtask = previousSpec?.mode === 'oi' ? previousSpec.subtasks?.find(item => item.id === subtask.id) : null
      const previousIds = new Set(previousSubtask ? uniqueSubtaskCases(previousSubtask).map(item => Number(item.testcaseId)).filter((id): id is number => Number.isInteger(id)) : [])
      const nextCases = uniqueSubtaskCases(subtask)
      const additions = nextCases.filter(item => item.testcaseId && !previousIds.has(item.testcaseId))
      if (!additions.length) continue
      const state = readiness.find(item => item.subtaskId === subtask.id)
      if (state?.contributionMode !== 'closed') continue
      if ((state?.caseCount || 0) < OI_CANDIDATE_LIMITS.MIN_BOOTSTRAP_CASES && nextCases.length <= OI_CANDIDATE_LIMITS.MIN_BOOTSTRAP_CASES) {
        additions.forEach(item => { if (item.testcaseId) bootstrapTestcaseIds.add(item.testcaseId) })
        continue
      }
      if (overrideReason.length < 10) return { ok: false as const, code: 'WRONG_CORPUS_REQUIRED', issues: [`Subtask ${subtask.id} 已具备基础测试数据，但尚无可用于价值评估的错误程序；强制发布需填写至少 10 字原因`], errors: [{ path: `subtasks.${subtask.id}.groups`, message: `Subtask ${subtask.id} 缺少 Wrong Corpus` }] }
      usedOverride = true
    }
    const writer = await replaceTestSetSlot({
      problemId,
      slot,
      expectedFencingToken,
      source: 'admin_edit',
      sourceId: input.requestId,
      bootstrapTestcaseIds: [...bootstrapTestcaseIds],
      requestedBy: typeof input?.updatedBy === 'string' ? input.updatedBy : null,
      baseConfigText: currentSlot?.judgeConfig || problem.judgeConfig || null,
      spec,
    })
    mutation = { status: writer.status === 'SUCCEEDED' ? 'applied' : ['FAILED', 'CANCELLED'].includes(writer.status) ? 'rejected' : 'queued', operationId: writer.id, message: writer.status === 'SUCCEEDED' ? '评测数据已生效' : ['FAILED', 'CANCELLED'].includes(writer.status) ? '评测数据未更新，修改已保留' : '评测数据更新已排队，尚未生效' }
    if (usedOverride) await prisma.platformAuditLog.create({ data: {
      actorUserId: typeof input?.updatedBy === 'string' ? Number(input.updatedBy) : 0,
      action: 'test_graph_force_requested', targetType: 'problem', targetId: String(problemId),
      metadata: { reason: overrideReason.slice(0, 1000), slot, fromGraphHash: currentSlot?.graphHash || null, writerId: writer.id },
    } })
  } catch (error: any) {
    if (error instanceof TestSetSlotFenceConflict || error?.code === 'TEST_SET_SLOT_FENCE_CONFLICT') {
      return { ok: false as const, code: 'TEST_GRAPH_STALE', issues: ['题目测试数据已变化，请刷新后重试'], errors: [{ path: 'fencingToken', message: '题目测试数据已变化，请刷新后重试' }] }
    }
    throw error
  }
  const graph = await loadTestGraphWorkspace(problemId, slot)
  return { ok: true as const, graph: graph ? { ...graph, mutation } : null }
}
