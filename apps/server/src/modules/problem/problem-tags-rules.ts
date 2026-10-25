import { createHash } from 'node:crypto'
export const automaticTagRuleVersion = 'statement-v3.1-conservative'
export function statementHash(value: string | null | undefined) { return createHash('sha256').update(value || '').digest('hex') }
export function canonicalTagJson(value: unknown): string {
  if (value instanceof Date) return JSON.stringify(value.toISOString())
  if (Array.isArray(value)) return '[' + value.map(canonicalTagJson).join(',') + ']'
  if (value && typeof value === 'object') return '{' + Object.entries(value).sort(([a], [b]) => a.localeCompare(b))
    .map(([key, item]) => JSON.stringify(key) + ':' + canonicalTagJson(item)).join(',') + '}'
  return JSON.stringify(value)
}

/** 只处理有明确任务动词的句子；输入格式、约束、样例和背景不能单独成为正式结论。 */
export function generateStatementTags(description: string | null | undefined) {
  const statement = description || ''
  const sentences: Array<{ text: string; start: number }> = []
  let excludedSection = false
  for (const line of statement.matchAll(/[^\n]+/g)) {
    const heading = line[0].match(/^\s*(?:#{1,6}\s*|【)([^】\n]+)/)
    if (heading) {
      excludedSection = /输入|输出格式|数据范围|限制|约束|样例|背景|input|constraint|sample|background/i.test(heading[1])
        && !/输出要求|任务|描述|description|task/i.test(heading[1])
      continue
    }
    if (excludedSection) continue
    for (const part of line[0].matchAll(/[^。！？!?\n]+[。！？!?]?/g)) {
      const text = part[0]
      if (/样例|例如|数据范围|保证.{0,20}(?:不超过|至多)|长度.{0,10}(?:最大|不超过|至多)|最大长度|最小长度|constraints?|for example|sample/i.test(text)) continue
      if (!/(?:求|输出|计算|统计|判断|构造|找到|寻找|请|需要|find|output|calculate|compute|count|determine|construct|maximize|minimize)/i.test(text)) continue
      sentences.push({ text, start: line.index! + part.index! })
    }
  }
  const rules: ReadonlyArray<readonly [string, RegExp]> = [
    ['Q.COUNT', /(?:方案数|有多少|统计.{0,25}(?:多少|个数|数量)|how many|number of ways|count.{0,30}(?:number|occurrences|ways))/i],
    ['Q.OPTIMIZE', /(?:(?:求|输出|找到|寻找|计算).{0,24}(?:最大(?:值|收益|利润|数量|和)|最小(?:值|成本|代价|费用|数量|距离|和)|(?:最大|最小)的.{1,12}(?:值|和|代价|成本)|(?:最多|最少)(?:有)?多少)|(?:maximize|minimize)\b|(?:find|output|compute|calculate).{0,35}\b(?:minimum|maximum)\s+(?:cost|value|sum|profit|distance|number)\b)/i],
    ['Q.CONSTRUCT', /(?:构造.{1,30}|construct (?:a|an|the)\b)/i],
    ['Q.DECIDE', /(?:判断.{0,20}是否|是否存在|determine whether|decide whether)/i],
    ['Q.COMPUTE', /(?:计算.{0,20}(?:和|值)|求.{0,12}之和|compute the (?:sum|value)|calculate the (?:sum|value))/i],
    ['S.STRING', /(?:(?:统计|查找|匹配|替换|删除|反转|拼接|比较|处理).{0,20}(?:字符|子串|字符串)|(?:字符串|子串).{0,25}(?:统计|匹配|出现|替换|反转|回文|比较)|(?:count|match|reverse|replace|compare).{0,30}(?:characters?|substrings?|strings?))/i],
    ['S.TREE', /(?:(?:树|树上|tree).{0,25}(?:路径|节点|结点|距离|子树|path|nodes?|distance)|(?:求|输出|计算|find).{0,20}(?:树|tree))/i],
    ['S.SEQUENCE', /(?:(?:序列|数组|排列).{0,25}(?:和|排序|子序列|区间|操作)|(?:求|输出|计算|find).{0,45}(?:sequence of|array of|permutation))/i],
    ['S.GRAPH', /(?:(?:有向图|无向图|图上|directed graph|undirected graph).{0,30}(?:路径|连通|距离|path|connect|distance)|(?:求|计算|find).{0,20}(?:图中|graph))/i],
  ]
  const result = new Map<string, { code: string; evidence: { statement: string; generation: { method: string; ruleVersion: string; ruleId: string; inputHash: string; start: number; end: number } } }>()
  const optimizePattern = rules.find(([code]) => code === 'Q.OPTIMIZE')![1]
  const countPattern = rules.find(([code]) => code === 'Q.COUNT')![1]
  for (const [code, pattern] of rules) {
    for (const sentence of sentences) {
      // 固定数学术语不是优化目标；其他明确目标仍可在别的句子命中。
      if (code === 'Q.OPTIMIZE' && /最大公约数|最小公倍数|greatest common divisor|least common multiple/i.test(sentence.text)) continue
      if (code === 'S.STRING' && /(?:字符串|strings?).{0,18}(?:编号|标识|姓名|名字|名称|identifier|name|id\b)/i.test(sentence.text)) continue
      // 数量的最优值不是方案计数；同一句的计数/优化任务不再重复降为一般计算。
      const optimize = optimizePattern.test(sentence.text) && !/最大公约数|最小公倍数|greatest common divisor|least common multiple/i.test(sentence.text)
      if (code === 'Q.COUNT' && /(?:最多|最少)(?:有)?多少|(?:maximum|minimum) number|how many.{0,30}(?:at most|at least|maximum|minimum)/i.test(sentence.text)) continue
      if (code === 'Q.COMPUTE' && (optimize || countPattern.test(sentence.text))) continue
      if (!pattern.test(sentence.text)) continue
      result.set(code, { code, evidence: { statement: sentence.text.trim(), generation: {
        method: 'rule_based', ruleVersion: automaticTagRuleVersion, ruleId: code, inputHash: statementHash(statement),
        start: sentence.start, end: sentence.start + sentence.text.length,
      } } })
      break
    }
  }
  return [...result.values()]
}
