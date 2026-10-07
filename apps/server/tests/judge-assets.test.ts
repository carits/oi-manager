import { afterEach, describe, expect, it, vi } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import express from 'express'
import request from 'supertest'
import { judgeAssetRouter } from '../src/modules/storage/judge-assets.routes'
import { createJudgeAssetManifest, openJudgeAsset } from '../src/modules/storage/judge-assets.service'

const roots: string[] = []
afterEach(async () => { vi.unstubAllEnvs(); for (const root of roots.splice(0)) await fs.promises.rm(root, { recursive: true, force: true }) })
async function fixture() {
  const root = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'judge-assets-server-test-'))
  roots.push(root)
  vi.stubEnv('TESTDATA_DIR', root)
  vi.stubEnv('JUDGE_ASSET_SECRET', 'test-signing-key-not-shared-with-judges-123456')
  const slot = path.join(root, 'problem/slots/stable')
  await fs.promises.mkdir(slot, { recursive: true })
  await fs.promises.writeFile(path.join(slot, '1.in'), '42\n')
  await fs.promises.writeFile(path.join(slot, 'checker.cpp'), 'checker-source')
  return { root, slot, manifest: await createJudgeAssetManifest(slot) }
}
describe('任务范围内的评测文件授权', () => {
  it('HTTP 入口拒绝匿名与普通用户令牌，只接受内容授权', async () => {
    const { manifest } = await fixture()
    const file = manifest.files[0]
    const app = express().use('/api/judge-assets', judgeAssetRouter)
    const url = `/api/judge-assets/${file.sha256}`
    expect((await request(app).get(url)).status).toBe(401)
    expect((await request(app).get(url).set('X-Judge-Asset-Grant', 'ordinary-user-token')).status).toBe(401)
    const response = await request(app).get(url).set('X-Judge-Asset-Grant', `${file.grant}`)
    expect(response.status).toBe(200)
    expect(response.body.toString()).toBe('42\n')
  })
  it('包含输入和 Checker，授权能读取准确内容', async () => {
    const f = await fixture()
    expect(f.manifest.files.map(file => file.name)).toEqual(['1.in', 'checker.cpp'])
    const file = f.manifest.files[0]
    const result = await openJudgeAsset(file.sha256, `${file.grant}`)
    const chunks: Buffer[] = []
    for await (const chunk of result.stream) chunks.push(Buffer.from(chunk))
    expect(Buffer.concat(chunks).toString()).toBe('42\n')
  })
  it('拒绝伪造授权以及将授权用于另一对象', async () => {
    const { manifest } = await fixture()
    await expect(openJudgeAsset(manifest.files[0].sha256, `${manifest.files[0].grant}x`)).rejects.toThrow('授权无效')
    await expect(openJudgeAsset(manifest.files[1].sha256, `${manifest.files[0].grant}`)).rejects.toThrow('授权无效')
  })
  it('拒绝过期授权与清单生成后被修改的文件', async () => {
    const f = await fixture()
    const file = f.manifest.files[0]
    const [encoded] = file.grant.split('.')
    const claims = JSON.parse(Buffer.from(encoded, 'base64url').toString())
    claims.expires = Date.now() - 1
    const expired = Buffer.from(JSON.stringify(claims)).toString('base64url')
    const signed = crypto.createHmac('sha256', process.env.JUDGE_ASSET_SECRET!).update(expired).digest('base64url')
    await expect(openJudgeAsset(file.sha256, `${expired}.${signed}`)).rejects.toThrow('授权无效')
    await fs.promises.writeFile(path.join(f.slot, file.name), '43\n')
    await expect(openJudgeAsset(file.sha256, `${file.grant}`)).rejects.toThrow('校验失败')
  })
  it('拒绝将根目录以外的目录作为任务来源', async () => {
    const f = await fixture()
    await expect(createJudgeAssetManifest(path.dirname(f.root))).rejects.toThrow('正式存储范围')
  })
})
