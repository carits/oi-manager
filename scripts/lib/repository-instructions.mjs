import fs from 'node:fs'
import path from 'node:path'

const excludedDirectories = new Set([
  '.git', '.next', '.next-e2e', '.turbo', 'build', 'coverage',
  'dist', 'node_modules', 'storage', 'test-results', 'uploads',
])

function relative(root, file) {
  return path.relative(root, file).replaceAll(path.sep, '/')
}

export function inspectRepositoryInstructions(root) {
  const errors = []
  const warnings = []
  const agentFiles = []
  const rootAgents = path.join(root, 'AGENTS.md')

  if (!fs.existsSync(rootAgents) || !fs.lstatSync(rootAgents).isFile()) {
    errors.push('根目录 AGENTS.md 缺失或不是普通文件')
  } else {
    const bytes = fs.statSync(rootAgents).size
    if (bytes > 8192) errors.push(`根目录 AGENTS.md 为 ${bytes} 字节，超过 8192 字节硬上限`)
    else if (bytes > 6144) warnings.push(`根目录 AGENTS.md 为 ${bytes} 字节，超过 6144 字节目标`)
  }

  function visit(directory) {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const file = path.join(directory, entry.name)
      if (entry.isDirectory()) {
        if (!excludedDirectories.has(entry.name)) visit(file)
      } else if (entry.name === 'CLAUDE.md' && (entry.isFile() || entry.isSymbolicLink())) {
        errors.push(`禁止第一方 CLAUDE.md 文件或软链接：${relative(root, file)}`)
      } else if (entry.name === 'AGENTS.md' && entry.isFile()) {
        agentFiles.push(file)
      }
    }
  }

  visit(root)
  return { errors, warnings, agentFiles: agentFiles.sort() }
}

export function checkInstructionLinks(root, files) {
  const errors = []
  for (const file of files) {
    if (!fs.existsSync(file)) continue
    const content = fs.readFileSync(file, 'utf8')
    const linkPattern = /!?\[[^\]]*]\(([^)]+)\)/g
    for (const match of content.matchAll(linkPattern)) {
      let target = match[1].trim()
      if (target.startsWith('<') && target.endsWith('>')) target = target.slice(1, -1)
      if (/^(https?:|mailto:|#|\/)/.test(target)) continue
      if (!target.includes('/') && !target.includes('.')) continue
      try {
        target = decodeURIComponent(target.split('#')[0])
      } catch {
        errors.push(`${relative(root, file)} has invalid link: ${match[1]}`)
        continue
      }
      if (target && !fs.existsSync(path.resolve(path.dirname(file), target))) {
        errors.push(`${relative(root, file)} has broken link: ${match[1]}`)
      }
    }
  }
  return errors
}
