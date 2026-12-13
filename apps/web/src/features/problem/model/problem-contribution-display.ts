export type LifecycleTone = 'success' | 'warning' | 'error' | 'pending' | 'neutral'

export type CandidateUsageKind = 'formal' | 'evolving' | 'retired' | 'not_adopted' | 'unknown'

const STAGE_LABELS: Record<string, string> = {
  received: '已接收',
  generator_compile: '生成程序编译',
  generator_determinism: '确定性检查',
  validator: '输入合法性检查',
  standard: '标准答案生成',
  checker: '答案检查',
  deduplication: '重复检测',
  classification: '子任务分组',
  value_evaluation: '质量与价值评估',
  awaiting_classifier: '等待子任务分组',
  awaiting_corpus: '等待质量评估样本',
  awaiting_evaluator: '待质量评估',
  awaiting_evaluation_budget: '等待评估队列',
  queued_l1: '质量评估排队中',
  queued_l2: '深入评估排队中',
  queued_holdout: '质量复核排队中',
  evaluated: '质量评估完成',
  observed_limited: '技术有效，观察阶段暂未自动采用',
  no_marginal_value: '数据有效，但未达到采用要求',
  technical_validated: '待质量评估',
  technical_hack_evidence: '反例有效，待质量评估',
  bootstrap_ready: '待正式采用',
  candidate_pool: '已进入候选数据池',
  selector_promoting: '等待正式数据更新',
  selector_not_selected: '未被采用',
  waiting_replacement: '等待正式数据更新',
  promoted: '等待正式数据更新',
  formal_adopted: '已正式采用',
  base_revision_stale: '已过期',
  evaluation_projection_invalid: '系统异常',
  evaluation_system_error: '系统异常',
  blob_persist_failed: '系统异常',
  canonical_duplicate: '重复数据',
  cancelled: '已取消',
  completed: '技术检查通过',
  failed: '检查失败',
  input: '输入合法性检查',
  generator: '生成程序运行',
}

export function contributionStageLabel(stage?: string | null): string {
  if (!stage) return '处理阶段待确认'
  return STAGE_LABELS[stage] || '处理状态待确认'
}

/**
 * 统一候选数据 12 类业务生命周期表达，严格区分：
 * - 技术有效 / 待评估
 * - 已进入增强集等待正式数据更新（EVOLVING）
 * - 已正式采用（STABLE）
 * - 未被采用（有效但价值不足） / 重复数据 / 检查失败 / 系统异常 / 已过期
 */
export function candidateLifecyclePresentation(
  status?: string | null,
  stage?: string | null,
  usage?: CandidateUsageKind | string | null,
): { label: string; detail: string; tone: LifecycleTone } {
  const normalized = status?.toUpperCase() || ''
  const stageText = contributionStageLabel(stage)
  const systemErrorStages = new Set([
    'evaluation_projection_invalid',
    'evaluation_system_error',
    'blob_persist_failed',
  ])

  if (usage === 'formal') {
    return { label: '已正式采用', detail: '已进入正式评测数据', tone: 'success' }
  }
  if (usage === 'retired') {
    return { label: '曾采用（已更替）', detail: '历史版本曾采用，当前正式数据已更替', tone: 'neutral' }
  }
  if (normalized === 'PROMOTED') {
    return { label: '等待更新', detail: '已通过评估进入增强集，正在等待正式数据更新', tone: 'pending' }
  }
  if (normalized === 'WAITING_REPLACEMENT') {
    return { label: '待正式采用', detail: '达到采用条件，正在等待正式数据更新', tone: 'pending' }
  }
  if (normalized === 'ELIGIBLE') {
    return { label: '待质量评估', detail: '技术检查通过，等待评估数据价值', tone: 'pending' }
  }
  if (normalized === 'SELECTED' || normalized.startsWith('EVALUATING_')) {
    return { label: '质量评估中', detail: stageText, tone: 'pending' }
  }
  if (normalized === 'ELIGIBLE_NOT_SELECTED') {
    return { label: '未被采用', detail: '数据有效，但未达到本次采用要求', tone: 'warning' }
  }
  if (normalized === 'REDUNDANT' || stage === 'canonical_duplicate') {
    return { label: '重复数据', detail: '与已有评测数据重复', tone: 'neutral' }
  }
  if (normalized === 'STALE' || normalized === 'EXPIRED' || stage === 'base_revision_stale') {
    return { label: '已过期', detail: '原评测基准发生变化，需重新验证', tone: 'warning' }
  }
  if (stage && systemErrorStages.has(stage)) {
    return { label: '系统异常', detail: '系统未能完成处理，不记为贡献失败', tone: 'error' }
  }
  if (normalized === 'REJECTED') {
    return {
      label: stage === 'cancelled' ? '已取消' : '检查失败',
      detail: stage === 'cancelled' ? '任务已取消' : '提交的数据未通过必要检查',
      tone: 'error',
    }
  }
  if (normalized === 'FAILED') {
    return { label: '系统异常', detail: '系统未能完成处理，可联系维护者重试', tone: 'error' }
  }
  if (normalized === 'UPLOADED') {
    return { label: '已接收', detail: '已收到提交', tone: 'pending' }
  }
  if (normalized === 'ADMITTED' || normalized === 'VALIDATING' || normalized === 'VALIDATED') {
    return {
      label: normalized === 'VALIDATED' ? '待质量评估' : '技术检查中',
      detail: stageText,
      tone: 'pending',
    }
  }
  return { label: status ? '状态待确认' : stageText, detail: stageText, tone: 'neutral' }
}

