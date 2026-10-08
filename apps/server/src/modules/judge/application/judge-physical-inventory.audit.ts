import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { verifyJudgeDatasetManifest, isSafeDatasetLogicalName, isDatasetDigest, type JudgeDatasetManifest } from '@carits/oi-manager-judge-protocol'

export interface PhysicalSlotIdentity {
  problemId: string
  slot: 'STABLE' | 'EVOLVING'
  datasetManifestHash: string
  graphHash: string
  judgeConfigHash: string
}
interface FileEvidence { stamp: string; size: bigint; sha256: string }
const stamp = (stat: fs.BigIntStats) => [stat.dev, stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs].join(':')
const fail = (code: string): never => { throw new Error(code) }

/** 只读检查源目录；数据库归属和当前节点会话必须由后续受控导入另外核对。 */
export async function auditPhysicalDatasetSource(input: {
  root: string
  expectedDevice: string
  slots: PhysicalSlotIdentity[]
  objectSources?: Array<{ root: string; problemIds: string[] }>
}) {
  const root = path.resolve(input.root)
  if (!path.isAbsolute(input.root) || root === '/' || !/^[0-9]+$/.test(input.expectedDevice)) fail('INVENTORY_ROOT_INVALID')
  const rootStat = await fs.promises.lstat(root, { bigint: true })
  if (!rootStat.isDirectory() || rootStat.isSymbolicLink() || await fs.promises.realpath(root) !== root
    || rootStat.dev.toString() !== input.expectedDevice) fail('INVENTORY_VOLUME_MISMATCH')
  const roots = new Map<string, fs.BigIntStats>([[root, rootStat]])
  const sources = new Map<string, string>()
  for (const source of input.objectSources ?? []) {
    const sourceRoot = path.resolve(source.root)
    if (!path.isAbsolute(source.root) || sourceRoot === '/') fail('INVENTORY_ROOT_INVALID')
    const stat = await fs.promises.lstat(sourceRoot, { bigint: true })
    if (!stat.isDirectory() || stat.isSymbolicLink() || await fs.promises.realpath(sourceRoot) !== sourceRoot
      || stat.dev.toString() !== input.expectedDevice) fail('INVENTORY_VOLUME_MISMATCH')
    roots.set(sourceRoot, stat)
    for (const id of source.problemIds) {
      if (!isSafeDatasetLogicalName(id) || id.includes('/') || sources.has(id)
        || !input.slots.some(slot => slot.problemId === id)) fail('INVENTORY_SOURCE_MAPPING_INVALID')
      sources.set(id, sourceRoot)
    }
  }
  const checked = new Map<string, FileEvidence>()
  const paths = new Map<string, string>()
  const objects = new Map<string, bigint>()
  const identities = new Set<string>()
  const verified: Array<{ problemId: string; slot: string; manifestHash: string; objectCount: number; totalBytes: number }> = []
  const failures: Array<{ problemId: string; slot: string; manifestHash: string; code: string }> = []

  async function openFile(target: string) {
    if (![...roots.keys()].some(base => target.startsWith(base + path.sep))
      || await fs.promises.realpath(target) !== target) fail('INVENTORY_PATH_INVALID')
    const handle = await fs.promises.open(target, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW)
    try {
      const stat = await handle.stat({ bigint: true })
      if (!stat.isFile() || stat.dev.toString() !== input.expectedDevice) fail('INVENTORY_VOLUME_MISMATCH')
      return { handle, stat }
    } catch (error) { await handle.close(); throw error }
  }
  async function fileEvidence(target: string, size: number, digest: string) {
    const { handle, stat } = await openFile(target)
    try {
      if (stat.size !== BigInt(size)) fail('INVENTORY_SIZE_MISMATCH')
      const fingerprint = stamp(stat)
      paths.set(target, fingerprint)
      const cached = checked.get(fingerprint)
      if (cached) {
        if (cached.sha256 !== digest) fail('INVENTORY_SHA_MISMATCH')
        return
      }
      // 测试文件流式读取，单次只检查一份文件，不把大数据装进 Buffer。
      const hash = crypto.createHash('sha256')
      for await (const chunk of handle.createReadStream({ autoClose: false })) hash.update(chunk)
      const actual = hash.digest('hex')
      if (stamp(await handle.stat({ bigint: true })) !== fingerprint
        || stamp(await fs.promises.lstat(target, { bigint: true })) !== fingerprint) fail('INVENTORY_SOURCE_CHANGED')
      if (actual !== digest) fail('INVENTORY_SHA_MISMATCH')
      checked.set(fingerprint, { stamp: fingerprint, size: stat.size, sha256: actual })
    } finally { await handle.close() }
  }
  for (const slot of input.slots) {
    try {
      if (!isSafeDatasetLogicalName(slot.problemId) || slot.problemId.includes('/')
        || !['STABLE', 'EVOLVING'].includes(slot.slot)
        || ![slot.datasetManifestHash, slot.graphHash, slot.judgeConfigHash].every(isDatasetDigest)) fail('INVENTORY_IDENTITY_INVALID')
      const identity = slot.problemId + ':' + slot.slot
      if (identities.has(identity)) fail('INVENTORY_SLOT_DUPLICATE')
      identities.add(identity)
      const manifestPath = path.join(root, '.dataset-manifests', slot.datasetManifestHash + '.json')
      const { handle, stat } = await openFile(manifestPath)
      let manifest: JudgeDatasetManifest
      try {
        if (stat.size > 4n * 1024n * 1024n) fail('INVENTORY_MANIFEST_TOO_LARGE')
        paths.set(manifestPath, stamp(stat))
        const buffer = Buffer.alloc(Number(stat.size) + 1)
        let offset = 0
        while (offset < buffer.length) {
          const { bytesRead } = await handle.read(buffer, offset, buffer.length - offset, offset)
          if (!bytesRead) break
          offset += bytesRead
        }
        if (offset !== Number(stat.size)) fail('INVENTORY_SOURCE_CHANGED')
        manifest = JSON.parse(buffer.subarray(0, offset).toString('utf8'))
        if (stamp(await handle.stat({ bigint: true })) !== stamp(stat)
          || stamp(await fs.promises.lstat(manifestPath, { bigint: true })) !== stamp(stat)) fail('INVENTORY_SOURCE_CHANGED')
      } finally { await handle.close() }
      if (!await verifyJudgeDatasetManifest(manifest)
        || manifest.manifestHash !== slot.datasetManifestHash || manifest.problemId !== slot.problemId
        || manifest.slot !== slot.slot || manifest.graphHash !== slot.graphHash
        || manifest.judgeConfigHash !== slot.judgeConfigHash) fail('INVENTORY_MANIFEST_MISMATCH')
      for (const file of manifest.files) {
        await fileEvidence(path.join(sources.get(slot.problemId) ?? root, slot.problemId, 'objects', file.objectSha256), file.size, file.objectSha256)
        const key = slot.problemId + ':' + file.objectSha256
        if (objects.has(key) && objects.get(key) !== BigInt(file.size)) fail('INVENTORY_SIZE_CONFLICT')
      }
      // 一份清单全部通过才把它纳入已核验集合。
      for (const file of manifest.files) objects.set(slot.problemId + ':' + file.objectSha256, BigInt(file.size))
      verified.push({ problemId: slot.problemId, slot: slot.slot, manifestHash: manifest.manifestHash,
        objectCount: manifest.objectCount, totalBytes: manifest.totalBytes })
    } catch (error) {
      const value = error as NodeJS.ErrnoException
      const message = error instanceof Error ? error.message : ''
      failures.push({ problemId: slot.problemId, slot: slot.slot, manifestHash: slot.datasetManifestHash,
        code: /^INVENTORY_[A-Z_]+$/.test(message) ? message
          : value.code === 'ENOENT' ? 'INVENTORY_FILE_MISSING' : 'INVENTORY_FILE_INVALID' })
    }
  }
  // 输出前重查挂载与所有已读取文件的指纹；不能把已变化的源数据报告为可导入。
  for (const [base, original] of roots) {
    const current = await fs.promises.lstat(base, { bigint: true })
    if (current.dev !== original.dev || current.ino !== original.ino
      || current.isSymbolicLink() || await fs.promises.realpath(base) !== base) fail('INVENTORY_VOLUME_MISMATCH')
  }
  for (const [target, fingerprint] of paths) {
    const current = await fs.promises.lstat(target, { bigint: true })
    if (current.isSymbolicLink() || stamp(current) !== fingerprint
      || await fs.promises.realpath(target) !== target) fail('INVENTORY_SOURCE_CHANGED')
  }
  const capacity = await fs.promises.statfs(root, { bigint: true })
  return {
    schemaVersion: 1, readOnly: true, generatedAt: new Date().toISOString(),
    device: input.expectedDevice, manifestCount: input.slots.length, verified, failures,
    physicalSourceVerified: failures.length === 0,
    // 这不是 Judge 当前认证库存，不能作为 READY、GC 或自动导入授权。
    importAllowed: false, uniqueObjectCount: objects.size,
    uniqueBytes: [...objects.values()].reduce((sum, size) => sum + size, 0n).toString(),
    totalBytes: (capacity.blocks * capacity.bsize).toString(),
    availableBytes: (capacity.bavail * capacity.bsize).toString(),
  }
}
