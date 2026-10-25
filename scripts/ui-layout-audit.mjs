import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { findUnlabeledControls } from './lib/ui-control-labels.mjs'

const root = process.cwd()
const src = path.join(root, 'apps/web/src')
const reportPath = path.join(root, 'reports/ui-layout-audit.json')
const extensions = new Set(['.tsx', '.ts', '.css'])
const files = []
function walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) walk(full)
    else if (extensions.has(path.extname(entry.name))) files.push(full)
  }
}
walk(src)
const findings = []
for (const file of files) {
  const text = fs.readFileSync(file, 'utf8')
  const rel = path.relative(root, file).replaceAll(path.sep, '/')
  if (file.endsWith('.tsx')) {
    for (const [, attributes, body] of text.matchAll(/<ManagementToolbar\b([^>]*)>([\s\S]*?)<\/ManagementToolbar>/g)) {
      const controls = [...body.matchAll(/<(?:Input|Select)\b/g)].length
      const fields = [...body.matchAll(/<FormField\b/g)].length
      if (controls && (!/\bfilters(?:\s|=|$)/.test(attributes) || fields < controls || !body.includes('.filterGrid'))) {
        findings.push({ kind: 'management-filter-contract', file: rel, message: '管理筛选必须使用 filters、显式网格和每字段可见标签' })
      }
    }
  }
  if (/max-width\s*:\s*\d+px/.test(text) && !text.includes('PageFrame') && file.endsWith('.css')) findings.push({ kind: 'page-width', file: rel, message: '页面样式声明了局部最大宽度，需确认是否与统一容器重复' })
  if (/min-height\s*:\s*100vh|height\s*:\s*100vh/.test(text)) findings.push({ kind: 'full-height', file: rel, message: '页面样式声明了整页高度，需确认是否遮盖共享布局' })
  if (/width\s*:\s*100vw|position\s*:\s*fixed/.test(text) && file.endsWith('.css')) findings.push({ kind: 'overflow-risk', file: rel, message: '存在视口宽度或固定定位，需检查窄屏溢出' })
  if (file.endsWith('.tsx') && !/\.test\.tsx$/.test(file)) {
    for (const control of findUnlabeledControls(text, rel)) findings.push({ kind: 'unlabeled-filter', file: rel, line: control.line, message: `${control.control} 未发现关联标签或可访问名称，请逐控件核实` })
  }
  if (file.endsWith('.css') && /#[0-9a-fA-F]{3,8}\b|\brgb\(/.test(text)) findings.push({ kind: 'hardcoded-color', file: rel, message: '样式含硬编码颜色，优先使用设计令牌' })
}
const report = { generatedAt: new Date().toISOString(), scope: 'apps/web/src', fileCount: files.length, findingCount: findings.length, findings }
fs.mkdirSync(path.dirname(reportPath), { recursive: true })
fs.writeFileSync(reportPath, JSON.stringify(report, null, 2) + '\n')
const filterViolations = findings.filter(item => item.kind === 'management-filter-contract')
if (filterViolations.length) {
  console.error(JSON.stringify({ status: 'failed', violations: filterViolations }, null, 2))
  process.exit(1)
}
if (process.argv.includes('--strict')) {
  const diff = execFileSync('git', ['diff', '--unified=0', '--', 'apps/web/src'], { cwd: root, encoding: 'utf8' })
  const added = diff.split('\n').filter(line => line.startsWith('+') && !line.startsWith('+++')).map(line => line.slice(1))
  const rules = [[/width\s*:\s*100vw/, '新增视口宽度可能造成横向溢出'], [/min-height\s*:\s*100vh/, '新增整页最小高度可能与共享布局重复']]
  const violations = added.flatMap(line => rules.filter(([pattern]) => pattern.test(line)).map(([, rule]) => ({ rule, line })))
  if (violations.length) {
    console.error(JSON.stringify({ status: 'failed', violations }, null, 2))
    process.exit(1)
  }
}
console.log(JSON.stringify({ status: 'passed', fileCount: files.length, findingCount: findings.length, report: 'reports/ui-layout-audit.json' }))
