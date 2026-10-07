import { createRequire } from 'node:module'

const require = createRequire(new URL('../../apps/web/package.json', import.meta.url))
const ts = require('typescript')

// 只统计类型中的 any，不将合法的 HTML 属性值、字符串或注释当作类型债务。
export function countAnyTypes(source, fileName = 'source.tsx') {
  const file = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true)
  let count = 0
  const visit = node => {
    if (node.kind === ts.SyntaxKind.AnyKeyword) count += 1
    ts.forEachChild(node, visit)
  }
  visit(file)
  return count
}
