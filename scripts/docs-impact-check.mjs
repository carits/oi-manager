import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const ownership = JSON.parse(fs.readFileSync(path.join(root, 'docs/documentation-ownership.json'), 'utf8'))

function argument(name) {
  const index = process.argv.indexOf(name)
  return index >= 0 ? process.argv[index + 1] : undefined
}

function git(args, allowFailure = false) {
  try {
    return execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim()
  } catch (error) {
    if (allowFailure) return ''
    const detail = error?.stderr?.toString().trim() || error?.message || String(error)
    throw new Error(`Git 命令失败：git ${args.join(' ')}\n${detail}`)
  }
}

function normalize(value) {
  return value.replaceAll('\\', '/').replace(/^\.\//, '')
}

function globPattern(pattern) {
  const marker = '__DOUBLE_STAR__'
  const escaped = normalize(pattern)
    .replace(/[.+^$(){}|[\]\\]/g, '\\$&')
    .replaceAll('**', marker)
    .replaceAll('*', '[^/]*')
    .replaceAll(marker, '.*')
  return new RegExp(`^${escaped}$`)
}

function changedFiles(base, head) {
  const committed = git(['diff', '--name-only', '--diff-filter=ACMRD', `${base}...${head}`])
  const files = new Set(committed ? committed.split(/\r?\n/).map(normalize) : [])
  if (head === 'HEAD') {
    for (const output of [
      git(['diff', '--name-only', '--diff-filter=ACMRD', 'HEAD'], true),
      git(['ls-files', '--others', '--exclude-standard'], true),
    ]) {
      if (!output) continue
      for (const file of output.split(/\r?\n/)) files.add(normalize(file))
    }
  }
  return [...files].filter(Boolean).sort()
}

function explicitNoImpactReason(base, head) {
  const directReason = argument('--reason') || process.env.DOCS_IMPACT_REASON
  if (directReason?.trim()) return directReason.trim()
  const commitBodies = git(['log', '--format=%B', `${base}..${head}`], true)
  const text = [commitBodies, process.env.DOCS_IMPACT_METADATA || ''].filter(Boolean).join('\n')
  if (!/^Documentation-Impact:\s*none\s*$/im.test(text)) return ''
  return text.match(/^Documentation-Reason:\s*(.+)$/im)?.[1]?.trim() || ''
}

function validateOwnership() {
  const errors = []
  if (ownership.schemaVersion !== 1) errors.push('schemaVersion 必须为 1')
  if (!Array.isArray(ownership.coverageRoots) || !ownership.coverageRoots.length) errors.push('coverageRoots 不能为空')
  for (const [name, domain] of Object.entries(ownership.domains || {})) {
    if (!domain.description) errors.push(`${name} 缺少 description`)
    if (!Array.isArray(domain.paths) || !domain.paths.length) errors.push(`${name} 缺少 paths`)
    if (!domain.primaryDoc) errors.push(`${name} 缺少 primaryDoc`)
    for (const doc of [domain.primaryDoc, ...(domain.relatedDocs || [])].filter(Boolean)) {
      if (!fs.existsSync(path.join(root, doc))) errors.push(`${name} 的文档不存在：${doc}`)
    }
  }
  if (errors.length) throw new Error(`文档归属配置无效：\n- ${errors.join('\n- ')}`)
}

function main() {
  validateOwnership()
  if (process.argv.includes('--audit-coverage')) {
    const tracked = git(['ls-files', ...ownership.coverageRoots]).split(/\r?\n/).filter(Boolean).map(normalize)
    const matchers = Object.values(ownership.domains).flatMap(domain => domain.paths.map(globPattern))
    const unowned = tracked.filter(file => !matchers.some(matcher => matcher.test(file)))
    if (unowned.length) {
      console.error('Documentation ownership coverage 失败：')
      for (const file of unowned) console.error(`  - ${file}`)
      process.exit(1)
    }
    console.log(`Documentation ownership coverage 通过：${tracked.length} 个核心文件均有归属。`)
    return
  }

  const head = argument('--head') || process.env.DOCS_IMPACT_HEAD || 'HEAD'
  const base = argument('--base') || process.env.DOCS_IMPACT_BASE || (git(['rev-parse', '--verify', 'origin/main'], true) ? 'origin/main' : 'HEAD^')
  const files = changedFiles(base, head)
  if (!files.length) {
    console.log('Documentation Impact Check：没有文件变化。')
    return
  }

  const impacted = []
  const ownedSourceFiles = new Set()
  for (const [name, domain] of Object.entries(ownership.domains)) {
    const matchers = domain.paths.map(globPattern)
    const sources = files.filter(file => matchers.some(matcher => matcher.test(file)))
    if (!sources.length) continue
    sources.forEach(file => ownedSourceFiles.add(file))
    impacted.push({ name, description: domain.description, sources, primaryDoc: domain.primaryDoc, updated: files.includes(domain.primaryDoc) })
  }

  const unowned = files.filter(file => ownership.coverageRoots.some(prefix => file.startsWith(prefix)) && !ownedSourceFiles.has(file))
  if (unowned.length) {
    console.error('Documentation Impact Check 失败：以下核心源码尚未登记文档归属：')
    for (const file of unowned) console.error(`  - ${file}`)
    console.error('\n请更新 docs/documentation-ownership.json 后重试。')
    process.exit(1)
  }

  if (!impacted.length) {
    console.log('Documentation Impact Check：本次变化未命中需要同步的长期事实领域。')
    return
  }

  console.log('Documentation impact detected:')
  for (const domain of impacted) {
    console.log(`\n- ${domain.name}：${domain.description}`)
    for (const source of domain.sources) console.log(`    source: ${source}`)
    console.log(`    owner:  ${domain.primaryDoc}`)
    console.log(`    result: ${domain.updated ? 'updated' : 'not updated'}`)
  }

  const missing = impacted.filter(domain => !domain.updated)
  if (!missing.length) {
    console.log('\nDocumentation Impact Check 通过：所有受影响领域的唯一归属文档均已同步。')
    return
  }

  const reason = explicitNoImpactReason(base, head)
  if (reason.length >= 8) {
    console.log(`\nDocumentation Impact: none\nReason: ${reason}`)
    console.log('Documentation Impact Check 通过：已记录明确的无长期文档影响说明。')
    return
  }

  console.error('\nDocumentation Impact Check 失败：以下归属文档未更新：')
  for (const domain of missing) console.error(`  - ${domain.primaryDoc}（${domain.name}）`)
  console.error('\n若确实不改变长期事实，请在提交或 PR 描述中同时写明：')
  console.error('  Documentation-Impact: none')
  console.error('  Documentation-Reason: 具体说明为何业务、API、权限、数据、UI 或运行事实均未改变')
  console.error('本地检查可临时使用 --reason，但 CI 仍要求提交或 PR 中保留上述说明。')
  process.exit(1)
}

main()
