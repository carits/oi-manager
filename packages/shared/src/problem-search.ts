import { getOjPlatform } from './oj-platforms'

export interface ProblemSearchInput {
  /** 用户输入的规范化文本，保留原始大小写供标题查询使用。 */
  text: string
  /** 带平台前缀时解析出的规范平台。 */
  platform: string | null
  /** 题号部分；没有前缀时等于完整输入。 */
  problemId: string
  qualified: boolean
}

/** 统一题库搜索输入中的半角/全角空格，避免前后端解析不一致。 */
export function normalizeProblemSearchText(value: string): string {
  return value.replace(/\u3000/g, ' ').replace(/\s+/g, ' ').trim()
}

function resolvePlatformPrefix(prefix: string): string | null {
  const normalized = prefix.replace(/\s*平台$/i, '').trim()
  return getOjPlatform(prefix)?.key || getOjPlatform(normalized)?.key || null
}

/**
 * 解析题库搜索框中的可选平台前缀。
 * 支持 `平台:题号`、`平台 题号` 和 `平台 题号`（平台显示名含“平台”时）。
 */
export function parseProblemSearchInput(value: string | null | undefined): ProblemSearchInput | null {
  if (typeof value !== 'string') return null
  const text = normalizeProblemSearchText(value)
  if (!text) return null

  const colon = text.indexOf(':')
  if (colon > 0) {
    const platform = resolvePlatformPrefix(text.slice(0, colon))
    const problemId = text.slice(colon + 1).trim()
    if (platform && problemId) return { text, platform, problemId, qualified: true }
  }

  const parts = text.split(' ')
  for (let index = parts.length - 1; index > 0; index -= 1) {
    const platform = resolvePlatformPrefix(parts.slice(0, index).join(' '))
    const problemId = parts.slice(index).join(' ').trim()
    if (platform && problemId) return { text, platform, problemId, qualified: true }
  }

  return { text, platform: null, problemId: text, qualified: false }
}
