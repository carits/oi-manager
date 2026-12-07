import crypto from 'crypto'
import fs from 'fs'
import path from 'path'
import yaml from 'js-yaml'
import { prisma } from '../../prisma'
import { SINGLE_HOME_INVENTORY_CAPABILITY } from '@carits/oi-manager-judge-protocol'
import { loadTestSetSlotSpec, testSetSlotAbsolutePath, validateSpec } from './problem.testset-slot.service'
import { testdataInventoryReadyGate } from '../judge/application/judge-home-execution.service'

/**
 * Converts a failed readiness check into an actionable message for callers
 * that cannot expose the whole storage/slot model (activity creation,
 * problem lists, submission entry points, etc.). Keep the check code stable so clients can still
 * branch on it while users see what they need to fix.
 */
export function judgeReadinessBlockerMessage(check: { code: string; passed: boolean }, pending = false) {
  if (pending) return '测试数据正在安全更新，等待更新完成后重新检查'
  const messages: Record<string, string> = {
    CONFIG_REQUIRED: '尚未应用评测配置',
    CONFIG_NOT_APPLIED: '评测配置已经填写，但尚未应用到正式评测数据槽',
    CONFIG_VALID: '评测配置无效，请重新应用配置',
    SCORING_VALID: '评分规则或测试点安排未完成',
    TESTDATA_COMPLETE: '缺少完整的正式输入与答案数据',
    TESTDATA_HOME_READY: '固定评测机尚未完成正式数据核验',
    TESTDATA_INVENTORY_COVERAGE: '固定评测机当前库存未覆盖本题正在使用的正式数据',
    JUDGE_HOME_CAPABILITY: '固定评测节点不支持库存核验能力，请升级评测节点',
    JUDGE_HOME_CONNECTED: '固定评测节点当前不可用',
    CHECKER_READY: '答案检查程序未准备好',
    INTERACTOR_READY: '交互程序未准备好',
    MANAGER_READY: '通信管理程序未准备好',
    DATA_UNCHANGED: '评测数据已变化，请重新检查',
  }
  return messages[check.code] || '评测条件尚未齐全'
}

/**
 * The inventory manifest is a snapshot of the whole Judge Home.  A READY
 * snapshot alone is not enough: the active slot may point at a newer or
 * differently named object. Keep this check independent from Prisma so both
 * readiness code and unit tests can use the same evidence rule.
 */
export function inventoryCoversFormalCases(
  formalCases: Array<{ inputName: string; outputName: string; InputObject: { sha256: string; size: number }; OutputObject: { sha256: string; size: number } }>,
  entries: Array<{ filename: string; sha256: string; size: number }>,
) {
  const byName = new Map(entries.map(entry => [entry.filename, entry]))
  return formalCases.length > 0 && formalCases.every(item => {
    const input = byName.get(item.inputName)
    const output = byName.get(item.outputName)
    return Boolean(
      input && input.sha256 === item.InputObject.sha256 && input.size === item.InputObject.size
      && output && output.sha256 === item.OutputObject.sha256 && output.size === item.OutputObject.size,
    )
  })
}