export function hackCanonicalPresentation(input: {
  technicalStatus: string
  canonicalStatus?: string | null
  candidateStatus?: string | null
  promotedGraphHash?: string | null
  usage?: CandidateUsageKind | null
}): { label: string; detail: string; tone: LifecycleTone } {
  if (input.technicalStatus !== 'accepted') {
    if (input.technicalStatus === 'rejected') {
      return { label: '反例无效', detail: '未能证明候选数据在原通过程序上触发新错误', tone: 'warning' }
    }
    if (input.technicalStatus === 'system_error') {
      return { label: '系统异常', detail: '评测服务异常，不算用户贡献失败', tone: 'error' }
    }
    if (input.technicalStatus === 'stale') {
      return { label: '已过期', detail: '题目评测配置发生变化，需重新验证', tone: 'warning' }
    }
    return { label: '技术检查中', detail: '正在执行双阶段 Hack 验证', tone: 'pending' }
  }

  if (input.usage === 'formal') {
    return { label: '已正式采用', detail: '反例有效，且已进入正式评测数据', tone: 'success' }
  }
  if (input.canonicalStatus === 'promoted') {
    return { label: '等待更新', detail: '反例有效，已进入增强集等待正式数据更新', tone: 'pending' }
  }
  if (input.canonicalStatus === 'redundant') {
    return { label: '重复数据', detail: '反例有效，但与现有数据重复', tone: 'neutral' }
  }
  if (input.canonicalStatus === 'rejected') {
    return { label: '未被采用', detail: '反例有效，但未达到正式采用要求', tone: 'warning' }
  }
  if (input.canonicalStatus === 'failed') {
    return { label: '系统异常', detail: '候选入库或评估异常，不算反例无效', tone: 'error' }
  }
  const candidate = candidateLifecyclePresentation(input.candidateStatus, undefined, input.usage)
  return {
    label: input.canonicalStatus === 'pending' ? `反例有效 · ${candidate.label}` : '反例有效 · 待质量评估',
    detail: candidate.detail,
    tone: input.canonicalStatus === 'pending' ? candidate.tone : 'pending',
  }
}

export type TimelineItem = { stage: string; label: string; state: 'done' | 'current' | 'pending' | 'failed' }

export function buildContributionTimeline(input: { sourceMode: string; status: string; stage?: string | null }): TimelineItem[] {
  const current = input.stage || ''
  const steps = input.sourceMode === 'generator'
    ? ['received', 'generator_compile', 'generator_determinism', 'validator', 'standard', 'deduplication', 'classification', 'value_evaluation', 'candidate_pool']
    : ['received', 'validator', 'standard', 'deduplication', 'classification', 'value_evaluation', 'candidate_pool']
  const aliases: Record<string, string> = {
    awaiting_classifier: 'classification',
    awaiting_corpus: 'value_evaluation',
    awaiting_evaluator: 'value_evaluation',
    awaiting_evaluation_budget: 'value_evaluation',
    queued_l1: 'value_evaluation',
    queued_l2: 'value_evaluation',
    queued_holdout: 'value_evaluation',
    evaluated: 'value_evaluation',
    observed_limited: 'value_evaluation',
    no_marginal_value: 'value_evaluation',
    selector_not_selected: 'candidate_pool',
    waiting_replacement: 'candidate_pool',
    technical_hack_evidence: 'candidate_pool',
    selector_promoting: 'candidate_pool',
    promoted: 'candidate_pool',
    formal_adopted: 'candidate_pool',
    completed: 'candidate_pool',
  }
  const normalized = aliases[current] ?? (steps.includes(current) ? current : 'unknown')
  const currentIndex = steps.indexOf(normalized)
  if (currentIndex < 0) {
    return [{ stage: 'unknown', label: contributionStageLabel(current), state: input.status === 'failed' ? 'failed' : 'current' }]
  }
  return steps.map((stage, index) => ({
    stage,
    label: contributionStageLabel(stage),
    state: input.status === 'failed' && index === currentIndex
      ? 'failed'
      : index < currentIndex
        ? 'done'
        : index === currentIndex
          ? 'current'
          : 'pending',
  }))
}
