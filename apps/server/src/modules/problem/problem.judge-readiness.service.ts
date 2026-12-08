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

export type BasicReadinessItem = {
  code: 'STATEMENT_READY' | 'CONFIG_VALID' | 'SCORING_VALID' | 'TESTDATA_COMPLETE' | 'CHECKER_READY'
  name: string
  passed: boolean
  pending?: boolean
  purpose: string
  section: 'content' | 'judge' | 'testdata'
  focus?: string
  actionLabel: string
  failureReason: string | null
}

/**
 * 基础评测准入检查（与 Hack 高级配置和平台题库发布解耦）：
 * 只保留直接决定题目能否正常提交与评测的 5 项配置条件（正式测试数据同时核验完整配对与文件可用性），
 * 隐藏 DATA_UNCHANGED 等内部一致性守卫，并将评测节点在线状态独立归为运行状态。
 */
export async function getBasicEvaluationReadiness(problemId: number) {
  const [readiness, problem, statementCount, stableSlot] = await Promise.all([
    getLocalJudgeReadiness(problemId),
    prisma.problem.findUnique({ where: { id: problemId }, select: { description: true, judgeConfig: true } }),
    prisma.problemStatement.count({
      where: { problemId, type: 'statement', isVisible: true, OR: [{ content: { not: '' } }, { fileUrl: { not: null } }] },
    }),
    prisma.problemTestSetSlot.findUnique({
      where: { problemId_slot: { problemId, slot: 'STABLE' } },
      include: { Cases: { select: { source: true } }, Groups: { include: { Cases: { select: { source: true } } } } },
    }),
  ])

  const byCode = new Map(readiness.checks.map(item => [item.code, item]))
  const singleHomeMode = process.env.JUDGE_DATA_MODE === 'single_home_local'
  const formalCases = stableSlot
    ? (stableSlot.mode === 'oi' ? stableSlot.Groups.flatMap(g => g.Cases) : stableSlot.Cases).filter(c => c.source !== 'sample')
    : []

  const statementPassed = statementCount > 0 || Boolean(problem?.description?.trim())

  const configMissing = byCode.get('CONFIG_REQUIRED') || byCode.get('CONFIG_NOT_APPLIED')
  const configValid = byCode.get('CONFIG_VALID')
  const interactor = byCode.get('INTERACTOR_READY')
  const manager = byCode.get('MANAGER_READY')
  const configPassed = !configMissing && Boolean(configValid?.passed)
    && (!interactor || interactor.passed)
    && (!manager || manager.passed)
  const configFailureReason = configMissing
    ? judgeReadinessBlockerMessage(configMissing)
    : !configValid?.passed
      ? '时间、空间限制或评测方式配置无效，请重新应用'
      : interactor && !interactor.passed
        ? '交互题尚未配置可用的交互程序'
        : manager && !manager.passed
          ? '通信题尚未配置可用的通信管理程序'
          : null

  const scoring = byCode.get('SCORING_VALID')
  const scoringPassed = Boolean(scoring?.passed)
  const scoringFailureReason = scoringPassed
    ? null
    : configMissing
      ? '请先保存并应用评测规则'
      : stableSlot?.mode === 'oi'
        ? 'OI 子任务分组未完成或总分不等于 100'
        : '评分规则或测试点安排尚未完成'

  const testdataCompleteCheck = byCode.get('TESTDATA_COMPLETE')
  const hasFormalTestdata = singleHomeMode
    ? Boolean(testdataCompleteCheck?.passed)
    : formalCases.length > 0
  const testdataFailureReason = hasFormalTestdata
    ? null
    : configMissing
      ? '请先应用评测规则并上传正式测试数据'
      : '尚未配置完整的正式输入与输出数据（仅有样例不能计分）'

  const checker = byCode.get('CHECKER_READY')
  const checkerPassed = Boolean(checker?.passed)
  const checkerFailureReason = checkerPassed
    ? null
    : configMissing
      ? '请先应用评测规则'
      : '自定义答案检查程序（Checker）尚未就绪'

  const writerReady = byCode.get('WRITER_GATE_CLOSED')?.passed ?? true
  const judgeNodeCheck = byCode.get('JUDGE_HOME_CONNECTED')
  const judgeNodeOnline = singleHomeMode && judgeNodeCheck ? judgeNodeCheck.passed : null

  let availabilityPassed = false
  let availabilityFailureReason: string | null = null
  if (readiness.pending) {
    availabilityPassed = false
    availabilityFailureReason = '测试数据正在安全写入或同步，完成后请重新检查'
  } else if (configMissing) {
    availabilityPassed = false
    availabilityFailureReason = '尚未应用评测配置，暂无法核验数据可用性'
  } else if (!hasFormalTestdata) {
    availabilityPassed = false
    availabilityFailureReason = '尚无正式测试数据可供评测系统读取'
  } else if (singleHomeMode) {
    const capabilityOk = byCode.get('JUDGE_HOME_CAPABILITY')?.passed ?? true
    const homeReadyOk = byCode.get('TESTDATA_HOME_READY')?.passed ?? false
    const inventoryOk = byCode.get('TESTDATA_INVENTORY_COVERAGE')?.passed ?? true
    // 若仅因评测节点临时离线导致 homeReady 为 false，归入运行状态提示，不将其判成数据文件损坏。
    const onlyNodeOffline = judgeNodeOnline === false && capabilityOk && inventoryOk && writerReady
    availabilityPassed = onlyNodeOffline || (capabilityOk && homeReadyOk && inventoryOk && writerReady)
    availabilityFailureReason = availabilityPassed
      ? null
      : !capabilityOk
        ? '固定评测节点不支持库存核验能力，请升级评测节点'
        : !inventoryOk
          ? '固定评测机库存未覆盖本题正在使用的正式数据'
          : !writerReady
            ? '测试数据正在更新中，请稍后重试'
            : '固定评测机尚未完成正式数据核验'
  } else {
    availabilityPassed = Boolean(testdataCompleteCheck?.passed) && writerReady
    availabilityFailureReason = availabilityPassed
      ? null
      : !writerReady
        ? '测试数据正在更新中，请稍后重试'
        : '部分正式测试数据文件缺失、不可读或校验不一致'
  }

  const testdataPassed = hasFormalTestdata && availabilityPassed
  const mergedTestdataFailureReason = testdataPassed
    ? null
    : readiness.pending
      ? availabilityFailureReason
      : !hasFormalTestdata
        ? testdataFailureReason
        : availabilityFailureReason

  const checks: BasicReadinessItem[] = [
    {
      code: 'STATEMENT_READY',
      name: '题目内容',
      passed: statementPassed,
      purpose: '确认题面内容已填写且对学生可见。',
      section: 'content',
      focus: 'statement',
      actionLabel: '编辑题面',
      failureReason: statementPassed ? null : '尚未填写可见题面内容',
    },
    {
      code: 'CONFIG_VALID',
      name: '评测规则',
      passed: configPassed,
      purpose: '确认时间限制、空间限制与评测方式已保存并应用。',
      section: 'judge',
      focus: 'configuration',
      actionLabel: '修改评测规则',
      failureReason: configFailureReason,
    },
    {
      code: 'SCORING_VALID',
      name: '评分与分组',
      passed: scoringPassed,
      purpose: '确认测试点、子任务分组与分值规则合法。',
      section: 'testdata',
      focus: stableSlot?.mode === 'oi' ? 'groups' : 'import',
      actionLabel: '修改评分规则',
      failureReason: scoringFailureReason,
    },
    {
      code: 'TESTDATA_COMPLETE',
      name: '正式测试数据',
      passed: testdataPassed,
      pending: readiness.pending,
      purpose: '确认已上传完整的正式输入与输出数据，且文件真实存在并可被评测系统读取。',
      section: 'testdata',
      focus: 'import',
      actionLabel: '管理测试数据',
      failureReason: mergedTestdataFailureReason,
    },
    {
      code: 'CHECKER_READY',
      name: '答案检查方式',
      passed: checkerPassed,
      purpose: '确认默认比较器或自定义 Checker 可用。',
      section: 'judge',
      focus: 'checker',
      actionLabel: '配置检查程序',
      failureReason: checkerFailureReason,
    },
  ]

  const basicReady = !readiness.pending && checks.every(item => item.passed)
  const runtimeMessage = readiness.pending
    ? '测试数据正在安全切换，完成后即可恢复评测。'
    : judgeNodeOnline === false
      ? '固定评测节点当前离线，恢复在线后即可正常接收提交；这不代表题目配置错误。'
      : null

  return {
    basicReady,
    pending: readiness.pending,
    checks,
    rawReadiness: readiness,
    runtimeStatus: {
      judgeNodeOnline,
      pending: readiness.pending,
      message: runtimeMessage,
    },
  }
}