export async function getSlotJudgeReadiness(problemId: number, slotKind: 'STABLE' | 'EVOLVING' = 'STABLE', expectedFencingToken?: number) {
  const [slot, problem] = await Promise.all([prisma.problemTestSetSlot.findUnique({
    where: { problemId_slot: { problemId, slot: slotKind } },
    include: { Cases: { include: { InputObject: true, OutputObject: true } }, Groups: { include: { Cases: { include: { InputObject: true, OutputObject: true } } } } },
  }), prisma.problem.findUnique({ where: { id: problemId }, select: { judgeConfig: true } })])
  const checks: Array<{ code: string; passed: boolean; section: 'judge' | 'testdata'; focus?: string }> = []
  if (!slot) return { ready: false, pending: false, checks: [{ code: problem?.judgeConfig?.trim() ? 'CONFIG_NOT_APPLIED' : 'CONFIG_REQUIRED', passed: false, section: 'judge' as const, focus: 'configuration' }] }
  let config: Record<string, any> = {}
  try { const value = yaml.load(slot.judgeConfig); if (value && typeof value === 'object') config = value as Record<string, any> } catch { /* 配置无法解析时保持未就绪。 */ }
  checks.push({ code: 'CONFIG_VALID', passed: ['acm', 'oi'].includes(config.mode) && config.mode === slot.mode, section: 'judge', focus: 'configuration' })
  const spec = await loadTestSetSlotSpec(problemId, slotKind)
  let structureValid = false
  try { if (spec) { validateSpec(spec); structureValid = spec.mode === 'acm' || Boolean(spec.subtasks?.length && spec.subtasks.reduce((sum, item) => sum + item.score, 0) === 100) } } catch { /* 复用正式写入的评分规则，不放宽约束。 */ }
  checks.push({ code: 'SCORING_VALID', passed: structureValid, section: 'testdata', focus: slot.mode === 'oi' ? 'groups' : 'import' })
  const cases = slot.mode === 'oi' ? slot.Groups.flatMap(group => group.Cases) : slot.Cases
  // Samples are executed for feedback but are not scored.  A slot containing
  // only samples therefore must not be reported as STABLE/ready: there is no
  // formal dataset to score against yet.
  const formalCases = cases.filter(item => item.source !== 'sample')

  // In single-home mode test data lives only on the fixed Judge. The main
  // server intentionally has no testdata bytes, so readiness must use the
  // placement metadata and the connected Judge node instead of local paths.
  if (process.env.JUDGE_DATA_MODE === 'single_home_local') {
    checks.push({ code: 'TESTDATA_COMPLETE', passed: formalCases.length > 0, section: 'testdata', focus: 'import' })
    const home = await prisma.problemJudgeHome.findUnique({
      where: { problemId },
      include: {
        JudgeNode: true,
        CurrentInventory: {
          select: {
            id: true,
            status: true,
            complete: true,
            connectionId: true,
            processBootId: true,
            dataVolumeId: true,
            inventoryManifestHash: true,
            Entries: { select: { filename: true, sha256: true, size: true } },
          },
        },
      },
    })
    const inventory = home?.CurrentInventory
    const inventoryIdentityValid = Boolean(
      inventory
      && inventory.status === 'VERIFIED'
      && inventory.complete
      && inventory.id === home?.currentInventorySnapshotId
      && inventory.connectionId === home?.verifiedConnectionId
      && inventory.processBootId === home?.verifiedProcessBootId
      && inventory.dataVolumeId === home?.verifiedDataVolumeId
      && inventory.inventoryManifestHash === home?.dataManifestHash,
    )
    const inventoryCoverageValid = Boolean(inventory && inventoryCoversFormalCases(formalCases, inventory.Entries))
    const homeBaseReady = Boolean(
      home
      && formalCases.length > 0
      && (testdataInventoryReadyGate()
        ? home.dataState === 'READY' && home.currentInventorySnapshotId && home.dataManifestHash && (home.verifiedObjectCount ?? 0) > 0
        : home.dataStatus === 'READY' && home.dataManifestHash && home.dataFileCount > 0)
      && home.JudgeNode.enabled
      && home.JudgeNode.connected
      && !home.JudgeNode.draining
    )
    const inventoryCapabilityReady = !testdataInventoryReadyGate()
      || Boolean(home?.JudgeNode.capabilities.includes(SINGLE_HOME_INVENTORY_CAPABILITY))
    if (testdataInventoryReadyGate()) checks.push({ code: 'JUDGE_HOME_CAPABILITY', passed: inventoryCapabilityReady, section: 'judge', focus: 'inventory' })
    const homeReady = homeBaseReady && (!testdataInventoryReadyGate() || (
      inventoryIdentityValid
      && home?.verifiedConnectionId === home?.JudgeNode.connectionId
      && home?.verifiedProcessBootId === home?.JudgeNode.processBootId
      && home?.verifiedDataVolumeId === (home?.JudgeNode.expectedDataVolumeId || home?.JudgeNode.reportedDataVolumeId)
    ))
    checks.push({ code: 'TESTDATA_HOME_READY', passed: homeReady, section: 'testdata', focus: 'judge-home' })
    if (testdataInventoryReadyGate()) checks.push({ code: 'TESTDATA_INVENTORY_COVERAGE', passed: inventoryIdentityValid && inventoryCoverageValid, section: 'testdata', focus: 'inventory' })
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
    const current = await prisma.problemTestSetSlot.findUnique({ where: { problemId_slot: { problemId, slot: slotKind } }, select: { fencingToken: true, writerGateClosed: true } })
    checks.push({ code: 'DATA_UNCHANGED', passed: current?.fencingToken === slot.fencingToken && (expectedFencingToken === undefined || expectedFencingToken === slot.fencingToken), section: 'testdata' })
    checks.push({ code: 'WRITER_GATE_CLOSED', passed: !current?.writerGateClosed, section: 'testdata', focus: 'update' })
    // Only transitional Home states are pending. ERROR/STALE/PENDING are
    // durable conclusions and must not be rendered as an endless
    // "checking" state; capability and connection failures need an explicit
    // blocker so a maintainer knows what to fix.
    const homeTransitioning = home && (testdataInventoryReadyGate()
      ? ['UPLOADING', 'VERIFYING', 'DELETING'].includes(home.dataState)
      : ['UPLOADING', 'VERIFYING', 'DELETING'].includes(home.dataStatus))
    const pending = Boolean(current?.writerGateClosed || homeTransitioning)
    return { ready: checks.every(item => item.passed) && !pending, pending, checks }
  }

  const root = testSetSlotAbsolutePath(problemId, slot)
  const resolvedRoot = path.resolve(root)
  const readable = async (name: string, expectedSha?: string) => {
    try {
      const file = path.resolve(resolvedRoot, name)
      if (!file.startsWith(resolvedRoot + path.sep)) return false
      const [rootStat, fileStat, realRoot, realFile] = await Promise.all([
        fs.promises.lstat(resolvedRoot),
        fs.promises.lstat(file),
        fs.promises.realpath(resolvedRoot),
        fs.promises.realpath(file),
      ])
      // Local readiness must prove the exact regular file under the active
      // slot directory. Following a symlink would allow bytes from another
      // problem, slot, or volume to satisfy the database digest.
      if (rootStat.isSymbolicLink() || fileStat.isSymbolicLink()
        || realRoot !== resolvedRoot || realFile !== file
        || !realFile.startsWith(resolvedRoot + path.sep) || !fileStat.isFile()) return false
      if (!expectedSha) { await fs.promises.access(realFile, fs.constants.R_OK); return true }
      const hash = crypto.createHash('sha256')
      for await (const chunk of fs.createReadStream(file)) hash.update(chunk)
      return hash.digest('hex') === expectedSha
    } catch { return false }
  }
  let dataValid = formalCases.length > 0
  for (const item of formalCases) {
    if (!await readable(item.inputName, item.InputObject.sha256) || !await readable(item.outputName, item.OutputObject.sha256)) { dataValid = false; break }
  }
  checks.push({ code: 'TESTDATA_COMPLETE', passed: dataValid, section: 'testdata', focus: 'import' })
  const sourceReady = async (value: any) => typeof value === 'string' ? readable(value) : Boolean(value && typeof value.code === 'string' && value.code.trim()) || Boolean(value?.file && await readable(value.file))
  const checkerType = String(config.checker_type || 'default').toLowerCase()
  checks.push({ code: 'CHECKER_READY', passed: ['default', 'strict'].includes(checkerType) || await sourceReady(config.checker), section: 'judge', focus: 'checker' })
  if (config.type === 'interactive') checks.push({ code: 'INTERACTOR_READY', passed: await sourceReady(config.interactor), section: 'judge', focus: 'configuration' })
  if (config.type === 'communication') checks.push({ code: 'MANAGER_READY', passed: await sourceReady(config.manager), section: 'judge', focus: 'configuration' })
  const current = await prisma.problemTestSetSlot.findUnique({ where: { problemId_slot: { problemId, slot: slotKind } }, select: { fencingToken: true, writerGateClosed: true } })
  checks.push({ code: 'DATA_UNCHANGED', passed: current?.fencingToken === slot.fencingToken && (expectedFencingToken === undefined || expectedFencingToken === slot.fencingToken), section: 'testdata' })
  checks.push({ code: 'WRITER_GATE_CLOSED', passed: !current?.writerGateClosed, section: 'testdata', focus: 'update' })
  const pending = Boolean(current?.writerGateClosed)
  return { ready: checks.every(item => item.passed) && !pending, pending, checks }
}

export async function getLocalJudgeReadiness(problemId: number, expectedFencingToken?: number) {
  return getSlotJudgeReadiness(problemId, 'STABLE', expectedFencingToken)
}
