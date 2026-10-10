import {readFile, readdir, lstat, realpath, mkdir, cp} from 'node:fs/promises'
import {join, dirname, basename, sep} from 'node:path'
import {createRequire} from 'node:module'

const validName = name => /^(?:@[a-zA-Z0-9_.-]+\/)?[a-zA-Z0-9_.-]+$/.test(name) && name !== '.' && name !== '..'
function inside(file, root) { return file === root || file.startsWith(root + sep) }

/** 生产部署使用 hoisted 布局；不丢弃隐藏虚拟库后假称运行依赖已完整。 */
export async function copyHoistedDependencies(source, target, sourceBoundary = source) {
  const boundary = await realpath(sourceBoundary), sourceRoot = await realpath(source)
  if (!(await lstat(sourceRoot)).isDirectory()) throw new Error('生产依赖目录无效')
  async function copy(current, output, parents = new Set()) {
    const actual = await realpath(current)
    if (!inside(actual, boundary) || parents.has(actual)) throw new Error('运行依赖越界或循环链接')
    const st = await lstat(actual)
    if (st.isDirectory()) {
      await mkdir(output, {recursive: true})
      const next = new Set(parents); next.add(actual)
      for (const name of (await readdir(actual)).sort()) {
        if (name === '.pnpm') {
          const metadata = join(actual, name), entries = await readdir(metadata).catch(() => [])
          const lock = entries.length === 1 && entries[0] === 'lock.yaml'
            ? await lstat(join(metadata, 'lock.yaml')) : null
          if (!(await lstat(metadata)).isDirectory() || !lock?.isFile() || lock.size > 4 * 1024 * 1024)
            throw new Error('部署仍是隔离链接布局，不能省略虚拟依赖库')
          // hoisted deploy 有时仅留下 pnpm 的锁元数据；运行包无需携带它。
          continue
        }
        await copy(join(actual, name), join(output, name), next)
      }
    } else if (st.isFile()) await cp(actual, output)
    else throw new Error('运行依赖包含特殊文件')
  }
  await copy(sourceRoot, target)
}

async function resolvedPackage(name, from, boundary) {
  if (!validName(name)) throw new Error('迁移依赖名称无效')
  const require = createRequire(join(from, 'package.json'))
  for (const directory of require.resolve.paths(name) ?? []) {
    const candidate = join(directory, name)
    try {
      const actual = await realpath(candidate)
      if (!inside(actual, boundary)) throw new Error('迁移依赖指向当前构建工作树之外')
      const stat = await lstat(join(actual, 'package.json'))
      if (!stat.isFile() || stat.size > 1024 * 1024) throw new Error('迁移依赖清单无效')
      return actual
    } catch (error) { if (error.code !== 'ENOENT') throw error }
  }
  return null
}

/** 从冻结安装解析 CLI 的真实依赖图；复制字节，不在目标机安装或运行包钩子。 */
export async function copyPackageGraph(name, from, destinationModules, sourceBoundary) {
  const boundary = await realpath(sourceBoundary), installed = new Map()
  let files = 0, bytes = 0, directories = 0
  // 与 Node 向上查找同名包一致；只有最近可见实例相同才复用，不能忽略版本冲突。
  function visible(packageName, targetParent) {
    for (let directory = targetParent;; directory = dirname(directory)) {
      if (basename(directory) !== 'node_modules') {
        const candidate = join(directory, 'node_modules', packageName)
        if (installed.has(candidate)) return installed.get(candidate)
      }
      if (dirname(directory) === directory) return null
    }
  }
  async function copyFiles(source, target, parents = new Set()) {
    const actual = await realpath(source)
    if (!inside(actual, boundary) || parents.has(actual)) throw new Error('迁移依赖文件越界或循环链接')
    const st = await lstat(actual)
    if (st.isDirectory()) {
      if (++directories > 20000) throw new Error('迁移工具目录超过限额')
      await mkdir(target, {recursive: true})
      const next = new Set(parents); next.add(actual)
      for (const child of await readdir(actual)) {
        if (child === 'node_modules') continue // 依赖由准确 Node 解析图另行复制。
        await copyFiles(join(actual, child), join(target, child), next)
      }
    } else if (st.isFile()) {
      if (++files > 20000 || (bytes += st.size) > 512 * 1024 * 1024 || st.size > 128 * 1024 * 1024) throw new Error('迁移工具依赖超过限额')
      await cp(actual, target)
    } else throw new Error('迁移工具包含特殊文件')
  }
  async function install(packageName, sourceParent, targetParent, optional, depth = 0) {
    if (depth > 64) throw new Error('迁移依赖图超过深度限制')
    const actual = await resolvedPackage(packageName, sourceParent, boundary)
    if (!actual) { if (optional) return; throw new Error('迁移工具缺少运行依赖') }
    if (visible(packageName, targetParent) === actual) return
    const target = join(targetParent, 'node_modules', packageName)
    if (installed.has(target)) throw new Error('迁移依赖版本冲突')
    installed.set(target, actual)
    await copyFiles(actual, target)
    const pkg = JSON.parse(await readFile(join(actual, 'package.json'), 'utf8'))
    const dependencies = {...pkg.peerDependencies, ...pkg.dependencies, ...pkg.optionalDependencies}
    for (const child of Object.keys(dependencies).sort()) {
      const optionalChild = Object.hasOwn(pkg.optionalDependencies ?? {}, child) || !Object.hasOwn(pkg.dependencies ?? {}, child) && pkg.peerDependenciesMeta?.[child]?.optional === true
      await install(child, actual, target, optionalChild, depth + 1)
    }
  }
  await mkdir(destinationModules, {recursive: true})
  if (basename(destinationModules) !== 'node_modules') throw new Error('迁移工具目标目录无效')
  await install(name, from, dirname(destinationModules), false)
}
