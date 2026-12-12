import crypto from 'node:crypto'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { Readable } from 'node:stream'
import type { Request } from 'express'
import { Prisma } from '@prisma/client'
import type { JwtPayload } from '@oi-manager/shared'
import yaml from 'js-yaml'
import { isPortableReplicatedProblemConfig, isSafeDatasetLogicalName } from '@carits/oi-manager-judge-protocol'
import { prisma } from '../../prisma'
import { isPlatformManager } from './problem.access'
import { copySchoolProblemToPlatform } from './problem.copy'
import { captureQualificationDependencies } from './problem-platform-identity'
import { hashQualityEvidence } from './problem.quality-hash'
import { loadTestSetSlotSpec, replaceTestSetSlot, testSetSlotAbsolutePath, type SlotCaseSpec, type TestSetSlotSpec } from './problem.testset-slot.service'
import { getTestdataBlobStore, problemBlobKey } from '../storage/blob-store'
import { judgeLocalDataMode } from '../judge/application/judge-data-replica.service'
import { streamJudgeLocalTestdata, streamJudgeLocalTestdataDownload } from '../judge/application/judge-local-data-relay.service'
import { reserveNumericTestdataBatch, uploadTestdata } from '../testdata/application/testdata.service'
import { createJudgeProgram, compileJudgeProgramVersion, preflightJudgeProgramVersion, updateJudgeProgram } from './problem.judge-program.service'
import { saveProblemHackConfig } from './application/problem-hack-route.service'

type FrozenSlot = { slot: 'STABLE' | 'EVOLVING'; spec: TestSetSlotSpec; judgeConfig: string; graphHash: string; fencingToken: number }
type FrozenObject = { id: number; sha256: string; size: number; storageKey: string; filename: string }
export type AdmissionAssets = { source: any; slots: FrozenSlot[]; objects: FrozenObject[]; programs: any[]; config: any; crossVersionIds?: number[]; dependencies: unknown }
type Pair = { inputName: string; outputName: string; inputObjectId: number; outputObjectId: number; testcaseId?: number | null }
type Progress = { contentCopied?: boolean; assets?: Record<string, any>; programs?: Record<string, { programId: number; versionId: number }>; pairs?: Record<string, Pair>; reservations?: Record<string, Array<{ requestedFilename: string; id: number; filename: string }>>; writers?: Record<string, string>; crossConfigured?: boolean; hackConfigured?: boolean }
const json = (value: unknown) => JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue
const pairKey = (item: SlotCaseSpec) => `${item.inputObjectId}:${item.outputObjectId}`
const casesOf = (spec: TestSetSlotSpec) => spec.mode === 'acm' ? spec.cases || [] : (spec.subtasks || []).flatMap(subtask => subtask.groups.flatMap(group => group.cases))

export async function portableFrozenConfig(problemId: number, text: string, directory: string) {
  const config = yaml.load(text) as Record<string, any>
  for (const kind of ['checker', 'interactor', 'manager']) {
    const value = config[kind]
    if (value == null) continue
    const program = typeof value === 'string' ? { file: value } : { ...value }
    if (program.file) {
      if (typeof program.file !== 'string' || !isSafeDatasetLogicalName(program.file) || program.file.includes('/')) throw new Error('ADMISSION_EXECUTABLE_NAME_INVALID')
      let bytes: Buffer
      if (judgeLocalDataMode()) {
        const result = await streamJudgeLocalTestdataDownload(String(problemId), program.file)
        bytes = await readBounded(result.stream, 1024 * 1024)
      } else {
        const file = path.join(directory, program.file)
        const stat = await fs.lstat(file)
        if (!stat.isFile() || stat.size > 1024 * 1024) throw new Error('ADMISSION_EXECUTABLE_INVALID')
        bytes = await fs.readFile(file)
      }
      if (bytes.length > 1024 * 1024) throw new Error('ADMISSION_EXECUTABLE_TOO_LARGE')
      program.code = new TextDecoder('utf-8', { fatal: true }).decode(bytes); delete program.file
    }
    program.language = program.language || program.lang || 'cpp17'
    delete program.lang
    config[kind] = program
  }
  if (!isPortableReplicatedProblemConfig(config)) throw new Error('ADMISSION_EXECUTABLE_CONFIG_INVALID')
  return yaml.dump(config)
}

