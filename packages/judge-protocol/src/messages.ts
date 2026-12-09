/**
 * 评测系统类型定义
 * 兼容 Hydro OJ 的 ProblemConfigFile
 */

import type { JudgeDatasetReferenceInventory, JudgeDatasetReferenceSnapshot } from './references'
import type { JudgeHomeTaskReference, JudgeCapacityReport, JudgeCapacityQuote, JudgeCapacityReceipt } from './capacity'
import type { JudgeDatasetIdentity, JudgeDatasetManifest, JudgeDatasetReplicaInventoryEntry, JudgeDatasetSlot } from './dataset'
import { isSafeDatasetLogicalName } from './dataset'
import type { HomeInventoryPayload, HomeInventoryRequestPayload } from './inventory'

// ==================== 评测配置 ====================

export type ProblemType = 'default' | 'interactive' | 'objective' | 'submit_answer' | 'communication'
export type SubtaskType = 'min' | 'max' | 'sum'
export type MetricSource =
  | 'go-judge-cgroup'
  | 'local-unavailable'

export type TimeoutReason = 'cpu' | 'wall' | 'unknown' | null

export type JudgeResult =
  | 'Accepted'
  | 'Wrong Answer'
  | 'Time Limit Exceeded'
  | 'Memory Limit Exceeded'
  | 'Runtime Error'
  | 'Compilation Error'
  | 'Presentation Error'
  | 'Output Limit Exceeded'
  | 'System Error'
  | 'Skipped'          // 跳过的测试点（依赖失败或提前终止）
  | 'Judging'
  | 'Waiting'

export interface TestCaseConfig {
  input: string
  output: string
  /** Sample cases are executed for feedback and excluded from the scored set. */
  source?: 'official' | 'sample' | 'hack'
  time?: string      // "1s", "1000ms"
  memory?: string    // "256MB"
  outputLimit?: string | number
  output_limit?: string | number
  score?: number
  groupId?: string
  groupKind?: 'official' | 'hack_gate'
  groupScore?: number
  groupType?: SubtaskType
}

export interface TestGroupConfig {
  id?: string
  name?: string
  kind: 'official' | 'hack_gate'
  score?: number
  type?: SubtaskType
  cases?: TestCaseConfig[]
}

export interface SubtaskConfig {
  id?: number
  time?: string
  memory?: string
  score?: number
  type?: SubtaskType
  if?: number[]
  cases?: TestCaseConfig[]
  groups?: TestGroupConfig[]
}

export interface CompilableSource {
  language?: string
  lang?: string  // 前端传的简写形式，与 language 等价
  /** v2 远程任务使用已捕获源码快照，不在执行阶段下载程序资产。 */
  code?: string
  /** 仅 legacy_local 使用；v2 源码快照必须删除此字段，避免 file 优先于 code。 */
  file?: string
}

export type JudgeMode = 'acm' | 'oi'

export interface ProblemConfig {
  mode?: JudgeMode
  type?: ProblemType
  time?: string          // "1s", "1000ms"
  memory?: string        // "256MB"
  outputLimit?: string | number // "64MB" or bytes
  output_limit?: string | number
  /** @deprecated Legacy submission IO prefix; new tasks carry JudgeRequest.io. */
  filename?: string
  checker_type?: string  // 'default' | 'strict' | 'testlib' | 'lemon' | ...
  checker?: CompilableSource
  interactor?: CompilableSource
  manager?: CompilableSource
  subtasks?: SubtaskConfig[]
  cases?: TestCaseConfig[]
  /** 允许的编程语言列表 */
  langs?: string[]
  /** 通信题进程数 */
  num_processes?: number
  /** 忽略行末空格（默认 true） */
  ignore_trailing_space?: boolean
  /** 逻辑名到内容的快照，不是主服务文件路径。 */
  user_extra_files?: Record<string, string>
  /** 评测侧逻辑名到内容的快照，不是主服务文件路径。 */
  judge_extra_files?: Record<string, string>
}

