import { unified } from 'unified'
import remarkParse from 'remark-parse'
import remarkStringify from 'remark-stringify'
import remarkGfm from 'remark-gfm'
import remarkMath from 'remark-math'
import remarkDirective from 'remark-directive'

const processor = unified()
  .use(remarkParse)
  .use(remarkGfm)
  .use(remarkMath)
  .use(remarkDirective)
  .use(remarkStringify, {
    bullet: '-',
    emphasis: '*',
    strong: '*',
    fences: true,
    listItemIndent: 'one',
    rule: '-',
    ruleRepetition: 3,
  })

function semanticTree(node) {
  if (Array.isArray(node)) return node.map(semanticTree)
  if (!node || typeof node !== 'object') return node
  return Object.fromEntries(Object.entries(node)
    .filter(([key]) => key !== 'position' && key !== 'spread')
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([key, value]) => [key, semanticTree(value)]))
}

function serialize(tree, source) {
  // 保留原公式的定界符与换行，避免通用序列化器改写 LaTeX。
  const preserveMath = node => source.slice(node.position.start.offset, node.position.end.offset)
  return processor().use(remarkStringify, {
    handlers: { inlineMath: preserveMath, math: preserveMath },
  }).stringify(tree)
}

export function formatProblemMarkdown(content) {
  if (typeof content !== 'string' || !content.trim()) return content
  const original = processor.parse(content)
  const formatted = serialize(original, content)
  const reparsed = processor.parse(formatted)
  if (JSON.stringify(semanticTree(original)) !== JSON.stringify(semanticTree(reparsed))) {
    throw new Error('格式化改变了 Markdown 内容结构，已阻止写入')
  }
  if (serialize(reparsed, formatted) !== formatted) {
    throw new Error('格式化结果不能稳定重跑，已阻止写入')
  }
  return formatted
}