/** 只冻结维护者有权提交的这道题；此后准备候选不再读源题最新配置/程序。 */
export async function freezeAdmissionAssets(problemId: number): Promise<AdmissionAssets> {
  const before = await captureQualificationDependencies(problemId)
  const source = await prisma.problem.findUniqueOrThrow({
    where: { id: problemId },
    include: {
      ProblemStatement: true,
      ProblemAttachment: true,
      TestdataFile: true,
      TagAssignments: {
        where: { solutionVersionId: null, problemListEntryId: null, trainingRoundId: null, status: { not: 'REJECTED' } },
        include: { Tag: { select: { id: true, name: true, code: true } } },
      },
    },
  })
  const rows = await prisma.problemTestSetSlot.findMany({ where: { problemId }, orderBy: { slot: 'asc' } })
  const slots: FrozenSlot[] = []
  const logicalNames = new Map<number, string>()
  for (const row of rows) {
    if (row.writerGateClosed) throw new Error('ADMISSION_SOURCE_DATA_UPDATING')
    const spec = await loadTestSetSlotSpec(problemId, row.slot)
    if (!spec) throw new Error('ADMISSION_SOURCE_DATA_CHANGED')
    for (const item of casesOf(spec)) { logicalNames.set(item.inputObjectId, item.inputName); logicalNames.set(item.outputObjectId, item.outputName) }
    slots.push({ slot: row.slot, spec, judgeConfig: await portableFrozenConfig(problemId, row.judgeConfig, testSetSlotAbsolutePath(problemId, row)), graphHash: row.graphHash, fencingToken: row.fencingToken })
  }
  const objects = await prisma.testdataObject.findMany({ where: { problemId, id: { in: [...logicalNames.keys()] } }, orderBy: { id: 'asc' } })
  if (objects.length !== logicalNames.size) throw new Error('ADMISSION_SOURCE_OBJECT_MISSING')
  const config = await prisma.problemHackConfig.findUnique({ where: { problemId } })
  const primaryIds = [config?.standardProgramVersionId, config?.validatorProgramVersionId, config?.classifierProgramVersionId].filter(Boolean).map(Number)
  const generators = await prisma.problemJudgeProgram.findMany({ where: { problemId, kind: 'generator', status: 'active', currentVersionId: { not: null } } })
  const ids = [...new Set([...primaryIds, ...generators.map(item => Number(item.currentVersionId))])]
  const versions = await prisma.problemJudgeProgramVersion.findMany({ where: { id: { in: ids }, problemId: String(problemId) }, include: { Program: true, FixtureSet: true }, orderBy: { id: 'asc' } })
  const after = await captureQualificationDependencies(problemId)
  if (hashQualityEvidence(before) !== hashQualityEvidence(after)) throw new Error('ADMISSION_SOURCE_CHANGED')
  return JSON.parse(JSON.stringify({ source, slots, objects: objects.map(item => ({ ...item, filename: logicalNames.get(item.id)! })),
    programs: versions.map(item => ({ ...item, primary: primaryIds.includes(item.id) || generators.some(program => program.currentVersionId === String(item.id)) })),
    config, crossVersionIds: [], dependencies: before }))
}

async function readBounded(stream: AsyncIterable<Uint8Array>, limit: number) {
  const chunks: Buffer[] = []; let length = 0
  for await (const chunk of stream) {
    length += chunk.length
    if (length > limit) { if ('destroy' in stream) (stream as Readable).destroy(); throw new Error('ADMISSION_ASSET_TOO_LARGE') }
    chunks.push(Buffer.from(chunk))
  }
  return Buffer.concat(chunks)
}

