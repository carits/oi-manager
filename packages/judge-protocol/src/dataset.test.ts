import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import {
  canonicalizeJudgeDatasetManifest, computeJudgeDatasetManifestHash,
  createJudgeDatasetManifest, isSafeDatasetLogicalName,
  serializeJudgeDatasetManifest, verifyJudgeDatasetManifest,
  type JudgeDatasetManifestInput,
} from './index'

const input: JudgeDatasetManifestInput = {
  schemaVersion: 1,
  problemId: 'problem-1000',
  slot: 'STABLE',
  graphHash: 'a'.repeat(64),
  judgeConfigHash: 'b'.repeat(64),
  files: [
    { logicalName: 'tests/2.out', objectSha256: 'd'.repeat(64), size: 7, role: 'output' },
    { logicalName: 'tests/1.in', objectSha256: 'c'.repeat(64), size: 5, role: 'input' },
    { logicalName: 'tests/2.in', objectSha256: 'c'.repeat(64), size: 5, role: 'input' },
  ],
}

describe('Canonical Dataset Manifest', () => {
  it('重排文件、键顺序与摘要大小写不改变哈希，不修改调用方数据', async () => {
    const original = JSON.stringify(input)
    const manifest = await createJudgeDatasetManifest(input)
    const reordered = {
      files: [...input.files].reverse().map(file => ({ role: file.role, size: file.size, objectSha256: file.objectSha256.toUpperCase(), logicalName: file.logicalName })),
      judgeConfigHash: input.judgeConfigHash.toUpperCase(), graphHash: input.graphHash.toUpperCase(),
      slot: input.slot, problemId: input.problemId, schemaVersion: 1,
    }
    expect(await createJudgeDatasetManifest(reordered)).toEqual(manifest)
    expect(JSON.stringify(input)).toBe(original)
    expect(manifest.files.map(file => file.logicalName)).toEqual(['tests/1.in', 'tests/2.in', 'tests/2.out'])
    expect(manifest.objectCount).toBe(2)
    expect(manifest.totalBytes).toBe(12)
    expect(await verifyJudgeDatasetManifest(manifest)).toBe(true)
  })

  it('固定 canonical 键顺序且哈希为规范 UTF-8 JSON 的 SHA256，不包含自身', async () => {
    const payload = canonicalizeJudgeDatasetManifest(input)
    expect(Object.keys(payload)).toEqual(['schemaVersion', 'problemId', 'slot', 'graphHash', 'judgeConfigHash', 'objectCount', 'totalBytes', 'files'])
    expect(Object.keys(payload.files[0])).toEqual(['logicalName', 'objectSha256', 'size', 'role'])
    const serialized = serializeJudgeDatasetManifest({ ...input, manifestHash: 'f'.repeat(64) })
    expect(serialized).not.toContain('manifestHash')
    expect(await computeJudgeDatasetManifestHash(input)).toBe(createHash('sha256').update(serialized, 'utf8').digest('hex'))
  })

  it('绝对物理路径、凭据及未知字段不会污染 canonical payload 或改变哈希', async () => {
    const decorated = {
      ...input, stagingPath: '/secret/first', token: 'not-a-real-token',
      files: input.files.map(file => ({ ...file, absolutePath: '/secret/file', privateKey: 'not-a-real-key', toJSON: () => ({ token: 'leak' }) })),
      toJSON: () => ({ token: 'leak' }),
    }
    expect(await createJudgeDatasetManifest(decorated)).toEqual(await createJudgeDatasetManifest(input))
    expect(await computeJudgeDatasetManifestHash({ ...decorated, stagingPath: '/another/host' })).toBe(await computeJudgeDatasetManifestHash(input))
    expect(serializeJudgeDatasetManifest(decorated)).not.toMatch(/secret|token|privateKey|absolutePath|stagingPath|leak/)
  })

  it('改变输入摘要、角色、逻辑名、大小、配置或槽身份会改变哈希', async () => {
    const original = await computeJudgeDatasetManifestHash(input)
    const first = input.files[0]
    for (const changed of [
      { ...input, problemId: 'another-problem' }, { ...input, slot: 'EVOLVING' },
      { ...input, graphHash: 'e'.repeat(64) }, { ...input, judgeConfigHash: 'e'.repeat(64) },
      ...[{ objectSha256: 'e'.repeat(64) }, { role: 'input' }, { logicalName: 'tests/3.out' }, { size: 8 }]
        .map(change => ({ ...input, files: [{ ...first, ...change }, ...input.files.slice(1)] })),
    ]) expect(await computeJudgeDatasetManifestHash(changed)).not.toBe(original)
  })

  it('拒绝同名文件、文件目录冲突及同摘要不同对象大小', () => {
    expect(() => canonicalizeJudgeDatasetManifest({ ...input, files: [...input.files, input.files[0]] })).toThrow('DATASET_LOGICAL_NAME_DUPLICATE')
    expect(() => canonicalizeJudgeDatasetManifest({ ...input, files: [...input.files, { ...input.files[0], logicalName: 'tests' }] })).toThrow('DATASET_LOGICAL_NAME_CONFLICT')
    expect(() => canonicalizeJudgeDatasetManifest({ ...input, files: [...input.files, { ...input.files[1], logicalName: 'tests/3.in', size: 6 }] })).toThrow('DATASET_OBJECT_SIZE_CONFLICT')
  })

  it('拒绝错误摘要、角色、schema、slot、problemId 和错误文件结构', () => {
    for (const change of [
      { schemaVersion: 2 }, { slot: 'stable' }, { problemId: '../problem' }, { problemId: 'a/b' },
      { graphHash: 'a'.repeat(63) }, { judgeConfigHash: 'g'.repeat(64) }, { files: {} },
      { files: [null] }, { files: [{ ...input.files[0], role: 'checker' }] },
      { files: [{ ...input.files[0], objectSha256: 'not-a-digest' }] },
    ]) expect(() => canonicalizeJudgeDatasetManifest({ ...input, ...change })).toThrow()
    for (const value of [null, undefined, [], 'manifest']) expect(() => canonicalizeJudgeDatasetManifest(value)).toThrow()
  })

  it('拒绝负数、非整数、不安全大小及总字节数溢出', () => {
    for (const size of [-1, 0.5, Number.NaN, Number.POSITIVE_INFINITY, Number.MAX_SAFE_INTEGER + 1, '7']) {
      expect(() => canonicalizeJudgeDatasetManifest({ ...input, files: [{ ...input.files[0], size }] })).toThrow('DATASET_SIZE_INVALID')
    }
    expect(() => canonicalizeJudgeDatasetManifest({ ...input, files: [
      { ...input.files[0], size: Number.MAX_SAFE_INTEGER }, input.files[1],
    ] })).toThrow('DATASET_SIZE_INVALID')
    expect(canonicalizeJudgeDatasetManifest({ ...input, files: [{ ...input.files[0], size: -0 }] }).totalBytes).toBe(0)
  })

  it('空清单可验证；伪造统计、hash 与缺失统计不可验证', async () => {
    const empty = await createJudgeDatasetManifest({ ...input, files: [] })
    expect(empty).toMatchObject({ objectCount: 0, totalBytes: 0 })
    expect(await verifyJudgeDatasetManifest(empty)).toBe(true)
    const manifest = await createJudgeDatasetManifest(input)
    for (const change of [
      { manifestHash: 'e'.repeat(64) }, { manifestHash: 'bad' }, { objectCount: 3 }, { totalBytes: 17 },
      { objectCount: undefined }, { totalBytes: undefined }, { objectCount: -1 }, { totalBytes: '12' },
      { files: [{ ...manifest.files[0], logicalName: '/absolute.in' }] },
    ]) expect(await verifyJudgeDatasetManifest({ ...manifest, ...change })).toBe(false)
    expect(await verifyJudgeDatasetManifest(null)).toBe(false)
  })
})

describe('Dataset 逻辑路径安全', () => {
  it.each(['1.in', 'group_1/case-01.out', 'a..b.in', '.hidden.in'])('接受安全相对路径 %s', name => {
    expect(isSafeDatasetLogicalName(name)).toBe(true)
  })
  it.each([
    '', '.', '..', '/absolute.in', '//server/share', 'C:/case.in', 'C:\\case.in', 'a\\b.in',
    '../case.in', 'a/../case.in', 'a/./case.in', 'a//case.in', 'a/', 'a\u0000.in', 'a\n.in',
    'a:b.in', 'case.in:stream', 'con', 'NUL.in', 'dir/COM1.out', 'LPT9', 'a.', 'a ',
    '%2e%2e/case.in', 'a?b.in', 'a'.repeat(256), 'a/'.repeat(512) + 'x',
  ])('拒绝危险或有歧义路径 %s', name => {
    expect(isSafeDatasetLogicalName(name)).toBe(false)
    expect(() => canonicalizeJudgeDatasetManifest({ ...input, files: [{ ...input.files[0], logicalName: name }] })).toThrow('DATASET_LOGICAL_NAME_INVALID')
  })
})
