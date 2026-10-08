import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createJudgeDatasetManifest } from '@carits/oi-manager-judge-protocol'
import { auditPhysicalDatasetSource, type PhysicalSlotIdentity } from '../src/modules/judge/application/judge-physical-inventory.audit'

describe('单归属导入前物理源核验', () => {
  let root: string, device: string
  const digest = (text: string) => crypto.createHash('sha256').update(text).digest('hex')
  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'judge-physical-source-'))
    device = (await fs.stat(root, { bigint: true })).dev.toString()
    await fs.mkdir(path.join(root, '.dataset-manifests'))
  })
  afterEach(async () => { await fs.rm(root, { recursive: true, force: true }) })
  async function slot(kind: 'STABLE' | 'EVOLVING' = 'STABLE'): Promise<PhysicalSlotIdentity> {
    const input = '2 3\n', output = '5\n'
    const objects = path.join(root, 'p1', 'objects')
    await fs.mkdir(objects, { recursive: true })
    for (const text of [input, output]) await fs.writeFile(path.join(objects, digest(text)), text)
    const manifest = await createJudgeDatasetManifest({ schemaVersion: 1, problemId: 'p1', slot: kind,
      graphHash: digest('graph'), judgeConfigHash: digest('config'),
      files: [
        { logicalName: '1.in', objectSha256: digest(input), size: Buffer.byteLength(input), role: 'input' },
        { logicalName: '1.out', objectSha256: digest(output), size: Buffer.byteLength(output), role: 'output' },
      ] })
    await fs.writeFile(path.join(root, '.dataset-manifests', manifest.manifestHash + '.json'), JSON.stringify(manifest))
    return { problemId: 'p1', slot: kind, datasetManifestHash: manifest.manifestHash,
      graphHash: manifest.graphHash, judgeConfigHash: manifest.judgeConfigHash }
  }
  const audit = (slots: PhysicalSlotIdentity[]) => auditPhysicalDatasetSource({ root, expectedDevice: device, slots })
  it('两槽共享对象去重，源核验不伪装当前 Judge READY 或导入授权', async () => {
    const slots = [await slot(), await slot('EVOLVING')]
    const result = await audit(slots)
    expect(result.physicalSourceVerified).toBe(true)
    expect(result.verified).toHaveLength(2)
    expect(result.uniqueObjectCount).toBe(2)
    expect(result.uniqueBytes).toBe('6')
    expect(result.importAllowed).toBe(false)
    expect(BigInt(result.availableBytes)).toBeGreaterThan(0n)
  })
  it('摘要损坏定位具体题目清单', async () => {
    const identity = await slot()
    await fs.writeFile(path.join(root, 'p1', 'objects', digest('5\n')), '6\n')
    const result = await audit([identity])
    expect(result.physicalSourceVerified).toBe(false)
    expect(result.verified).toHaveLength(0)
    expect(result.failures).toEqual([{ problemId: 'p1', slot: 'STABLE',
      manifestHash: identity.datasetManifestHash, code: 'INVENTORY_SHA_MISMATCH' }])
  })
  it('缺失对象失败而非伪造零字节成功', async () => {
    const identity = await slot()
    await fs.unlink(path.join(root, 'p1', 'objects', digest('5\n')))
    expect((await audit([identity])).failures[0].code).toBe('INVENTORY_FILE_MISSING')
  })
  it('清单身份与数据库快照不匹配时拒绝', async () => {
    const identity = await slot()
    identity.graphHash = digest('changed')
    expect((await audit([identity])).failures[0].code).toBe('INVENTORY_MANIFEST_MISMATCH')
  })
  it('重复槽阻断源核验', async () => {
    const identity = await slot()
    expect((await audit([identity, identity])).failures[0].code).toBe('INVENTORY_SLOT_DUPLICATE')
  })
  it('对象符号链接不能作为实体库存', async () => {
    const identity = await slot(), target = path.join(root, 'p1', 'objects', digest('5\n'))
    await fs.rename(target, target + '.real')
    await fs.symlink(target + '.real', target)
    expect((await audit([identity])).failures[0].code).toBe('INVENTORY_PATH_INVALID')
  })
  it('旧源目录只允许显式映射，不跟随题目目录符号链接', async () => {
    const identity = await slot()
    const source = path.join(root, 'approved-uploads')
    await fs.mkdir(source)
    await fs.rename(path.join(root, 'p1'), path.join(source, 'p1'))
    await fs.symlink(path.join(source, 'p1'), path.join(root, 'p1'))
    expect((await audit([identity])).physicalSourceVerified).toBe(false)
    const result = await auditPhysicalDatasetSource({ root, expectedDevice: device, slots: [identity],
      objectSources: [{ root: source, problemIds: ['p1'] }] })
    expect(result.physicalSourceVerified).toBe(true)
    expect(result.importAllowed).toBe(false)
  })
  it('错误卷身份 fail closed', async () => {
    await expect(auditPhysicalDatasetSource({ root, expectedDevice: (BigInt(device) + 1n).toString(),
      slots: [await slot()] })).rejects.toThrow('INVENTORY_VOLUME_MISMATCH')
  })
  it('非法题目路径不能逃逸源目录', async () => {
    const identity = await slot()
    identity.problemId = '../p1'
    expect((await audit([identity])).failures[0].code).toBe('INVENTORY_IDENTITY_INVALID')
  })
})
