import crypto from 'crypto'
import fs from 'fs'
import path from 'path'
import yaml from 'js-yaml'
import { prisma } from '../../prisma'
import { loadTestSetSlotSpec, testSetSlotAbsolutePath, validateSpec } from './problem.testset-slot.service'
import { testdataInventoryReadyGate } from '../judge/application/judge-home-execution.service'

export async function getLocalJudgeReadiness(problemId: number, expectedFencingToken?: number) {
  const slot = await prisma.problemTestSetSlot.findUnique({
    where: { problemId_slot: { problemId, slot: 'STABLE' } },
    include: { Cases: { include: { InputObject: true, OutputObject: true } }, Groups: { include: { Cases: { include: { InputObject: true, OutputObject: true } } } } },
  })
  const checks: Array<{ code: string; passed: boolean; section: 'judge' | 'testdata'; focus?: string }> = []
  if (!slot) return { ready: false, pending: false, checks: [{ code: 'CONFIG_REQUIRED', passed: false, section: 'judge' as const, focus: 'configuration' }] }
  let config: Record<string, any> = {}
  try { const value = yaml.load(slot.judgeConfig); if (value && typeof value === 'object') config = value as Record<string, any> } catch { /* 配置无法解析时保持未就绪。 */ }
  checks.push({ code: 'CONFIG_VALID', passed: ['acm', 'oi'].includes(config.mode) && config.mode === slot.mode, section: 'judge', focus: 'configuration' })
  const spec = await loadTestSetSlotSpec(problemId, 'STABLE')
  let structureValid = false
  try { if (spec) { validateSpec(spec); structureValid = spec.mode === 'acm' || Boolean(spec.subtasks?.length && spec.subtasks.reduce((sum, item) => sum + item.score, 0) === 100) } } catch { /* 复用正式写入的评分规则，不放宽约束。 */ }
  checks.push({ code: 'SCORING_VALID', passed: structureValid, section: 'testdata', focus: slot.mode === 'oi' ? 'groups' : 'import' })

  // In single-home mode test data lives only on the fixed Judge. The main
  // server intentionally has no testdata bytes, so readiness must use the
  // placement metadata and the connected Judge node instead of local paths.
  if (process.env.JUDGE_DATA_MODE === 'single_home_local') {
    const home = await prisma.problemJudgeHome.findUnique({
      where: { problemId },
      include: { JudgeNode: true },
    })
    const homeReady = Boolean(
      home
      && (testdataInventoryReadyGate()
        ? home.dataState === 'READY' && home.currentInventorySnapshotId && home.dataManifestHash && (home.verifiedObjectCount ?? 0) > 0
        : home.dataStatus === 'READY' && home.dataManifestHash && home.dataFileCount > 0)
      && home.JudgeNode.enabled
      && home.JudgeNode.connected
      && !home.JudgeNode.draining
    ) && (!testdataInventoryReadyGate() || (
      home?.verifiedConnectionId === home?.JudgeNode.connectionId
      && home?.verifiedProcessBootId === home?.JudgeNode.processBootId
      && home?.verifiedDataVolumeId === (home?.JudgeNode.expectedDataVolumeId || home?.JudgeNode.reportedDataVolumeId)
    ))
    checks.push({ code: 'TESTDATA_HOME_READY', passed: homeReady, section: 'testdata', focus: 'judge-home' })
    checks.push({
      code: 'JUDGE_HOME_CONNECTED',
      passed: Boolean(home?.JudgeNode.enabled && home.JudgeNode.connected && !home.JudgeNode.draining),
      section: 'judge',
      focus: 'connection',
    })
    const declaredSource = (value: any) => typeof value === 'string'
      ? value.trim().length > 0
      : Boolean(value && typeof value === 'object' && (typeof value.code === 'string' && value.code.trim() || typeof value.file === 'string' && value.file.trim()))
    const checkerType = String(config.checker_type || 'default').toLowerCase()
    checks.push({ code: 'CHECKER_READY', passed: ['default', 'strict'].includes(checkerType) || declaredSource(config.checker), section: 'judge', focus: 'checker' })
    if (config.type === 'interactive') checks.push({ code: 'INTERACTOR_READY', passed: declaredSource(config.interactor), section: 'judge', focus: 'configuration' })
    if (config.type === 'communication') checks.push({ code: 'MANAGER_READY', passed: declaredSource(config.manager), section: 'judge', focus: 'configuration' })
    const current = await prisma.problemTestSetSlot.findUnique({ where: { problemId_slot: { problemId, slot: 'STABLE' } }, select: { fencingToken: true, writerGateClosed: true } })
    checks.push({ code: 'DATA_UNCHANGED', passed: current?.fencingToken === slot.fencingToken && (expectedFencingToken === undefined || expectedFencingToken === slot.fencingToken), section: 'testdata' })
    const pending = Boolean(current?.writerGateClosed || (home && (testdataInventoryReadyGate() ? home.dataState !== 'READY' : home.dataStatus !== 'READY')))
    return { ready: checks.every(item => item.passed) && !pending, pending, checks }
  }

  const root = testSetSlotAbsolutePath(problemId, slot)
  const readable = async (name: string, expectedSha?: string) => {
    try {
      const file = path.resolve(root, name)
      if (!file.startsWith(root + path.sep)) return false
      const [realRoot, realFile] = await Promise.all([fs.promises.realpath(root), fs.promises.realpath(file)])
      if (!realFile.startsWith(realRoot + path.sep) || !(await fs.promises.stat(realFile)).isFile()) return false
      if (!expectedSha) { await fs.promises.access(realFile, fs.constants.R_OK); return true }
      const hash = crypto.createHash('sha256')
      for await (const chunk of fs.createReadStream(realFile)) hash.update(chunk)
      return hash.digest('hex') === expectedSha
    } catch { return false }
  }
  const cases = slot.mode === 'oi' ? slot.Groups.flatMap(group => group.Cases) : slot.Cases
  let dataValid = cases.length > 0
  for (const item of cases) {
    if (!await readable(item.inputName, item.InputObject.sha256) || !await readable(item.outputName, item.OutputObject.sha256)) { dataValid = false; break }
  }
  checks.push({ code: 'TESTDATA_COMPLETE', passed: dataValid, section: 'testdata', focus: 'import' })
  const sourceReady = async (value: any) => typeof value === 'string' ? readable(value) : Boolean(value && typeof value.code === 'string' && value.code.trim()) || Boolean(value?.file && await readable(value.file))
  const checkerType = String(config.checker_type || 'default').toLowerCase()
  checks.push({ code: 'CHECKER_READY', passed: ['default', 'strict'].includes(checkerType) || await sourceReady(config.checker), section: 'judge', focus: 'checker' })
  if (config.type === 'interactive') checks.push({ code: 'INTERACTOR_READY', passed: await sourceReady(config.interactor), section: 'judge', focus: 'configuration' })
  if (config.type === 'communication') checks.push({ code: 'MANAGER_READY', passed: await sourceReady(config.manager), section: 'judge', focus: 'configuration' })
  const current = await prisma.problemTestSetSlot.findUnique({ where: { problemId_slot: { problemId, slot: 'STABLE' } }, select: { fencingToken: true, writerGateClosed: true } })
  checks.push({ code: 'DATA_UNCHANGED', passed: current?.fencingToken === slot.fencingToken && (expectedFencingToken === undefined || expectedFencingToken === slot.fencingToken), section: 'testdata' })
  const pending = Boolean(current?.writerGateClosed)
  return { ready: checks.every(item => item.passed) && !pending, pending, checks }
}
