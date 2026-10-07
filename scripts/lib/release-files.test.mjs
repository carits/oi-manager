import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import { normalizeReleaseLinks } from './release-files.mjs'

test('部署自身别名指向制品，保留内部相对依赖链接', { skip: process.platform === 'win32' }, async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'oi-release-links-'))
  t.after(() => fs.rm(root, { recursive: true, force: true }))
  const source = path.join(root, 'source')
  const artifact = path.join(root, 'artifact')
  const component = path.join(artifact, 'server')
  const modules = path.join(component, 'node_modules')
  await fs.mkdir(modules, { recursive: true })
  await fs.mkdir(source)
  await fs.writeFile(path.join(component, 'package.json'), '{}')
  await fs.symlink(source, path.join(modules, 'server'))
  await normalizeReleaseLinks(component, source, artifact)
  assert.equal(await fs.realpath(path.join(modules, 'server')), component)
  assert.equal(path.isAbsolute(await fs.readlink(path.join(modules, 'server'))), false)
})

test('外部依赖不会被默默复制或接受', { skip: process.platform === 'win32' }, async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'oi-release-links-'))
  t.after(() => fs.rm(root, { recursive: true, force: true }))
  const artifact = path.join(root, 'artifact')
  await fs.mkdir(artifact)
  await fs.symlink(root, path.join(artifact, 'external'))
  await assert.rejects(normalizeReleaseLinks(artifact, null, artifact), /指向外部/)
})
