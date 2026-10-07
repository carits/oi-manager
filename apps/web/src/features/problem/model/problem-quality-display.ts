import type { BadgeVariant } from '@/components/ui/Badge'

export type QualityStatus = 'READY' | 'NOT_READY' | 'CRITICAL' | 'STALE'

export function effectiveQualityStatus(status: QualityStatus, isStale?: boolean): QualityStatus {
  return isStale ? 'STALE' : status
}

export function qualityStatusPresentation(status: QualityStatus, isStale?: boolean): { label: string; variant: BadgeVariant; description: string } {
  const effective = effectiveQualityStatus(status, isStale)
  if (effective === 'READY') return { label: '可用', variant: 'success', description: '数据质量检查已通过。' }
  if (effective === 'CRITICAL') return { label: '严重问题', variant: 'error', description: '发现影响评测正确性的严重问题。' }
  if (effective === 'STALE') return { label: '已过期', variant: 'warning', description: '评估依据已变化，需要重新进行质量检查。' }
  return { label: '未就绪', variant: 'warning', description: '当前缺少完成质量检查所需的评测配置或验证数据。' }
}

export function qualityJobPresentation(status: string): { label: string; variant: BadgeVariant } {
  if (status === 'SUCCEEDED') return { label: '已完成', variant: 'success' }
  if (status === 'FAILED') return { label: '失败', variant: 'error' }
  if (status === 'RUNNING') return { label: '评估中', variant: 'pending' }
  if (status === 'CANCELLED') return { label: '已取消', variant: 'neutral' }
  return { label: '排队中', variant: 'pending' }
}

export function displayScore(score: number | null | undefined) {
  return score == null ? '—' : String(score)
}

const QUALITY_ISSUES: Record<string, string> = {
  VALIDATOR_REJECTED_CANONICAL_INPUT: '输入校验拒绝了现有测试点，请核对约束和测试输入。',
  CLASSIFIER_SUBTASK_MISMATCH: '子任务判定与分组安排不一致，请核对分类程序和分组。',
  STANDARD_CHECKER_SELF_TEST_FAILED: '标准答案程序未通过全量自检，请检查答案生成与答案比较规则。',
  CHECKER_NEGATIVE_PROBE_ACCEPTED: '答案检查程序接受了确定错误的输出，需要先修复检查规则。',
  TEST_SET_SLOT_INTEGRITY_MISMATCH: '评测数据与本次检查依据不一致，请重新捕获并检查。',
  TESTDATA_OBJECT_HASH_MISMATCH: '测试文件内容不完整，请核对并重新上传对应文件。',
  TESTDATA_OBJECT_MISSING: '检查所需测试文件不可读取，请核对文件是否仍存在。',
  CONFIRMED_CRITICAL_INCIDENT: '本次数据存在已确认的严重质量问题，需要先处理。',
  CLASSIFIER_NOT_ACTIVE: '子任务判定程序尚未启用，无法完成分组一致性检查。',
  FEATURE_SCHEMA_EMPTY: '尚未配置数据特征，覆盖情况的证据不足。',
  HOLDOUT_EMPTY: '尚无独立错误样本，区分能力结论的可信度受限。',
  SOLUTION_PROFILE_EMPTY: '尚未配置参考解法，无法验证不同解法的预期得分。',
  SOLUTION_PROFILE_EVIDENCE_INCOMPLETE: '部分参考解法尚无本次数据上的最终结果。',
  STABILITY_SAMPLE_LOW: '重复运行样本不足，稳定性结论的可信度受限。',
  CHECKER_ASSET_MISSING: '答案检查程序文件不可读取，请重新配置。',
  CHECKER_ASSET_HASH_MISMATCH: '答案检查程序与检查依据不一致，请重新捕获。',
}
export function qualityIssueMessage(code: string) {
  return QUALITY_ISSUES[code] || '本项检查尚未通过，请核对评测程序与测试数据。'
}
export function qualityIssueTarget(code: string): { section: 'judge' | 'testdata' | 'publish'; focus?: string } | null {
  const targets: Record<string, { section: 'judge' | 'testdata' | 'publish'; focus?: string }> = {
    VALIDATOR_REJECTED_CANONICAL_INPUT: { section: 'judge', focus: 'validator' },
    CLASSIFIER_SUBTASK_MISMATCH: { section: 'testdata', focus: 'groups' },
    STANDARD_CHECKER_SELF_TEST_FAILED: { section: 'judge', focus: 'standard' },
    CHECKER_NEGATIVE_PROBE_ACCEPTED: { section: 'judge', focus: 'checker' },
    TEST_SET_SLOT_INTEGRITY_MISMATCH: { section: 'publish', focus: 'promotion' },
    TESTDATA_OBJECT_HASH_MISMATCH: { section: 'testdata', focus: 'import' },
    TESTDATA_OBJECT_MISSING: { section: 'testdata', focus: 'import' },
    CLASSIFIER_NOT_ACTIVE: { section: 'judge', focus: 'classifier' },
    CHECKER_ASSET_MISSING: { section: 'judge', focus: 'checker' },
    CHECKER_ASSET_HASH_MISMATCH: { section: 'publish', focus: 'promotion' },
  }
  return targets[code] || null
}
