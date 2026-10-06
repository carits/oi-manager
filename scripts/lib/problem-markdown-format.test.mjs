import assert from 'node:assert/strict'
import { test } from 'node:test'
import { formatProblemMarkdown } from './problem-markdown-format.mjs'

test('统一标题、列表和换行，正文顺序保持不变', () => {
  const output = formatProblemMarkdown('## 题目\r\n\r\n第一段。\r\n\r\n* 第一项\r\n* 第二项\r\n')
  assert.equal(output, '## 题目\n\n第一段。\n\n- 第一项\n- 第二项\n')
  assert.equal(formatProblemMarkdown(output), output)
})

test('代码、样例空行及反斜杠不被当成题面语法修复', () => {
  const content = '输入：\n\n~~~cpp\n#include <stdio.h>\nprintf("%d\\n", 1);\n\n~~~\n'
  const output = formatProblemMarkdown(content)
  assert.ok(output.includes('#include <stdio.h>\nprintf("%d\\n", 1);\n\n'))
  assert.equal(formatProblemMarkdown(output), output)
})

test('数学、表格、链接和指令保持语义且稳定', () => {
  const content = '中文 $a_i \\le 100$，货币 $\\$1$。\n\n$$\n\\sum_{i=1}^n a_i\n$$\n\n|输入|输出|\n|:--|--:|\n|1 2|3|\n\n[附件](/api/files/id/download) ![图](/uploads/x.png)\n\n:::align{.center}\n居中正文\n:::\n'
  const output = formatProblemMarkdown(content)
  for (const value of ['a_i \\le 100', '\\$1', '\\sum_{i=1}^n a_i', '/api/files/id/download', '/uploads/x.png']) assert.ok(output.includes(value))
  assert.equal(formatProblemMarkdown(output), output)
})

test('跨行行内公式保持原始 LaTeX 字符和换行', () => {
  const content = '约束 $0 ≤ a, b ≤ 100, 1 ≤ n, x\n_i ≤ 100$。\n'
  const output = formatProblemMarkdown(content)
  assert.ok(output.includes('$0 ≤ a, b ≤ 100, 1 ≤ n, x\n_i ≤ 100$'))
  assert.equal(formatProblemMarkdown(output), output)
})

test('空值不产生伪造内容，HTML 与嵌套列表不丢失', () => {
  assert.equal(formatProblemMarkdown(null), null)
  assert.equal(formatProblemMarkdown(''), '')
  const content = '<div>原文</div>\n\n1. 第一项\n   - 子项\n\n> 引用\n'
  const output = formatProblemMarkdown(content)
  assert.ok(output.includes('<div>原文</div>'))
  assert.equal(formatProblemMarkdown(output), output)
})

test('未闭合代码块只补围栏，不修改实际代码', () => {
  const output = formatProblemMarkdown('代码\n\n~~~python\nprint("Hello")\n')
  assert.ok(output.includes('print("Hello")'))
  assert.equal(formatProblemMarkdown(output), output)
})