/** 每一步都有持久化检查点；失败后继续同一目标，不复制来源的可变权威指针。 */
export async function prepareAdmissionCandidate(user: JwtPayload, admissionId: string) {
  const transfer = await prisma.problemTransfer.findUnique({ where: { platformAdmissionId: admissionId } })
  if (transfer) {
    const candidate = await prisma.platformAdmissionCandidate.findUniqueOrThrow({ where: { admissionId } })
    if (transfer.status !== 'WAITING_TARGET_ACTION' || !transfer.targetProblemId || candidate.targetProblemId !== transfer.targetProblemId || candidate.snapshotHash !== transfer.manifestHash || candidate.stage !== 'awaiting_target_qualification') throw new Error('TRANSFER_CANDIDATE_NOT_DELIVERED')
    return candidate
  }
  const token = crypto.randomUUID(), now = new Date()
  const claimed = await prisma.platformAdmissionCandidate.updateMany({ where: { admissionId, OR: [{ leaseToken: null }, { leaseExpiresAt: { lte: now } }] },
    data: { leaseToken: token, leaseExpiresAt: new Date(now.getTime() + 10 * 60_000), lastError: null } })
  if (!claimed.count) return prisma.platformAdmissionCandidate.findUniqueOrThrow({ where: { admissionId } })
  const candidate = await prisma.platformAdmissionCandidate.findUniqueOrThrow({ where: { admissionId } })
  const frozen = candidate.frozenSnapshot as unknown as AdmissionAssets
  const progress = (candidate.progress || {}) as Progress
  const checkpoint = async (stage: string) => {
    const changed = await prisma.platformAdmissionCandidate.updateMany({ where: { admissionId, leaseToken: token, leaseExpiresAt: { gt: new Date() } },
      data: { progress: json(progress), stage, leaseExpiresAt: new Date(Date.now() + 10 * 60_000) } })
    if (changed.count !== 1) throw new Error('ADMISSION_COPY_LEASE_LOST')
  }
  try {
    if (hashQualityEvidence(frozen) !== candidate.snapshotHash) throw new Error('ADMISSION_SNAPSHOT_HASH_MISMATCH')
    const assets = new Map(Object.entries(progress.assets || {}))
    const copied = !progress.contentCopied ? await copySchoolProblemToPlatform(String(frozen.source.id), String(user.userId), {
      admissionId, frozenSource: frozen.source, leaseToken: token, assets,
      saveAssets: async () => { progress.assets = Object.fromEntries(assets); await checkpoint('copying_content') },
    }) : null
    if (copied?.existing || copied?.skippedFiles.length) throw new Error('ADMISSION_CONTENT_COPY_INCOMPLETE')
    if (copied) { progress.contentCopied = true; await checkpoint('copying_data') }
    const target = await prisma.platformAdmissionCandidate.findUniqueOrThrow({ where: { admissionId } })
    if (!target.targetProblemId) throw new Error('ADMISSION_TARGET_MISSING')
    const targetId = target.targetProblemId, targetKey = String(targetId)
    progress.pairs ||= {}; progress.reservations ||= {}; progress.programs ||= {}; progress.writers ||= {}
    const pairs = new Map(frozen.slots.flatMap(slot => casesOf(slot.spec)).map(item => [pairKey(item), item]))
    for (const [key, item] of pairs) {
      if (progress.pairs[key]) continue
      const inputObject = frozen.objects.find(object => object.id === item.inputObjectId)!, outputObject = frozen.objects.find(object => object.id === item.outputObjectId)!
      if (!inputObject || !outputObject) throw new Error('ADMISSION_SOURCE_OBJECT_MISSING')
      const read = async (object: FrozenObject) => {
        // 限制单次内存占用；更大文件保持候选待处理，不会被截断采用。
        if (object.size > 64 * 1024 * 1024) throw new Error('ADMISSION_ASSET_EXCEEDS_COPY_BUDGET')
        const bytes = judgeLocalDataMode()
          ? await readBounded((await streamJudgeLocalTestdataDownload(String(frozen.source.id), object.filename)).stream, object.size)
          : await getTestdataBlobStore().get(problemBlobKey(String(frozen.source.id), object.storageKey), { maxBytes: object.size })
        if (bytes.length !== object.size || crypto.createHash('sha256').update(bytes).digest('hex') !== object.sha256) throw new Error('ADMISSION_SOURCE_BYTES_CHANGED')
        return bytes
      }
      const files = await prisma.testdataFile.findMany({ where: { problemId: targetId, sha256: { in: [inputObject.sha256, outputObject.sha256] }, pendingDeleteAt: null } })
      let inputFile = files.find(file => file.sha256 === inputObject.sha256 && file.filename.endsWith('.in'))
      let outputFile = files.find(file => file.sha256 === outputObject.sha256 && /\.(out|ans)$/.test(file.filename))
      const source = item.source === 'sample' ? 'sample' : 'official'
      if (!inputFile || !outputFile) {
        const buffers = [await read(inputObject), await read(outputObject)]
        if (judgeLocalDataMode()) {
          progress.reservations[key] ||= await reserveNumericTestdataBatch(targetKey, ['1.in', '1.out'])
          await checkpoint('copying_data')
          for (const [index, reserved] of progress.reservations[key].entries()) {
            if (index === 0 ? inputFile : outputFile) continue
            const existing = await prisma.testdataFile.findUnique({ where: { id: reserved.id } })
            if (!existing) { delete progress.reservations[key]; await checkpoint('copying_data'); throw new Error('ADMISSION_RESERVATION_RETRY_REQUIRED') }
            const bytes = buffers[index]
            const request = Readable.from(bytes) as unknown as Request
            request.headers = { 'content-length': String(bytes.length) }
            await streamJudgeLocalTestdata(targetKey, reserved.filename, request, false, String(user.userId), source, reserved)
          }
        } else {
          const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'oi-admission-'))
          try {
            const staged = await Promise.all(buffers.map(async (bytes, index) => {
              const filename = index ? '1.out' : '1.in', absolute = path.join(directory, filename)
              await fs.writeFile(absolute, bytes)
              return { filename, path: absolute, size: bytes.length, sha256: crypto.createHash('sha256').update(bytes).digest('hex') }
            }))
            await uploadTestdata(targetKey, staged, false, directory, source)
          } finally { await fs.rm(directory, { recursive: true, force: true }) }
        }
        const registered = await prisma.testdataFile.findMany({ where: { problemId: targetId, sha256: { in: [inputObject.sha256, outputObject.sha256] }, pendingDeleteAt: null } })
        inputFile = registered.find(file => file.sha256 === inputObject.sha256 && file.filename.endsWith('.in'))
        outputFile = registered.find(file => file.sha256 === outputObject.sha256 && /\.(out|ans)$/.test(file.filename))
      }
      const objects = await prisma.testdataObject.findMany({ where: { problemId: targetId, sha256: { in: [inputObject.sha256, outputObject.sha256] } } })
      const input = objects.find(object => object.sha256 === inputObject.sha256), output = objects.find(object => object.sha256 === outputObject.sha256)
      if (!inputFile || !outputFile || !input || !output) throw new Error('ADMISSION_TARGET_OBJECT_NOT_VERIFIED')
      const testcase = await prisma.problemTestcase.findUnique({ where: { problemId_inputFileId_outputFileId: { problemId: targetId, inputFileId: inputFile.id, outputFileId: outputFile.id } } })
      progress.pairs[key] = { inputName: inputFile.filename, outputName: outputFile.filename, inputObjectId: input.id, outputObjectId: output.id, testcaseId: testcase?.id || null }
      await checkpoint('copying_data')
    }
    let waitingPrograms = false
    for (const version of frozen.programs) {
      if (crypto.createHash('sha256').update(version.source).digest('hex') !== version.sourceSha256) throw new Error('ADMISSION_PROGRAM_HASH_MISMATCH')
      const name = `收录 ${version.id} ${version.Program.name}`.slice(0, 80)
      if (!progress.programs[String(version.id)]) {
        const existing = await prisma.problemJudgeProgram.findFirst({ where: { problemId: targetId, kind: version.Program.kind, name }, include: { Versions: { where: { sourceSha256: version.sourceSha256, origin: 'platform_admission' }, take: 1 } } })
        const created = existing?.Versions[0] ? { program: existing, version: existing.Versions[0] } : await createJudgeProgram({ user, problemId: targetKey,
          requestId: `admission:${admissionId}:${version.id}`, kind: version.Program.kind, name, language: version.language, protocol: version.protocol,
          source: version.source, fixtures: version.FixtureSet?.fixtures || [], protocolConfig: version.protocolConfig || undefined, origin: 'platform_admission' })
        progress.programs[String(version.id)] = { programId: created.program.id, versionId: created.version.id }
        await checkpoint('preparing_programs')
      }
      const mapped = progress.programs[String(version.id)]
      const current = await prisma.problemJudgeProgramVersion.findUniqueOrThrow({ where: { id: mapped.versionId }, include: { Reviews: true } })
      const request = { user, problemId: targetKey, programId: String(mapped.programId), versionId: String(mapped.versionId) }
      if (current.compileStatus === 'failed' || current.lifecycleStatus === 'failed') { waitingPrograms = true; continue }
      if (current.lifecycleStatus === 'draft') {
        await compileJudgeProgramVersion({ ...request, requestId: `admission-compile:${admissionId}:${version.id}` }); waitingPrograms = true
      } else if (current.lifecycleStatus === 'compiled') {
        // Classifier/Generator 的依赖由正常预检入口检查；未激活前保持待准备。
        try { await preflightJudgeProgramVersion({ ...request, requestId: `admission-preflight:${admissionId}:${version.id}` }) } catch (error) {
          if (!(error && typeof error === 'object' && 'code' in error && String(error.code).includes('DEPENDENC'))) throw error
        }
        waitingPrograms = true
      } else if (current.lifecycleStatus === 'verified' && version.primary) {
        let canActivate = current.Reviews.some(review => review.status === 'approved') || version.Program.kind === 'validator'
        if (!canActivate && isPlatformManager(user.accountRole)) {
          await prisma.problemJudgeProgramReview.create({
            data: {
              problemId: targetId,
              programId: mapped.programId,
              versionId: mapped.versionId,
              requestedBy: user.userId,
              reviewerId: user.userId,
              status: 'approved',
              reviewNote: '平台题库收录审核自动复核通过',
              reviewedAt: new Date(),
            },
          })
          canActivate = true
        }
        if (canActivate) {
          await updateJudgeProgram({ user, problemId: targetKey, programId: String(mapped.programId), currentVersionId: String(mapped.versionId) })
        } else waitingPrograms = true
      } else if (!['verified', 'active'].includes(current.lifecycleStatus)) waitingPrograms = true
    }
    if (waitingPrograms) { await checkpoint('awaiting_program_verification'); return await prisma.platformAdmissionCandidate.findUniqueOrThrow({ where: { admissionId } }) }
    const targetConfig = await prisma.problemHackConfig.findUnique({ where: { problemId: targetId } })
    if (!targetConfig?.standardProgramVersionId || !targetConfig.validatorProgramVersionId || (frozen.slots.some(slot => slot.spec.mode === 'oi') && !targetConfig.classifierProgramVersionId)) {
      await checkpoint('awaiting_program_verification')
      return await prisma.platformAdmissionCandidate.findUniqueOrThrow({ where: { admissionId } })
    }
    if (!progress.crossConfigured) {
      progress.crossConfigured = true; await checkpoint('applying_graph')
    }
    const stableFirst = [...frozen.slots].sort((a, b) => a.slot === b.slot ? 0 : a.slot === 'STABLE' ? -1 : 1)
    for (const slot of stableFirst) {
      // 创建 Writer 与保存检查点之间断线时，恢复同一任务而不是再次排队。
      const recovered = await prisma.problemTestSetWriter.findFirst({ where: { problemId: targetId, slot: slot.slot, sourceType: 'migration', sourceId: { startsWith: `admission:${admissionId}:${slot.slot}:` }, status: { notIn: ['FAILED', 'CANCELLED'] } }, orderBy: { requestedAt: 'desc' } })
      const writerId = recovered?.id || progress.writers[slot.slot]
      const previous = writerId ? await prisma.problemTestSetWriter.findUnique({ where: { id: writerId } }) : null
      if (previous?.status === 'SUCCEEDED') continue
      if (previous && !['FAILED', 'CANCELLED'].includes(previous.status)) { await checkpoint('awaiting_data_verification'); return await prisma.platformAdmissionCandidate.findUniqueOrThrow({ where: { admissionId } }) }
      const remap = (item: SlotCaseSpec): SlotCaseSpec => ({ ...item, ...progress.pairs![pairKey(item)] })
      const spec: TestSetSlotSpec = slot.spec.mode === 'acm' ? { mode: 'acm', cases: (slot.spec.cases || []).map(remap) }
        : { mode: 'oi', subtasks: (slot.spec.subtasks || []).map(subtask => ({ ...subtask, groups: subtask.groups.map(group => ({ ...group, cases: group.cases.map(remap) })) })) }
      const current = await prisma.problemTestSetSlot.findUnique({ where: { problemId_slot: { problemId: targetId, slot: slot.slot } } })
      const writer = await replaceTestSetSlot({ problemId: targetId, slot: slot.slot, source: 'migration', sourceId: `admission:${admissionId}:${slot.slot}:${previous?.id || 'initial'}`, requestedBy: String(user.userId), baseConfigText: slot.judgeConfig, spec, expectedFencingToken: current?.fencingToken || 0 })
      progress.writers[slot.slot] = writer.id; await checkpoint('awaiting_data_verification')
      return await prisma.platformAdmissionCandidate.findUniqueOrThrow({ where: { admissionId } })
    }
    const stable = await prisma.problemTestSetSlot.findUnique({ where: { problemId_slot: { problemId: targetId, slot: 'STABLE' } } })
    if (!stable || stable.writerGateClosed) {
      await checkpoint('awaiting_data_preparation')
      return await prisma.platformAdmissionCandidate.findUniqueOrThrow({ where: { admissionId } })
    }
    if (!progress.hackConfigured) {
      const config = await prisma.problemHackConfig.findUnique({ where: { problemId: targetId } })
      await saveProblemHackConfig({ user, problemId: targetKey, body: { ...config, expectedRevision: config?.revision || 0, enabled: true } })
      progress.hackConfigured = true
    }
    await checkpoint('awaiting_target_qualification')
    return await prisma.platformAdmissionCandidate.findUniqueOrThrow({ where: { admissionId } })
  } catch (error) {
    await prisma.platformAdmissionCandidate.updateMany({ where: { admissionId, leaseToken: token }, data: { lastError: error instanceof Error ? error.message.slice(0, 500) : 'ADMISSION_COPY_FAILED' } })
    throw error
  } finally {
    await prisma.platformAdmissionCandidate.updateMany({ where: { admissionId, leaseToken: token }, data: { leaseToken: null, leaseExpiresAt: null } })
  }
}