/** 仅检查配置资产可移植性；测例 READY 不代表程序资产或题型执行能力已就绪。 */
export function isPortableReplicatedProblemConfig(value: unknown): boolean {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const config = value as Record<string, unknown>
  for (const kind of ['checker', 'interactor', 'manager']) {
    const program = config[kind]
    if (program === undefined) continue
    if (!program || typeof program !== 'object' || Array.isArray(program)) return false
    const source = program as Record<string, unknown>
    if (source.file !== undefined || typeof source.code !== 'string' || source.code.trim().length === 0) return false
    for (const language of [source.language, source.lang]) {
      if (language !== undefined && (typeof language !== 'string' || language.trim().length === 0)) return false
    }
    if (source.lang !== undefined && source.lang !== source.language) return false
  }
  if (config.type === 'interactive' && config.interactor === undefined) return false
  if (config.type === 'communication' && config.manager === undefined) return false
  if (typeof config.checker_type === 'string' && !['default', 'strict'].includes(config.checker_type) && config.checker === undefined) return false
  for (const kind of ['user_extra_files', 'judge_extra_files']) {
    const extra = config[kind]
    if (extra === undefined) continue
    if (!extra || typeof extra !== 'object' || Array.isArray(extra)) return false
    if (!Object.entries(extra).every(([name, content]) => isSafeDatasetLogicalName(name) && typeof content === 'string')) return false
  }
  return true
}

// ==================== 评测请求 ====================

export interface JudgeHomeBoundTask {
  home?: JudgeHomeTaskReference
  /** 服务器持久化的本次尝试墙钟截止时间，排队等待不计入。 */
  executionDeadlineAt?: number
}
export interface JudgeDatasetTaskReference extends JudgeHomeBoundTask {
  /** v2 远程模式必须携带，只能读取本地 READY 副本；任务执行阶段禁止下载。 */
  datasetManifestHash?: string
  /** READY 身份包含 problemId、slot 和 manifestHash，不以 hash 单独匹配。 */
  datasetSlot?: JudgeDatasetSlot
}

export interface JudgeRequest extends JudgeDatasetTaskReference {
  submissionId: string
  judgeRunId?: string
  judgeAttemptId?: string
  fencingToken?: string
  dispatchedAt?: number
  problemId: string
  code: string
  language: string
  config: ProblemConfig
  ioAdapterVersion?: number
  io?: { inputFile: string | null; outputFile: string | null }
  /** v1 legacy_local 使用；v2 远程模式忽略此路径，由 READY 副本解析。 */
  testdataPath: string
  /** @deprecated Use config instead */
  problemConfig?: ProblemConfig
}

export interface JudgeCaseResult {
  caseId: number
  subtaskId?: number
  groupId?: string
  groupKind?: 'official' | 'hack_gate'
  result: JudgeResult
  /** Backward compatible CPU time, ms */
  time: number
  cpuTime?: number
  wallTime?: number
  memory?: number | null    // KiB; null means unavailable
  score?: number
  timeoutReason?: TimeoutReason
  metricSource?: MetricSource
  message?: string
  /** Infrastructure failure: the task must be retried, never scored. */
  infrastructureError?: boolean
  outputFileMissing?: boolean
}

export interface SubtaskResult {
  id: number
  type: SubtaskType
  score: number
  cases: JudgeCaseResult[]
}

export interface JudgeTaskResult extends JudgeHomeBoundTask {
  submissionId: string
  judgeRunId?: string
  judgeAttemptId?: string
  fencingToken?: string
  phaseMetrics?: {
    dispatchMs?: number
    compileMs?: number
    runMs?: number
    judgeTotalMs?: number
  }
  result: JudgeResult
  time: number
  cpuTime?: number
  wallTime?: number
  memory?: number | null
  score: number
  cases: JudgeCaseResult[]
  subtasks?: SubtaskResult[]
  timeoutReason?: TimeoutReason
  metricSource?: MetricSource
  message?: string
  /** Close the Judge connection so the server immediately requeues the task. */
  retryable?: boolean
}

