import express from 'express'
import request from 'supertest'
import { beforeEach, describe, expect, it, vi } from 'vitest'
const mocks = vi.hoisted(() => ({ manage: vi.fn(), readiness: vi.fn(), snapshot: vi.fn() }))
vi.mock('../src/middleware/auth', () => ({
  authenticate(req: any, res: any, next: any) {
    const role = req.header('x-test-role')
    if (!role) return res.status(401).json({ success: false })
    req.user = { accountRole: role, userId: 'authenticated-actor' }; next()
  },
}))
vi.mock('../src/modules/judge/application/judge-node-management.service', () => ({ manageJudgeNode: mocks.manage }))
vi.mock('../src/modules/judge/application/judge-cluster.service', () => ({
  judgeClusterSnapshot: mocks.snapshot, contestReplicaReadiness: mocks.readiness, currentDatasetManifests: vi.fn(),
}))
import { adminDataRouter } from '../src/routes/admin-data'
import { ContestInfrastructureError } from '../src/modules/judge/application/contest-home-readiness.service'
const app = express(); app.use(express.json()); app.use('/admin', adminDataRouter)
beforeEach(() => { vi.clearAllMocks(); mocks.manage.mockResolvedValue({ drained: false }); mocks.readiness.mockResolvedValue({ ready: false, dataReady: true }); mocks.snapshot.mockResolvedValue({ schemaVersion: 2 }) })
describe('评测基础设施固定管理员路由', () => {
  it('匿名和普通用户不能读取或执行管理操作', async () => {
    expect((await request(app).get('/admin/judge-cluster')).status).toBe(401)
    expect((await request(app).post('/admin/judge-nodes/a/capacity').set('x-test-role', 'user').send({})).status).toBe(403)
    expect(mocks.manage).not.toHaveBeenCalled()
  })
  it.each([
    ['enable-new-homes', 'ENABLE_NEW_HOMES'], ['pause-new-homes', 'PAUSE_NEW_HOMES'],
    ['capacity', 'CONFIGURE_CAPACITY'], ['drain', 'DRAIN'], ['resume-execution', 'RESUME_EXECUTION'], ['retry-home-sync', 'RETRY_HOME_SYNC'],
  ])('固定动作 %s 不接受请求伪造 actor、节点或动作', async (path, action) => {
    const res = await request(app).post('/admin/judge-nodes/real-node/' + path).set('x-test-role', 'platform_admin')
      .send({ action: 'DELETE_ALL', actorUserId: 'forged', judgeId: 'forged', reason: '测试确认', confirmation: { confirmed: true, judgeId: 'real-node', action } })
    expect(res.status).toBe(200)
    expect(mocks.manage).toHaveBeenCalledWith(expect.objectContaining({ action, actorUserId: 'authenticated-actor', judgeId: 'real-node' }))
  })
  it('只读规划错误返回明确状态，内部异常不泄露路径和原始错误', async () => {
    mocks.readiness.mockRejectedValueOnce(new ContestInfrastructureError(400, '比赛容量规划参数不正确'))
    expect((await request(app).post('/admin/contests/713/infrastructure-readiness').set('x-test-role', 'super_admin').send({ extra: true })).status).toBe(400)
    mocks.readiness.mockRejectedValueOnce(new Error('/private/secret'))
    const res = await request(app).get('/admin/contests/713/infrastructure-readiness').set('x-test-role', 'platform_admin')
    expect(res.status).toBe(500); expect(JSON.stringify(res.body)).not.toContain('secret')
    mocks.manage.mockRejectedValueOnce(new Error('constructor'))
    expect((await request(app).post('/admin/judge-nodes/a/drain').set('x-test-role', 'platform_admin').send({})).status).toBe(500)
  })
  it('节点确认错误是可读400，不返回内部错误码', async () => {
    mocks.manage.mockRejectedValueOnce(new Error('JUDGE_NODE_CONFIRMATION_REQUIRED'))
    const res = await request(app).post('/admin/judge-nodes/a/drain').set('x-test-role', 'platform_admin').send({})
    expect(res.status).toBe(400); expect(res.body.message).toBe('请确认本次节点操作')
  })
})
