import { load } from 'js-yaml'
import { prisma } from '../../../prisma'
import { registeredJudgeLanguages } from './judge-data-replica.service'

export type JudgeLanguageReason = 'configuration_invalid' | 'no_common_language' | 'judge_unavailable' | null

export type JudgeLanguageResolution = {
  languages: string[]
  defaultLanguage: string | null
  reason: JudgeLanguageReason
}

const LANGUAGE_PATTERN = /^[a-zA-Z0-9_+.-]{1,30}$/

/** 本地版本的语言设置优先，外部 OJ 语言对象是独立元数据。 */
export function localJudgeLanguagePolicy(judgeConfig: unknown, legacy: string | null | undefined): string | null {
  try {
    const config: unknown = typeof judgeConfig === 'string' ? load(judgeConfig) : judgeConfig
    if (config && typeof config === 'object' && 'langs' in config) {
      if (Array.isArray(config.langs) && config.langs.length === 0) return null
      return JSON.stringify(config.langs) ?? 'null'
    }
    if (legacy == null) return null
    const previous: unknown = JSON.parse(legacy)
    if (Array.isArray(previous) && previous.length > 0 && previous.every(value =>
      value && typeof value === 'object' && typeof value.id === 'string' && typeof value.name === 'string'
    )) return null
    return legacy
  } catch {
    return 'null'
  }
}

/**
 * Resolve the intersection of a problem's language policy and the currently
 * authenticated Judge connections. This is intentionally activity-agnostic:
 * the caller chooses the dataset slot so practice, assignments, training and
 * contests cannot drift into four slightly different language gates.
 */
export async function resolveJudgeLanguages(
  problemId: number,
  allowedLanguages: string | null | undefined,
  slot: 'STABLE' | 'EVOLVING' = 'STABLE',
  judgeConfig?: string | null,
): Promise<JudgeLanguageResolution> {
  let allowed: string[] | null = null
  const policy = localJudgeLanguagePolicy(judgeConfig, allowedLanguages)
  if (policy !== null) {
    try {
      const parsed: unknown = JSON.parse(policy)
      if (!Array.isArray(parsed) || !parsed.every(value => typeof value === 'string' && LANGUAGE_PATTERN.test(value))) throw new Error()
      allowed = [...new Set(parsed)]
    } catch {
      return { languages: [], defaultLanguage: null, reason: 'configuration_invalid' }
    }
  }

  const homeBound = process.env.JUDGE_HOME_MODE === 'strict'
    || process.env.JUDGE_FIXED_HOME_MODE === 'strict'
    || process.env.JUDGE_TASK_ADMISSION_MODE === 'enforce'
    || process.env.JUDGE_DATA_MODE === 'single_home_local'
  const now = new Date()
  const nodes = await prisma.judgeNode.findMany({
    where: {
      enabled: true,
      connected: true,
      draining: false,
      connectionId: { not: null },
      lastSeenAt: { gte: new Date(now.getTime() - 60_000), lte: now },
      ...(slot === 'STABLE' ? { allowStable: true } : { allowEvolving: true }),
      ...(homeBound ? { Homes: { some: { problemId } } } : {}),
    },
    select: { judgeId: true, connectionId: true, processBootId: true },
  })
  const supported = new Set(nodes.flatMap(node => registeredJudgeLanguages(node.judgeId, node.connectionId, node.processBootId) || []))
  const languages = [...supported]
    .filter(value => LANGUAGE_PATTERN.test(value) && (!allowed || allowed.includes(value)))
    .sort()
  return {
    languages,
    defaultLanguage: languages.includes('cpp17') ? 'cpp17' : languages[0] || null,
    reason: languages.length ? null : supported.size ? 'no_common_language' : 'judge_unavailable',
  }
}

export function languageGateError(resolution: JudgeLanguageResolution, language: string) {
  if (resolution.reason === 'configuration_invalid') return { code: 'LANGUAGE_CONFIGURATION_INVALID', message: '题目允许的编程语言配置无效' }
  if (!resolution.languages.length) {
    return resolution.reason === 'judge_unavailable'
      ? { code: 'JUDGE_UNAVAILABLE', message: '当前没有可用的评测节点，请稍后重试' }
      : { code: 'LANGUAGE_UNSUPPORTED', message: '当前评测节点没有与题目配置匹配的编程语言' }
  }
  return { code: 'LANGUAGE_UNSUPPORTED', message: `当前不支持使用 ${language} 提交，可用语言：${resolution.languages.join('、')}` }
}

export async function assertJudgeLanguage(
  problemId: number,
  allowedLanguages: string | null | undefined,
  language: string,
  slot: 'STABLE' | 'EVOLVING' = 'STABLE',
  judgeConfig?: string | null,
) {
  const resolution = await resolveJudgeLanguages(problemId, allowedLanguages, slot, judgeConfig)
  if (!resolution.languages.includes(language)) {
    const error = languageGateError(resolution, language)
    return { ok: false as const, resolution, ...error }
  }
  return { ok: true as const, resolution }
}