export interface HackJudgeRequest extends JudgeDatasetTaskReference {
  taskType: 'hack'
  hackAttemptId: string
  fencingToken: string
  problemId: string
  testdataPath: string
  config: ProblemConfig
  judgeConfigHash: string
  hackConfigRevision: number
  inputMode: 'data' | 'generator'
  inputData?: string
  generatorSource?: string
  generatorLanguage?: 'cpp14' | 'cpp17' | 'python3'
  generatorProtocol?: 'oj.generator/v1' | 'legacy-empty-stdin-v1'
  hackSource: string
  hackLanguage: string
  inputFilename?: string | null
  outputFilename?: string | null
  standardFileIo?: StandardProgramFileIo
  standardSource: string
  standardLanguage?: LocalJudgeLanguage
  validatorSource: string
  validatorLanguage?: 'cpp14' | 'cpp17' | 'python3'
  classifierSource?: string
  classifierLanguage?: 'cpp14' | 'cpp17' | 'python3'
  hackMode?: 'acm' | 'oi'
  testGraphRevision?: number
}

export interface HackJudgeTaskResult extends JudgeHomeBoundTask {
  hackAttemptId: string
  fencingToken: string
  outcome: 'accepted' | 'rejected' | 'system_error'
  failureStage?: 'input' | 'generator' | 'validator' | 'classifier' | 'standard' | 'checker' | 'baseline' | 'candidate'
  baselineResult?: JudgeResult
  baselineScore?: number
  candidateResult?: JudgeResult
  candidateScore?: number
  affectedSubtaskIds?: number[]
  message?: string
  inputData?: string
  outputData?: string
  inputSha256?: string
  outputSha256?: string
  /** Infrastructure failure: reconnect so the server requeues this Hack. */
  retryable?: boolean
}

export interface CrossStandard {
  versionId: string
  sourceSha256: string
  language: string
  source: string
  fileIo?: StandardProgramFileIo
  maxInputBytes: number
  timeLimitMs: number
}
export interface CrossStandardResult {
  versionId: string
  sourceSha256: string
  caseKey: string
  outcome: 'passed' | 'conflict' | 'out_of_domain'
  verdict?: string
}

export interface DataGenerationRequest extends JudgeHomeBoundTask {
  taskType: 'data_generation'
  jobId: string
  problemId: string
  fencingToken: string
  sourceMode: 'generator' | 'input'
  maxDataBytes?: number
  problemConfig: ProblemConfig
  knownInputSha256?: string[]
  generator?: { language: 'cpp14' | 'cpp17' | 'python3'; source: string; protocol?: 'legacy-args-v1' | 'json-stdin-v1' | 'oj.generator/v1' } | null
  standard: { language: LocalJudgeLanguage; source: string; fileIo?: StandardProgramFileIo }
  crossStandards?: CrossStandard[]
  validator: { language: 'cpp14' | 'cpp17' | 'python3'; source: string; protocol?: 'oj.validator/v1' }
  classifier?: { language: 'cpp14' | 'cpp17' | 'python3'; source: string; protocol?: 'oj.classifier/v1' } | null
  cases: Array<{ id: string; name: string; args: string[]; seed?: string | null; inputData?: string; profile?: string; params?: Record<string, unknown> }>
}

export interface DataGenerationResult extends JudgeHomeBoundTask {
  jobId: string
  fencingToken: string
  retryable?: boolean
  cases: Array<{ id: string; status: 'validated' | 'failed'; failureStage?: string; message?: string; inputData?: string; outputData?: string; generatorTimeMs?: number; validatorTimeMs?: number; standardTimeMs?: number; classificationStatus?: 'classified' | 'missing' | 'failed' | 'not_required'; classificationMessage?: string; affectedSubtaskIds?: number[]; crossStandards?: CrossStandardResult[] }>
}

export interface CandidateEvaluationRequest extends JudgeDatasetTaskReference {
  taskType: 'candidate_evaluation'
  runId: string
  candidateId: string
  problemId: string
  fencingToken: string
  stage: 'l1' | 'l2' | 'holdout'
  testdataPath: string
  problemConfig: ProblemConfig
  candidateInputBase64: string
  candidateOutputBase64: string
  maxExecutionCount: number
  maxCpuMilliseconds: number
  cases: Array<{ key: string; input: string; output: string }>
  samples: Array<{ sampleId: string; clusterId: string; weight: number; language: string; source: string; inputFilename?: string | null; outputFilename?: string | null }>
}

export interface CandidateEvaluationResult extends JudgeHomeBoundTask {
  runId: string
  candidateId: string
  fencingToken: string
  stage: 'l1' | 'l2' | 'holdout'
  retryable?: boolean
  executionCount: number
  cpuMilliseconds: number
  clusters: Array<{ clusterId: string; weight: number; killedCaseKeys: string[] }>
  unstableSampleIds: string[]
  message?: string
}

