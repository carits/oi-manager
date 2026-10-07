import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fs.realpathSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'))
const packages = ['.', 'apps/server', 'apps/web', 'apps/judge', 'packages/contracts', 'packages/shared']
const failures = []
for (const relative of packages) {
  const directory = path.join(root, relative)
  const modules = path.join(directory, 'node_modules')
  if (!fs.existsSync(modules) || !fs.realpathSync(modules).startsWith(root + path.sep)) {
    failures.push(`${relative}: 依赖目录不属于当前工作树；请在本工作树执行 pnpm install --frozen-lockfile`)
    continue
  }
  const manifest = JSON.parse(fs.readFileSync(path.join(directory, 'package.json'), 'utf8'))
  for (const [name, version] of Object.entries({ ...manifest.dependencies, ...manifest.devDependencies })) {
    if (!String(version).startsWith('workspace:')) continue
    const expected = name === '@oi-manager/contracts' ? 'packages/contracts'
      : name === '@oi-manager/shared' ? 'packages/shared' : null
    if (!expected) continue
    const dependency = path.join(modules, name)
    if (!fs.existsSync(dependency) || fs.realpathSync(dependency) !== path.join(root, expected)) {
      failures.push(`${relative}: ${name} 未解析到当前工作树的 ${expected}`)
    } else {
      console.log(`${relative}: ${name} -> ${fs.realpathSync(dependency)}`)
    }
  }
}
if (failures.length) {
  console.error(failures.join('\n'))
  process.exitCode = 1
} else {
  console.log('当前工作树依赖与 Contract 来源校验通过')
}
