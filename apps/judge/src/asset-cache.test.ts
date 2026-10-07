import { afterEach, describe, expect, it } from 'vitest'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import http from 'node:http'
import type { JudgeAssetManifest } from '@oi-manager/shared'
import { prepareJudgeAssets } from './asset-cache'

const cleanup: Array<() => Promise<void>> = []
afterEach(async () => { for (const dispose of cleanup.splice(0)) await dispose() })
async function fixture(body = '42\n', response = body) {
  const root = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'judge-assets-test-'))
  cleanup.push(() => fs.promises.rm(root, { recursive: true, force: true }))
  let requests = 0
  const server = http.createServer((req, res) => {
    requests++
    if (req.headers['x-judge-asset-grant'] !== 'scoped-grant') { res.writeHead(403).end(); return }
    res.end(response)
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  cleanup.unshift(() => new Promise<void>(resolve => server.close(() => resolve())))
  const files = [{ name: 'nested/1.in', sha256: crypto.createHash('sha256').update(body).digest('hex'), size: Buffer.byteLength(body), grant: 'scoped-grant' }]
  const id = crypto.createHash('sha256').update(JSON.stringify(files.map(({ name, sha256, size }) => ({ name, sha256, size })))).digest('hex')
  const address = server.address() as { port: number }
  return { root, manifest: { id, files } satisfies JudgeAssetManifest, url: `ws://127.0.0.1:${address.port}`, requests: () => requests }
}

describe('跨机评测文件准备', () => {
  it('下载并校验后启用本地目录，第二次任务不下载', async () => {
    const f = await fixture()
    const local = await prepareJudgeAssets(f.manifest, f.root, f.url)
    expect(await fs.promises.readFile(path.join(local, 'nested/1.in'), 'utf8')).toBe('42\n')
    expect(await prepareJudgeAssets(f.manifest, f.root, f.url)).toBe(local)
    expect(f.requests()).toBe(1)
  })
  it('拒绝同大小但被篡改的数据，失败目录不启用', async () => {
    const f = await fixture('42\n', '43\n')
    await expect(prepareJudgeAssets(f.manifest, f.root, f.url)).rejects.toThrow('哈希')
    expect(fs.existsSync(path.join(f.root, 'sets', f.manifest.id))).toBe(false)
  })
  it('拒绝路径逃逸，不发起下载', async () => {
    const f = await fixture()
    f.manifest.files[0].name = '../outside'
    await expect(prepareJudgeAssets(f.manifest, f.root, f.url)).rejects.toThrow('清单无效')
    expect(f.requests()).toBe(0)
  })
  it('损坏的本地副本从已校验对象恢复，不重复下载', async () => {
    const f = await fixture()
    const local = await prepareJudgeAssets(f.manifest, f.root, f.url)
    const file = path.join(local, 'nested/1.in')
    await fs.promises.chmod(file, 0o600)
    await fs.promises.writeFile(file, '99\n')
    await prepareJudgeAssets(f.manifest, f.root, f.url)
    expect(await fs.promises.readFile(file, 'utf8')).toBe('42\n')
    expect(f.requests()).toBe(1)
  })
})