import type { JudgeProgramFixture, LocalJudgeLanguage, StandardProgramFileIo } from './programs'

export interface JudgeProgramVerificationRequest extends JudgeHomeBoundTask {
  taskType: 'judge_program_verification'
  jobId: string
  problemId: string
  programId: string
  versionId: string
  fixtureSetId: string
  fencingToken: string
  mode: 'compile' | 'preflight'
  kind: 'standard' | 'validator' | 'classifier' | 'generator'
  language: LocalJudgeLanguage
  protocol: 'oj.standard/v1' | 'oj.validator/v1' | 'oj.classifier/v1' | 'oj.generator/v1'
  source: string
  fixtures: JudgeProgramFixture[]
  knownSubtaskIds: number[]
  problemConfig: ProblemConfig
  integration?: {
    validator?: { language: 'cpp14' | 'cpp17' | 'python3'; source: string }
    standard?: { language: LocalJudgeLanguage; source: string; fileIo?: StandardProgramFileIo }
  }
  /** kind=standard 时使用。null 表示 stdin/stdout。 */
  standardFileIo?: StandardProgramFileIo
}

export type JudgeProgramVerificationOutcome = 'success' | 'user_error' | 'program_error' | 'infrastructure_error'
export type JudgeProgramVerificationStage = 'compile' | 'protocol' | 'fixture' | 'integration'

export interface JudgeProgramVerificationResult extends JudgeHomeBoundTask {
  jobId: string
  fencingToken: string
  outcome: JudgeProgramVerificationOutcome
  code: string
  stage: JudgeProgramVerificationStage
  message: string
  safeMessage: string
  retryable?: boolean
  report?: {
    fixtures: Array<{
      name: string
      passed: boolean
      message: string
      timeMs: number
      memoryKb: number
      stdoutPreview?: string
      stderrPreview?: string
    }>
    warnings: string[]
    coveredSubtaskIds?: number[]
  }
}

export interface QualityVerificationStandardCaseResult {
  caseId: number
  subtaskId?: number
  inputName?: string
  outputName?: string
  result: string
  timeMs: number
  memoryKb?: number | null
  score?: number
  message?: string
  outputFileMissing?: boolean
}

export interface QualityVerificationCompileReport {
  standard?: 'passed' | 'failed' | 'skipped'
  validator?: 'passed' | 'failed' | 'skipped'
  classifier?: 'passed' | 'failed' | 'skipped'
  checker?: 'passed' | 'failed' | 'skipped'
  message?: string
}

export interface QualityEvaluationVerificationRequest extends JudgeDatasetTaskReference {
  hackVerification?: { validInput: string; invalidInput: string; wrongSource: string; wrongLanguage: string; configRevision: number }
  crossStandards?: CrossStandard[]
  taskType: 'quality_evaluation_verification'
  checkMode?: 'basic' | 'advanced'
  probeLanguage?: string
  jobId: string
  problemId: string
  fencingToken: string
  testdataPath: string
  problemConfig: ProblemConfig
  standard?: { language: string; source: string; fileIo?: StandardProgramFileIo } | null
  validator?: { language: string; source: string } | null
  classifier?: { language: string; source: string } | null
  knownSubtaskIds: number[]
  cases: Array<{ key: string; input: string; output: string; expectedSubtaskIds: number[]; source?: 'sample' | 'official' }>
}

export interface QualityEvaluationVerificationResult extends JudgeHomeBoundTask {
  jobId: string
  fencingToken: string
  retryable?: boolean
  report?: {
    hackVerification?: { passed: boolean; correctPreserved: boolean; wrongKilled: boolean; invalidRejected: boolean }
    crossStandards?: CrossStandardResult[]
    compile?: QualityVerificationCompileReport
    outcome: 'passed' | 'not_ready' | 'critical'
    standard: { passed: boolean; skipped?: boolean; verdict: string; score: number; message?: string; cases?: QualityVerificationStandardCaseResult[] }
    validator: { passed: number; failed: number; skipped?: boolean }
    classifier: { passed: number; failed: number; required: boolean; skipped?: number }
    checker: { passed: boolean; message?: string }
    cases: Array<{
      key: string
      inputName?: string
      outputName?: string
      readable?: boolean
      validatorPassed: boolean | null
      validatorMessage?: string
      classifierPassed: boolean | null
      classifierMessage?: string
      code?: string
    }>
  }
}

