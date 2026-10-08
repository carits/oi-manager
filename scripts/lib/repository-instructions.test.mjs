import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { checkInstructionLinks, inspectRepositoryInstructions } from './repository-instructions.mjs'

function withRepository(run) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'oi-instructions-'))
  try {
    return run(root)
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
}

test('正常入口、历史文字和 .claude 目录不会误报', () => withRepository(root => {
  fs.writeFileSync(path.join(root, 'AGENTS.md'), '一级、二级或三级门禁\n')
  fs.mkdirSync(path.join(root, '.claude'))
  fs.writeFileSync(path.join(root, 'CHANGELOG.md'), '已移除 CLAUDE.md。\n')
  const result = inspectRepositoryInstructions(root)
  assert.deepEqual(result.errors, [])
  assert.deepEqual(result.warnings, [])
  assert.deepEqual(checkInstructionLinks(root, [path.join(root, 'AGENTS.md')]), [])
}))

test('根入口缺失明确失败；已删除旧文件不因历史索引误报', () => withRepository(root => {
  assert.match(inspectRepositoryInstructions(root).errors[0], /AGENTS.md 缺失/)
  fs.writeFileSync(path.join(root, 'AGENTS.md'), '规则\n')
  const legacy = path.join(root, 'CLAUDE.md')
  fs.writeFileSync(legacy, '旧规则')
  assert.match(inspectRepositoryInstructions(root).errors[0], /CLAUDE.md/)
  fs.unlinkSync(legacy)
  assert.deepEqual(inspectRepositoryInstructions(root).errors, [])
}))

test('根目录和第一方子目录的普通文件与软链接均被拒绝', () => withRepository(root => {
  fs.writeFileSync(path.join(root, 'AGENTS.md'), '规则\n')
  fs.writeFileSync(path.join(root, 'CLAUDE.md'), '')
  fs.mkdirSync(path.join(root, 'apps'))
  fs.symlinkSync(path.join(root, 'AGENTS.md'), path.join(root, 'apps', 'CLAUDE.md'))
  const errors = inspectRepositoryInstructions(root).errors
  assert.equal(errors.length, 2)
  assert.ok(errors.some(error => error.endsWith('CLAUDE.md')))
  assert.ok(errors.some(error => error.endsWith('apps/CLAUDE.md')))
}))

test('字节预算边界和中文多字节按 UTF-8 判定', () => withRepository(root => {
  const file = path.join(root, 'AGENTS.md')
  for (const [bytes, expected] of [[6144, 'ok'], [6145, 'warn'], [8192, 'warn'], [8193, 'error']]) {
    fs.writeFileSync(file, 'a'.repeat(bytes))
    const result = inspectRepositoryInstructions(root)
    assert.equal(result.errors.length > 0 ? 'error' : result.warnings.length > 0 ? 'warn' : 'ok', expected)
  }
  fs.writeFileSync(file, '中'.repeat(2049))
  assert.equal(inspectRepositoryInstructions(root).warnings.length, 1)
}))

test('根和子目录 AGENTS 的失效链接都给出精确目标', () => withRepository(root => {
  fs.mkdirSync(path.join(root, 'docs'))
  fs.mkdirSync(path.join(root, 'apps'))
  fs.writeFileSync(path.join(root, 'docs', 'WORKFLOW.md'), '内容\n')
  fs.writeFileSync(path.join(root, 'AGENTS.md'), '[流程](docs/WORKFLOW.md) [缺失](docs/NO.md)\n')
  fs.writeFileSync(path.join(root, 'apps', 'AGENTS.md'), '[缺失](../docs/GONE.md)\n')
  const files = inspectRepositoryInstructions(root).agentFiles
  const errors = checkInstructionLinks(root, files)
  assert.equal(errors.length, 2)
  assert.ok(errors.some(error => error.includes('AGENTS.md has broken link: docs/NO.md')))
  assert.ok(errors.some(error => error.includes('apps/AGENTS.md has broken link: ../docs/GONE.md')))
}))
