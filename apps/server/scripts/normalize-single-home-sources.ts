import fs from 'node:fs/promises'
import path from 'node:path'
import crypto from 'node:crypto'
import { execFileSync } from 'node:child_process'
import dotenv from 'dotenv'
import { auditPhysicalDatasetSource } from '../src/modules/judge/application/judge-physical-inventory.audit'

// 仅在显式维护窗口内规范化已审计的旧源，不写业务表，也不跟随其他链接。
async function main() {
  const args = process.argv.slice(2)
  const value = (key: string) => {
    const index = args.indexOf(key)
    if (index < 0 || !args[index + 1]) throw new Error('缺少参数 ' + key)
    return args[index + 1]
  }
  const root = path.resolve(value('--source'))
  const mapping = JSON.parse(await fs.readFile(value('--object-sources'), 'utf8')) as Array<{ root: string; problemIds: string[] }>
  const expectedDevice = value('--expected-device')
  const env = dotenv.parse(await fs.readFile(value('--env-file')))
  if (!env.DATABASE_URL || root !== value('--source') || path.basename(root) !== 'testdata'
    || !root.startsWith('/data/') || mapping.length !== 1
    || mapping[0].root !== path.join(path.dirname(root), 'uploads', 'testdata')
    || !Array.isArray(mapping[0].problemIds) || !mapping[0].problemIds.length
    || new Set(mapping[0].problemIds).size !== mapping[0].problemIds.length
    || mapping[0].problemIds.some(id => !/^[A-Za-z0-9_-]+$/.test(id))) throw new Error('迁移范围不合法')
  process.env.DATABASE_URL = env.DATABASE_URL
  const { prisma } = await import('../src/prisma')
  try {
    const select = { problemId: true, slot: true, datasetManifestHash: true, graphHash: true, judgeConfigHash: true, fencingToken: true } as const
    const slots = () => prisma.problemTestSetSlot.findMany({ select, orderBy: [{ problemId: 'asc' }, { slot: 'asc' }] })
    const before = await slots()
    if (before.some(slot => !slot.datasetManifestHash)) throw new Error('存在无清单槽')
    const identities = before.map(slot => ({ ...slot, datasetManifestHash: slot.datasetManifestHash! }))
    const original = await auditPhysicalDatasetSource({ root, expectedDevice, slots: identities, objectSources: mapping })
    if (!original.physicalSourceVerified) throw new Error('迁移前物理审计未通过')
    if (!args.includes('--apply')) { console.log(JSON.stringify({ apply: false, original }, null, 2)); return }
    if (value('--confirm-source') !== root || !value('--reason').trim()) throw new Error('必须确认源目录和迁移原因')
    const services = ['oi-manager-server@3302.service', 'oi-manager-server@3303.service',
      'oi-manager-executor@1.service', 'oi-manager-worker.service', 'oi-manager-judge.service']
    const maintenance = () => {
      for (const service of services) {
        const status = execFileSync('systemctl', ['show', service, '-p', 'ActiveState', '--value'], { encoding: 'utf8' }).trim()
        if (!['inactive', 'failed'].includes(status)) throw new Error('请先停止写入服务：' + service)
      }
    }
    maintenance()
    if (await prisma.problemTestSetWriter.count({ where: { status: { notIn: ['SUCCEEDED', 'CANCELLED', 'FAILED'] } } }))
      throw new Error('存在未完成 Writer，禁止规范化源')
    const run = path.join(root, '.source-normalization', crypto.randomUUID())
    await fs.mkdir(run, { recursive: true, mode: 0o700 })
    const fingerprint = async (directory: string) => {
      const rows: Array<[string, string]> = []
      const walk = async (dir: string) => {
        for (const entry of (await fs.readdir(dir)).sort()) {
          const file = path.join(dir, entry), stat = await fs.lstat(file, { bigint: true })
          if (stat.isSymbolicLink() || stat.dev.toString() !== expectedDevice) throw new Error('源包含非实体同卷路径')
          if (stat.isDirectory()) await walk(file)
          else if (stat.isFile()) rows.push([path.relative(directory, file), crypto.createHash('sha256').update(await fs.readFile(file)).digest('hex')])
          else throw new Error('源包含特殊文件')
        }
      }
      await walk(directory)
      return crypto.createHash('sha256').update(JSON.stringify(rows)).digest('hex')
    }
    const staged: Array<{ id: string; source: string; target: string; staged: string; saved: string; digest: string }> = []
    for (const id of mapping[0].problemIds) {
      const source = path.join(mapping[0].root, id), target = path.join(root, id)
      if (!(await fs.lstat(target)).isSymbolicLink() || await fs.realpath(target) !== source
        || await fs.realpath(source) !== source) throw new Error('旧源映射已变化：' + id)
      const digest = await fingerprint(source), copy = path.join(run, id + '.staged')
      await fs.cp(source, copy, { recursive: true, dereference: false, errorOnExist: true, force: false })
      if (digest !== await fingerprint(source) || digest !== await fingerprint(copy)) throw new Error('复制期间源已变化：' + id)
      staged.push({ id, source, target, staged: copy, saved: path.join(run, id + '.original-link'), digest })
    }
    if (JSON.stringify(before) !== JSON.stringify(await slots())) throw new Error('复制期间槽身份已变化')
    maintenance()
    const swapped: typeof staged = []
    try {
      for (const entry of staged) {
        if (entry.digest !== await fingerprint(entry.source) || await fs.realpath(entry.target) !== entry.source)
          throw new Error('切换前源已变化：' + entry.id)
        await fs.rename(entry.target, entry.saved)
        try { await fs.rename(entry.staged, entry.target) } catch (error) { await fs.rename(entry.saved, entry.target); throw error }
        swapped.push(entry)
      }
      execFileSync('sync', ['-f', root])
      const after = await auditPhysicalDatasetSource({ root, expectedDevice, slots: identities })
      if (!after.physicalSourceVerified || JSON.stringify(before) !== JSON.stringify(await slots())) throw new Error('规范化后核验失败')
      const record = { completed: true, reason: value('--reason'), generatedAt: new Date().toISOString(), root, expectedDevice, entries: staged, after }
      const audit = await fs.open(path.join(run, 'audit.json'), 'wx', 0o600)
      try { await audit.writeFile(JSON.stringify(record, null, 2)); await audit.sync() } finally { await audit.close() }
      const directory = await fs.open(root, 'r')
      try { await directory.sync() } finally { await directory.close() }
      console.log(JSON.stringify({ completed: true, audit: path.join(run, 'audit.json'), count: staged.length, after }, null, 2))
    } catch (error) {
      for (const entry of swapped.reverse()) {
        await fs.rename(entry.target, entry.staged)
        await fs.rename(entry.saved, entry.target)
      }
      throw error
    }
  } finally { await prisma.$disconnect() }
}
main().catch(error => { console.error(error instanceof Error ? error.message.replace(/postgres(?:ql)?:\/\/[^@\s]+@/gi, 'postgresql://***@') : '源规范化失败'); process.exitCode = 1 })