export type JudgeExecutionTaskType = 'submission' | 'hack' | 'data_generation' | 'candidate_evaluation' | 'judge_program_verification' | 'quality_evaluation_verification'

export interface JudgeTaskProgress extends JudgeHomeBoundTask {
  taskType: JudgeExecutionTaskType
  taskId: string
  judgeAttemptId?: string
  fencingToken: string
  sequence: number
}
export interface JudgeTaskProgressAck {
  taskType: JudgeExecutionTaskType
  taskId: string
  fencingToken: string
  sequence: number
  accepted: boolean
}
export const JUDGE_TASK_PROGRESS_CAPABILITY = 'task_progress_v1'
export const JUDGE_RESULT_PERSISTED_ACK_CAPABILITY = 'result_persisted_ack_v1'

/** Main 确认原领取的结果已写入业务数据库后，向同一认证连接发送。 */
export interface JudgeResultPersistedAck extends Omit<JudgeTaskProgress, 'sequence'> {
  connectionId: string
  processBootId: string
}

const RESULT_TASK_TYPES: readonly JudgeExecutionTaskType[] = [
  'submission', 'hack', 'data_generation', 'candidate_evaluation',
  'judge_program_verification', 'quality_evaluation_verification',
]
const nonempty = (value: unknown): value is string => typeof value === 'string' && value.length > 0 && value.length <= 128
export function isJudgeResultPersistedAck(value: unknown): value is JudgeResultPersistedAck {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const item = value as Record<string, unknown>
  if (!RESULT_TASK_TYPES.includes(item.taskType as JudgeExecutionTaskType)
    || !nonempty(item.taskId) || !nonempty(item.fencingToken)
    || !nonempty(item.connectionId) || !nonempty(item.processBootId)
    || (item.judgeAttemptId !== undefined && !nonempty(item.judgeAttemptId))
    || (item.taskType === 'submission' && !nonempty(item.judgeAttemptId))) return false
  if (item.home === undefined) return true
  if (!item.home || typeof item.home !== 'object' || Array.isArray(item.home)) return false
  const home = item.home as Record<string, unknown>
  return ['homeJudgeId', 'homeEpoch', 'connectionId', 'processBootId', 'dataVolumeId']
    .every(key => nonempty(home[key]))
}

// ==================== WebSocket 消息 ====================

export interface WSMessage {
  type: 'task_progress' | 'task_progress_ack' | 'result_persisted_ack' | 'capacity_report' | 'capacity_report_ack' | 'capacity_quote_request' | 'capacity_quote' | 'capacity_receipt' | 'capacity_receipt_ack' | 'dataset_reference_snapshot' | 'register' | 'registered' | 'start' | 'started' | 'config' | 'judge' | 'result' | 'hack' | 'hack_result' | 'data_generation' | 'data_generation_result' | 'candidate_evaluation' | 'candidate_evaluation_result' | 'judge_program_verification' | 'judge_program_verification_result' | 'quality_evaluation_verification' | 'quality_evaluation_verification_result' | 'dataset_sync_plan' | 'dataset_sync_status' | 'dataset_inventory' | 'dataset_inventory_request' | 'home_inventory' | 'home_inventory_request' | 'dataset_replica_report' | 'dataset_replica_control' | 'ping' | 'pong' | 'auth' | 'auth_success' | 'error'
  payload: any
}

export interface RegisterMessage {
  type: 'register'
  payload: {
    judgeId: string
    judgeVersion: string
    /** 启动时读取的受信运行制品身份，不能从可变 current 指针推断。 */
    releaseId?: string
    processBootId?: string
    protocolVersion: number
    capabilities: string[]
    languages: string[]
  }
}

export interface StartMessage {
  type: 'start'
  payload: {
    judgeId: string
    concurrency: number
  }
}

export interface ConfigMessage {
  type: 'config'
  payload: {
    concurrency: number
  }
}

export interface JudgeMessage {
  type: 'judge'
  payload: JudgeRequest
}

export interface ResultMessage {
  type: 'result'
  payload: JudgeTaskResult
}

