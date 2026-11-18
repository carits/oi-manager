import crypto from 'node:crypto'
import { Prisma, type Problem, type ProblemTransfer } from '@prisma/client'
import { prisma } from '../../prisma'
import { hashQualityEvidence } from './problem.quality-hash'
import { reject } from './problem-transfer-manifest'

const versionFields = {
  id: true,
  versionNumber: true,
  source: true,
  sourceSha256: true,
  language: true,
  protocol: true,
  protocolVersion: true,
  templateId: true,
  templateVersion: true,
  protocolConfig: true,
  fixtureSetId: true,
  createdBy: true,
} as const
const fixtureFields = { id: true, revision: true, fixtures: true, fixtureHash: true } as const

/** Only authoring material enters this manifest. Judge receipts, reviews and rewards belong to the source. */
export async function captureAuthoringAssets(problem: Problem, full: boolean, blockers: string[]) {
  const problemId = problem.id
  const [allPrograms, drafts, assignments, cross, hack, specs, features, rules, publishedSolutions, tagSources] =
    await Promise.all([
      prisma.problemJudgeProgram.findMany({
        where: { problemId },
        orderBy: { id: 'asc' },
        select: {
          id: true,
          kind: true,
          name: true,
          language: true,
          currentVersionId: true,
          status: true,
          createdBy: true,
          Versions: { select: versionFields, orderBy: { versionNumber: 'asc' } },
          FixtureSets: { select: fixtureFields, orderBy: { revision: 'asc' } },
        },
      }),
      full
        ? prisma.problemJudgeProgramDraft.findMany({
            where: { problemId },
            orderBy: { id: 'asc' },
            select: {
              programId: true,
              userId: true,
              kind: true,
              name: true,
              language: true,
              protocol: true,
              templateId: true,
              templateVersion: true,
              source: true,
              protocolConfig: true,
              fixtures: true,
            },
          })
        : [],
      full
        ? prisma.problemTagAssignment.findMany({
            where: { problemId, scopeKey: 'problem', status: { not: 'REJECTED' } },
            orderBy: { tagId: 'asc' },
            select: { tagId: true, role: true, taxonomyId: true, confidence: true, evidence: true },
          })
        : [],
      prisma.problemStandardCrossCheck.findMany({
        where: { problemId, status: 'active' },
        orderBy: { orderIndex: 'asc' },
        select: { versionId: true },
      }),
      prisma.problemHackConfig.findUnique({
        where: { problemId },
        select: {
          enabled: true,
          mode: true,
          standardProgramVersionId: true,
          validatorProgramVersionId: true,
          classifierProgramVersionId: true,
          standardSource: true,
          validatorSource: true,
          classifierSource: true,
        },
      }),
      full
        ? prisma.validatorSpec.findMany({
            where: { problemId: String(problemId) },
            orderBy: { versionNumber: 'asc' },
            select: {
              id: true,
              versionNumber: true,
              spec: true,
              specHash: true,
              generatedSource: true,
              templateVersion: true,
              programVersionId: true,
              status: true,
            },
          })
        : [],
      full
        ? prisma.problemFeatureDefinition.findMany({
            where: { problemId: String(problemId) },
            orderBy: { key: 'asc' },
            select: { key: true, name: true, kind: true, config: true, orderIndex: true },
          })
        : [],
      full
        ? prisma.problemSubtaskRule.findMany({
            where: { problemId: String(problemId) },
            orderBy: { subtaskId: 'asc' },
            select: { subtaskId: true, rule: true },
          })
        : [],
      full ? prisma.problemSolution.count({ where: { problemId } }) : 0,
      full
        ? prisma.problemTagSource.findMany({
            where: { problemId },
            orderBy: [{ sourcePlatform: 'asc' }, { sourceTagName: 'asc' }],
            select: {
              sourcePlatform: true,
              sourceTagName: true,
              sourceTagId: true,
              mappedTagId: true,
              mappingStatus: true,
              mappingRuleVersion: true,
              rawMetadata: true,
            },
          })
        : [],
    ])
  const required = new Set([
    ...cross.map((item) => item.versionId),
    ...allPrograms.flatMap((p) => (p.status === 'active' && p.currentVersionId ? [Number(p.currentVersionId)] : [])),
  ])
  for (const key of [hack?.standardProgramVersionId, hack?.validatorProgramVersionId, hack?.classifierProgramVersionId])
    if (key) required.add(Number(key))
  const programs = allPrograms
    .filter((p) => full || p.Versions.some((v) => required.has(v.id)))
    .map((p) => {
      const versions = p.Versions.filter((v) => full || required.has(v.id))
      const fixtureIds = new Set(versions.map((v) => v.fixtureSetId))
      return { ...p, Versions: versions, FixtureSets: p.FixtureSets.filter((f) => full || fixtureIds.has(f.id)) }
    })
  const versions = new Map(programs.flatMap((p) => p.Versions.map((v) => [v.id, v] as const)))
  if ([...required].some((id) => !versions.has(id))) blockers.push('启用的评测程序指向不存在的版本')
  for (const p of programs) {
    const fixtures = new Map(p.FixtureSets.map((set) => [set.id, set]))
    if (p.FixtureSets.some((set) => hashQualityEvidence(set.fixtures) !== set.fixtureHash))
      blockers.push('Fixture 内容与已登记摘要不一致')
    for (const v of p.Versions) {
      if (crypto.createHash('sha256').update(v.source).digest('hex') !== v.sourceSha256)
        blockers.push('评测程序源码与版本摘要不一致')
      if ((v.fixtureSetId && !fixtures.has(v.fixtureSetId)) || (required.has(v.id) && !fixtures.get(v.fixtureSetId ?? -1)))
        blockers.push('启用的评测程序缺少独立预检所需的 Fixture')
    }
  }
  if (
    hack &&
    [
      [hack.standardProgramVersionId, hack.standardSource],
      [hack.validatorProgramVersionId, hack.validatorSource],
      [hack.classifierProgramVersionId, hack.classifierSource],
    ].some(([v, s]) => s && (!v || versions.get(Number(v))?.source !== s))
  ) {
    blockers.push('Hack 配置中的源码未绑定对应版本，请先将程序登记为版本')
  }
  if (drafts.some((d) => d.userId !== String(problem.ownerId)))
    blockers.push('存在其他贡献者的个人编辑草稿，须由作者整理为可授权版本')
  if (publishedSolutions) blockers.push('独立发布的题解版本依赖原作者授权和原题验证，请通过题解收录流程处理')
  if (assignments.some((a) => /\/api\/|\/uploads\//.test(JSON.stringify(a.evidence))))
    blockers.push('标签证据含需独立映射的内部资源')
  if (tagSources.some((a) => /\/api\/|\/uploads\//.test(JSON.stringify(a.rawMetadata))))
    blockers.push('导入标签含需独立映射的内部资源')
  return {
    programs,
    drafts,
    assignments,
    tagSources,
    cross: cross.map((c) => c.versionId),
    specs,
    features,
    rules,
    hack: hack
      ? {
          enabled: hack.enabled,
          mode: hack.mode,
          standard: hack.standardProgramVersionId,
          validator: hack.validatorProgramVersionId,
          classifier: hack.classifierProgramVersionId,
        }
      : null,
  }
}

export type FrozenAuthoring = Awaited<ReturnType<typeof captureAuthoringAssets>>
const json = (value: Prisma.JsonValue) => (value === null ? Prisma.DbNull : (value as Prisma.InputJsonValue))
const requiredJson = (value: Prisma.JsonValue) => (value === null ? Prisma.JsonNull : (value as Prisma.InputJsonValue))
function verify(value: unknown, expected: unknown) {
  if (hashQualityEvidence(value) !== hashQualityEvidence(expected))
    reject('TRANSFER_AUTHORING_CHANGED', '目标创作资产与冻结内容不一致')
}

/** The caller locks the transfer row before entering. Natural keys keep retries on the same target version. */
export async function materializeAuthoring(
  tx: Prisma.TransactionClient,
  t: Pick<ProblemTransfer, 'targetUserId' | 'acceptedBy'>,
  problemId: number,
  m: FrozenAuthoring,
  verifyOnly = false,
) {
  const owner = t.targetUserId ?? t.acceptedBy
  if (!owner) reject('TRANSFER_RECEIVER_MISSING', '缺少接收人')
  const programs = new Map<number, number>(),
    versions = new Map<number, number>()
  const unresolved = new Set<string>()
  for (const p of m.programs) {
    const key = { problemId_kind_name: { problemId, kind: p.kind, name: p.name } }
    let program = await tx.problemJudgeProgram.findUnique({ where: key })
    if (!program && !verifyOnly)
      program = await tx.problemJudgeProgram.create({
        data: {
          problemId,
          kind: p.kind,
          name: p.name,
          language: p.language,
          status: p.status,
          createdBy: String(owner),
        },
      })
    if (!program) reject('TRANSFER_PROGRAM_MISSING', '目标缺少评测程序')
    programs.set(p.id, program.id)
    const fixtureIds = new Map<number, number>()
    for (const f of p.FixtureSets) {
      let fixture = await tx.problemJudgeProgramFixtureSet.findUnique({
        where: { programId_revision: { programId: program.id, revision: f.revision } },
      })
      if (!fixture && !verifyOnly)
        fixture = await tx.problemJudgeProgramFixtureSet.create({
          data: {
            problemId,
            programId: program.id,
            revision: f.revision,
            fixtures: requiredJson(f.fixtures),
            fixtureHash: f.fixtureHash,
            createdBy: String(owner),
          },
        })
      if (!fixture || fixture.fixtureHash !== f.fixtureHash) reject('TRANSFER_FIXTURE_MISSING', '目标验证用例缺失或已变更')
      verify(fixture.fixtures, f.fixtures)
      fixtureIds.set(f.id, fixture.id)
    }
    for (const v of p.Versions) {
      let version = await tx.problemJudgeProgramVersion.findUnique({
        where: { programId_versionNumber: { programId: program.id, versionNumber: v.versionNumber } },
      })
      const fixtureSetId = v.fixtureSetId ? fixtureIds.get(v.fixtureSetId) : null
      if (!version && !verifyOnly)
        version = await tx.problemJudgeProgramVersion.create({
          data: {
            problemId: String(problemId),
            programId: program.id,
            versionNumber: v.versionNumber,
            language: v.language,
            source: v.source,
            sourceSha256: v.sourceSha256,
            origin: 'library_transfer',
            protocol: v.protocol,
            protocolVersion: v.protocolVersion,
            templateId: v.templateId,
            templateVersion: v.templateVersion,
            protocolConfig: json(v.protocolConfig),
            fixtureSetId,
            compileStatus: 'pending',
            lifecycleStatus: 'draft',
            createdBy: String(owner),
          },
        })
      if (
        !version ||
        version.source !== v.source ||
        version.sourceSha256 !== v.sourceSha256 ||
        version.fixtureSetId !== fixtureSetId ||
        version.protocol !== v.protocol ||
        version.protocolVersion !== v.protocolVersion ||
        version.language !== v.language
      ) {
        reject('TRANSFER_VERSION_CHANGED', '目标评测程序版本与冻结资产不一致')
      }
      verify(version.protocolConfig, v.protocolConfig)
      versions.set(v.id, version.id)
      const primary = p.status === 'active' && p.currentVersionId === String(v.id)
      if (primary || m.cross.includes(v.id)) {
        const completed = await tx.problemJudgeProgramVerificationJob.findMany({
          where: {
            problemId,
            programId: program.id,
            versionId: version.id,
            status: 'completed',
            fixtureSetId: fixtureSetId ?? undefined,
          },
          select: { mode: true },
        })
        if (
          version.compileStatus !== 'passed' ||
          !version.verifiedAt ||
          !['verified', 'active'].includes(version.lifecycleStatus) ||
          !completed.some((j) => j.mode === 'compile') ||
          !completed.some((j) => j.mode === 'preflight') ||
          (primary && program.currentVersionId !== String(version.id))
        )
          unresolved.add(p.name)
      }
    }
  }
  for (const d of m.drafts) {
    const key = { problemId_userId_kind: { problemId, userId: String(owner), kind: d.kind } }
    const content = {
      kind: d.kind,
      name: d.name,
      language: d.language,
      protocol: d.protocol,
      templateId: d.templateId,
      templateVersion: d.templateVersion,
      source: d.source,
      protocolConfig: d.protocolConfig,
      fixtures: d.fixtures,
      programId: d.programId ? programs.get(d.programId)! : null,
    }
    let row = await tx.problemJudgeProgramDraft.findUnique({ where: key })
    if (!row && !verifyOnly)
      row = await tx.problemJudgeProgramDraft.create({
        data: {
          ...content,
          id: crypto.randomUUID(),
          problemId,
          userId: String(owner),
          fixtures: requiredJson(d.fixtures),
          protocolConfig: json(d.protocolConfig),
        },
      })
    if (!row) reject('TRANSFER_DRAFT_MISSING', '目标缺少评测程序草稿')
    verify(Object.fromEntries(Object.keys(content).map((k) => [k, row[k as keyof typeof row]])), content)
  }
  for (const a of m.assignments) {
    const where = { problemId_tagId_scopeKey: { problemId, tagId: a.tagId, scopeKey: 'problem' } }
    let row = await tx.problemTagAssignment.findUnique({ where })
    if (!row && !verifyOnly)
      row = await tx.problemTagAssignment.create({
        data: {
          ...a,
          problemId,
          scopeKey: 'problem',
          source: 'IMPORTED',
          status: 'PROPOSED',
          evidence: requiredJson(a.evidence),
          proposedBy: owner,
        },
      })
    if (!row || row.taxonomyId !== a.taxonomyId || row.role !== a.role)
      reject('TRANSFER_TAG_MISSING', '目标缺少对应题目标签')
    verify(row.evidence, a.evidence)
  }
  for (const a of m.tagSources) {
    const where = {
      problemId_sourcePlatform_sourceTagName: {
        problemId,
        sourcePlatform: a.sourcePlatform,
        sourceTagName: a.sourceTagName,
      },
    }
    let row = await tx.problemTagSource.findUnique({ where })
    if (!row && !verifyOnly)
      row = await tx.problemTagSource.create({ data: { ...a, problemId, rawMetadata: json(a.rawMetadata) } })
    if (!row) reject('TRANSFER_TAG_MISSING', '目标缺少导入标签')
    verify(Object.fromEntries(Object.keys(a).map((k) => [k, row[k as keyof typeof row]])), a)
  }
  for (const f of m.features) {
    const where = { problemId_key: { problemId: String(problemId), key: f.key } }
    let row = await tx.problemFeatureDefinition.findUnique({ where })
    if (!row && !verifyOnly)
      row = await tx.problemFeatureDefinition.create({
        data: { ...f, id: crypto.randomUUID(), problemId: String(problemId), config: requiredJson(f.config) },
      })
    if (!row || row.name !== f.name || row.kind !== f.kind || row.orderIndex !== f.orderIndex)
      reject('TRANSFER_FEATURE_MISSING', '目标缺少对应特征定义')
    verify(row.config, f.config)
  }
  for (const r of m.rules) {
    const where = { problemId_subtaskId: { problemId: String(problemId), subtaskId: r.subtaskId } }
    let row = await tx.problemSubtaskRule.findUnique({ where })
    if (!row && !verifyOnly)
      row = await tx.problemSubtaskRule.create({
        data: { id: crypto.randomUUID(), problemId: String(problemId), subtaskId: r.subtaskId, rule: requiredJson(r.rule) },
      })
    if (!row) reject('TRANSFER_RULE_MISSING', '目标缺少子任务规则')
    verify(row.rule, r.rule)
  }
  for (const spec of m.specs) {
    const where = { problemId_versionNumber: { problemId: String(problemId), versionNumber: spec.versionNumber } }
    let row = await tx.validatorSpec.findUnique({ where })
    if (!row && !verifyOnly)
      row = await tx.validatorSpec.create({
        data: {
          id: crypto.randomUUID(),
          ...where.problemId_versionNumber,
          spec: requiredJson(spec.spec),
          specHash: spec.specHash,
          generatedSource: spec.generatedSource,
          templateVersion: spec.templateVersion,
          status: 'draft',
          compileStatus: 'pending',
          origin: 'library_transfer',
          createdBy: String(owner),
          programVersionId: spec.programVersionId
            ? String(versions.get(Number(spec.programVersionId)) ?? reject('TRANSFER_SPEC_UNMAPPED', '校验规则引用缺失程序'))
            : null,
        },
      })
    if (!row || row.specHash !== spec.specHash || row.generatedSource !== spec.generatedSource)
      reject('TRANSFER_SPEC_CHANGED', '目标校验规则与来源不同')
    verify(row.spec, spec.spec)
    if (spec.status === 'active' && row.status !== 'active') unresolved.add('Validator Spec')
  }
  if (m.cross.length) {
    const selected = await tx.problemStandardCrossCheck.findMany({
      where: { problemId, status: 'active' },
      orderBy: { orderIndex: 'asc' },
      select: { versionId: true },
    })
    if (selected.map((r) => r.versionId).join(',') !== m.cross.map((id) => versions.get(id)).join(','))
      unresolved.add('交叉标准程序')
  }
  if (m.hack && (m.hack.standard || m.hack.validator || m.hack.classifier || m.hack.enabled)) {
    const cfg = await tx.problemHackConfig.findUnique({ where: { problemId } })
    const mapped = (id: string | null) => (id ? String(versions.get(Number(id))) : null)
    if (
      !cfg ||
      cfg.standardProgramVersionId !== mapped(m.hack.standard) ||
      cfg.validatorProgramVersionId !== mapped(m.hack.validator) ||
      cfg.classifierProgramVersionId !== mapped(m.hack.classifier) ||
      (m.hack.enabled && cfg.mode !== m.hack.mode)
    )
      unresolved.add('Hack 程序绑定')
  }
  return [...unresolved]
}
