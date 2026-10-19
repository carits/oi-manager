import * as cheerio from 'cheerio'
import { OjAdapter, OjProblem, OjFetchError, OjErrorCode } from './types'
import { convertHtmlToMarkdown, resolveRelativeUrls, unescapeHtml } from './html-utils'

const BASE_URL = 'https://ybt.ssoier.cn'

/** 一本通公开题面；只解析字符串，不执行源站脚本。 */
export class YbtAdapter implements OjAdapter {
  name = '信奥一本通'
  platform = 'ybt' as const
  rateLimitConfig = { requestsPerSecond: 0.5, jitterRange: [1, 3] as [number, number], maxRetries: 2 }

  isValidProblemId(problemId: string): boolean {
    return /^[1-9]\d{0,8}$/.test(problemId)
  }

  getProblemUrl(problemId: string): string {
    return `${BASE_URL}/problem_show.php?pid=${encodeURIComponent(problemId)}`
  }

  async fetch(problemId: string): Promise<OjProblem> {
    if (!this.isValidProblemId(problemId)) {
      throw new OjFetchError(OjErrorCode.INVALID_PROBLEM_ID, '一本通题号必须为正整数')
    }
    try {
      const url = this.getProblemUrl(problemId)
      const response = await fetch(url, {
        headers: { Accept: 'text/html', 'User-Agent': 'OI-Manager/1.0' },
        signal: AbortSignal.timeout(30000),
        redirect: 'error',
      })
      if (response.status === 404 || response.status === 403) {
        throw new OjFetchError(OjErrorCode.PROBLEM_NOT_FOUND, '一本通题目不存在或未公开')
      }
      if (response.status === 429) {
        throw new OjFetchError(OjErrorCode.RATE_LIMITED, '一本通请求过于频繁，请稍后重试')
      }
      if (!response.ok) throw new OjFetchError(OjErrorCode.SERVER_ERROR, '一本通暂时无法访问')
      return this.parseHtml(await response.text(), problemId, url)
    } catch (error) {
      if (error instanceof OjFetchError) throw error
      throw new OjFetchError(OjErrorCode.NETWORK_ERROR, '一本通题面获取失败，请稍后重试',
        error instanceof Error ? error : undefined)
    }
  }

  private parseHtml(html: string, problemId: string, url: string): OjProblem {
    if (Buffer.byteLength(html, 'utf8') > 2 * 1024 * 1024) {
      throw new OjFetchError(OjErrorCode.PARSE_ERROR, '一本通题面超过处理大小限制')
    }
    const $ = cheerio.load(html.replace(/\r+\n?/g, '\n'))
    const headings = $('h3')
    const titleHeading = headings.filter((_i, el) => $(el).text().trim().startsWith(`${problemId}：`)).first()
    const title = titleHeading.text().trim().slice(problemId.length + 1).trim()
    if (!title) throw new OjFetchError(OjErrorCode.PROBLEM_NOT_FOUND, '一本通题目不存在或未公开')

    const sections: string[] = []
    const found = new Set<string>()
    headings.each((_i, heading) => {
      const name = $(heading).text().trim().match(/^[【〖](.+)[】〗]$/)?.[1]
      if (!name || !['题目描述', '输入', '输出', '输入样例', '输出样例', '提示', '数据范围', '来源'].includes(name)) return
      const nodes = $(heading).nextUntil('h3')
      const parts: string[] = []
      nodes.each((_j, node) => {
        const element = $(node)
        if (element.is('script')) {
          // 源站参数为 JSON 字符串，拒绝表达式、函数和拼接，绝不执行脚本。
          const literal = element.html()?.trim().match(/^pshow\(\s*("(?:[^"\\]|\\[\s\S])*")\s*\);?$/)?.[1]
          if (!literal) return
          let value: unknown
          try { value = JSON.parse(literal) } catch {
            throw new OjFetchError(OjErrorCode.PARSE_ERROR, '一本通题面文本无法解析')
          }
          if (typeof value !== 'string') return
          const normalized = value.replace(/\r+\n?/g, '\n')
          const content = /<\/?(?:p|div|img|table|br|b|strong|em|pre|a)\b/i.test(normalized)
            ? convertHtmlToMarkdown(resolveRelativeUrls(normalized, url))
            : unescapeHtml(normalized)
          parts.push(content)
        } else {
          const samples = element.is('pre') ? element : element.find('pre')
          samples.each((_k, sample) => {
            parts.push('```text\n' + $(sample).text().replace(/\r+\n?/g, '\n').trim() + '\n```')
          })
        }
      })
      if (parts.some(part => part.trim())) {
        found.add(name)
        sections.push(`## ${name}\n\n${parts.join('\n\n')}`)
      }
    })
    if (!['题目描述', '输入', '输出'].every(name => found.has(name))) {
      throw new OjFetchError(OjErrorCode.PARSE_ERROR, '一本通题面不完整，可能需要源站权限')
    }
    const bodyText = titleHeading.closest('table').text()
    const time = bodyText.match(/时间限制\s*[:：]\s*(\d+)\s*ms/i)
    const memory = bodyText.match(/内存限制\s*[:：]\s*(\d+)\s*(KB|MB)/i)
    if (!time || !memory) throw new OjFetchError(OjErrorCode.PARSE_ERROR, '一本通评测限制无法解析')
    const description = sections.join('\n\n')
    return {
      title, description,
      timeLimit: Number(time[1]),
      memoryLimit: Number(memory[1]) / (memory[2].toUpperCase() === 'KB' ? 1024 : 1),
      source: { platform: this.platform, problemId, url },
      statements: [{ type: 'statement', format: 'markdown', language: 'zh', content: description, isVisible: true }],
    }
  }
}
