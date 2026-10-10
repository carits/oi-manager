import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp, mkdir, writeFile, readFile, rm, symlink, readdir} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {createRequire} from 'node:module'
import {copyHoistedDependencies, copyPackageGraph} from './ops-package-dependencies.mjs'

async function fixture(run) {
  const root = await mkdtemp(join(tmpdir(), 'oi-ops-package-'))
  try { await run(root) } finally { await rm(root, {recursive: true, force: true}) }
}
async function pkg(directory, name, dependencies = {}, optionalDependencies = {}) {
  await mkdir(directory, {recursive: true})
  await writeFile(join(directory, 'package.json'), JSON.stringify({name, main: 'index.js', dependencies, optionalDependencies}))
  await writeFile(join(directory, 'index.js'), `module.exports=${JSON.stringify(name)}`)
}

test('hoisted 目录保留传递依赖，不能省略隐藏虚拟库', () => fixture(async root => {
  const source = join(root, 'source', 'node_modules'), target = join(root, 'target', 'node_modules')
  await pkg(join(source, 'a'), 'a', {b: '1'})
  await pkg(join(source, 'b'), 'b')
  await copyHoistedDependencies(source, target)
  assert.equal(createRequire(join(target, 'a', 'package.json'))('b'), 'b')
  await mkdir(join(source, '.pnpm'))
  await assert.rejects(copyHoistedDependencies(source, join(root, 'invalid')), /虚拟依赖库/)
}))

test('仅有锁元数据的 .pnpm 可省略，实际虚拟包仍拒绝', () => fixture(async root => {
  const source = join(root, 'source', 'node_modules'), target = join(root, 'target', 'node_modules')
  await pkg(join(source, 'a'), 'a')
  const metadata = join(source, '.pnpm')
  await mkdir(metadata)
  await writeFile(join(metadata, 'lock.yaml'), 'lockfileVersion: 9.0\n')
  await copyHoistedDependencies(source, target)
  assert.equal(createRequire(join(target, 'a', 'package.json'))('a'), 'a')
  await assert.rejects(readdir(join(target, '.pnpm')), {code: 'ENOENT'})
  await pkg(join(metadata, 'b@1', 'node_modules', 'b'), 'b')
  await assert.rejects(copyHoistedDependencies(source, join(root, 'invalid')), /虚拟依赖库/)
}))

test('复制 CLI 依赖闭包而非包目录的任意兄弟文件', () => fixture(async root => {
  const source = join(root, 'source'), modules = join(source, 'node_modules'), target = join(root, 'target', 'node_modules')
  await pkg(join(modules, 'tool'), 'tool', {dep: '1'})
  await pkg(join(modules, 'dep'), 'dep')
  await pkg(join(modules, 'unused'), 'unused')
  await copyPackageGraph('tool', source, target, source)
  assert.equal(createRequire(join(target, 'tool', 'package.json'))('dep'), 'dep')
  assert.deepEqual((await readdir(target)).sort(), ['tool'])
}))

test('循环依赖复用最近可见的准确实例，不产生无限嵌套', () => fixture(async root => {
  const source = join(root, 'source'), modules = join(source, 'node_modules'), target = join(root, 'target', 'node_modules')
  await pkg(join(modules, 'a'), 'a', {b: '1'})
  await pkg(join(modules, 'b'), 'b', {a: '1'})
  await copyPackageGraph('a', source, target, source)
  const requireB = createRequire(join(target, 'a', 'node_modules', 'b', 'package.json'))
  assert.equal(requireB.resolve('a'), join(target, 'a', 'index.js'))
  assert.equal(requireB('a'), 'a')
}))

test('同名版本冲突保持包内准确依赖，不借祖先版本', () => fixture(async root => {
  const source = join(root, 'source'), modules = join(source, 'node_modules'), target = join(root, 'target', 'node_modules')
  await pkg(join(modules, 'tool'), 'tool', {a: '1', b: '1'})
  await pkg(join(modules, 'a'), 'a-one')
  await pkg(join(modules, 'b'), 'b', {a: '2'})
  await pkg(join(modules, 'b', 'node_modules', 'a'), 'a-two')
  await copyPackageGraph('tool', source, target, source)
  const requireTool = createRequire(join(target, 'tool', 'package.json'))
  const requireB = createRequire(requireTool.resolve('b'))
  assert.equal(requireTool('a'), 'a-one')
  assert.equal(requireB('a'), 'a-two')
}))

test('必要依赖缺失阻断，未安装的可选依赖不会伪造包', () => fixture(async root => {
  const source = join(root, 'source'), target = join(root, 'target', 'node_modules')
  await pkg(join(source, 'node_modules', 'tool'), 'tool', {}, {missing: '1'})
  await copyPackageGraph('tool', source, target, source)
  const raw = JSON.parse(await readFile(join(target, 'tool', 'package.json'), 'utf8'))
  assert.deepEqual(raw.optionalDependencies, {missing: '1'})
  await pkg(join(source, 'node_modules', 'required'), 'required', {missing: '1'})
  await assert.rejects(copyPackageGraph('required', source, target, source), /缺少运行依赖/)
}))

test('作用域包保持 Node 模块名，不依赖源目录或安装钩子', () => fixture(async root => {
  const source = join(root, 'source'), target = join(root, 'target', 'node_modules')
  await pkg(join(source, 'node_modules', 'tool'), 'tool', {'@scope/dep': '1'})
  await pkg(join(source, 'node_modules', '@scope', 'dep'), '@scope/dep')
  await copyPackageGraph('tool', source, target, source)
  await rm(source, {recursive: true, force: true})
  assert.equal(createRequire(join(target, 'tool', 'package.json'))('@scope/dep'), '@scope/dep')
}))

test('真实链接只能指向当前构建边界，不能读取另一工作树', {skip: process.platform === 'win32'}, () => fixture(async root => {
  const source = join(root, 'source'), target = join(root, 'target', 'node_modules'), external = join(root, 'outside')
  await pkg(external, 'outside')
  await mkdir(join(source, 'node_modules'), {recursive: true})
  await symlink(external, join(source, 'node_modules', 'tool'))
  await assert.rejects(copyPackageGraph('tool', source, target, source), /工作树之外/)
  await assert.rejects(copyHoistedDependencies(join(source, 'node_modules'), target), /越界/)
}))