export interface HackMessage {
  type: 'hack'
  payload: HackJudgeRequest
}

export interface HackResultMessage {
  type: 'hack_result'
  payload: HackJudgeTaskResult
}

export interface DataGenerationMessage { type: 'data_generation'; payload: DataGenerationRequest }
export interface DataGenerationResultMessage { type: 'data_generation_result'; payload: DataGenerationResult }
export interface CandidateEvaluationMessage { type: 'candidate_evaluation'; payload: CandidateEvaluationRequest }
export interface CandidateEvaluationResultMessage { type: 'candidate_evaluation_result'; payload: CandidateEvaluationResult }
export interface JudgeProgramVerificationMessage { type: 'judge_program_verification'; payload: JudgeProgramVerificationRequest }
export interface JudgeProgramVerificationResultMessage { type: 'judge_program_verification_result'; payload: JudgeProgramVerificationResult }
export interface QualityEvaluationVerificationMessage { type: 'quality_evaluation_verification'; payload: QualityEvaluationVerificationRequest }
export interface QualityEvaluationVerificationResultMessage { type: 'quality_evaluation_verification_result'; payload: QualityEvaluationVerificationResult }

export interface DatasetSyncPlanMessage {
  type: 'dataset_sync_plan'
  payload: {
    replicaId: string
    problemId: string
    slot: JudgeDatasetSlot
    manifest: JudgeDatasetManifest
    home?: JudgeHomeTaskReference
    reservationToken?: string
    reservedPeakBytes?: string
    operationId?: string
  }
}

export interface DatasetSyncStatusMessage {
  type: 'dataset_sync_status'
  payload: JudgeDatasetIdentity & {
    home?: JudgeHomeTaskReference
    replicaId: string
    status: 'syncing' | 'verifying' | 'ready' | 'failed' | 'corrupted'
    transferredBytes: number
    verifiedObjectCount: number
    errorCode?: string
    safeMessage?: string
  }
}

/** 认证并注册后发送完整库存；judgeId 由服务端会话绑定。 */
export interface DatasetInventoryMessage {
  type: 'dataset_inventory'
  payload: {
    replicas: JudgeDatasetReplicaInventoryEntry[]
    complete: true
    references?: JudgeDatasetReferenceInventory
  }
}

export interface DatasetInventoryRequestMessage {
  type: 'dataset_inventory_request'
  payload: Record<string, never>
}

/** Fixed Home 的逐文件物理库存；与 replica 级 dataset_inventory 分离。 */
export interface HomeInventoryRequestMessage {
  type: 'home_inventory_request'
  payload: HomeInventoryRequestPayload
}

export interface HomeInventoryMessage {
  type: 'home_inventory'
  payload: HomeInventoryPayload
}

export interface DatasetReplicaReportMessage {
  type: 'dataset_replica_report'
  payload: JudgeDatasetIdentity & {
    replicaId?: string
    status: 'missing' | 'corrupted'
    errorCode?: string
    safeMessage?: string
  }
}

/** 仅控制本地缓存保留状态，不修改业务槽、Writer fence 或任务租约。 */
export interface DatasetReplicaControlMessage {
  type: 'dataset_replica_control'
  payload: JudgeDatasetIdentity & {
    action: 'activate' | 'stale'
  }
}

export interface CapacityReportMessage { type: 'capacity_report'; payload: JudgeCapacityReport }
export interface CapacityQuoteRequestMessage { type: 'capacity_quote_request'; payload: { manifest: JudgeDatasetManifest; home: JudgeHomeTaskReference } }
export interface CapacityQuoteMessage { type: 'capacity_quote'; payload: JudgeCapacityQuote }
export interface CapacityReceiptMessage { type: 'capacity_receipt'; payload: JudgeCapacityReceipt }

export interface DatasetReferenceSnapshotMessage { type: 'dataset_reference_snapshot'; payload: JudgeDatasetReferenceSnapshot }

export type DatasetServerMessage = DatasetSyncPlanMessage | DatasetInventoryRequestMessage | HomeInventoryRequestMessage | DatasetReplicaControlMessage | DatasetReferenceSnapshotMessage
export type DatasetJudgeMessage = DatasetSyncStatusMessage | DatasetInventoryMessage | HomeInventoryMessage | DatasetReplicaReportMessage
