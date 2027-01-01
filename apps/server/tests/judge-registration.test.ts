import { createServer, type Server } from 'node:http'
import { once } from 'node:events'
import { WebSocket } from 'ws'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { JUDGE_CAPABILITIES, JUDGE_PROTOCOL_VERSION } from '@carits/oi-manager-judge-protocol'

vi.mock('../src/prisma', () => ({
  prisma: { judgeConnectionEvent: { create: vi.fn().mockResolvedValue({}) } },
}))
const replicaRegistration = vi.hoisted(() => vi.fn())
vi.mock('../src/modules/judge/application/judge-data-replica.service', async importOriginal => ({
  ...await importOriginal<typeof import('../src/modules/judge/application/judge-data-replica.service')>(),
  registerReplicaNode: replicaRegistration,
  disconnectReplicaNode: vi.fn().mockResolvedValue(undefined),
}))
vi.mock('../src/modules/testdata/application/testdata-inventory.service', async importOriginal => ({
  ...await importOriginal<typeof import('../src/modules/testdata/application/testdata-inventory.service')>(),
  markHomesStaleForJudgeConnection: vi.fn().mockResolvedValue(undefined),
}))

let server: Server
let url: string
let runtime: typeof import('../src/ws/judge')
const sockets: WebSocket[] = []

beforeAll(async () => {
  vi.stubEnv('NODE_ENV', 'test')
  vi.stubEnv('JUDGE_TOKEN', 'registration-test-only')
  vi.stubEnv('SKIP_JUDGE_RECOVERY', 'true')
  // 注册验证不启动消费者和恢复定时器，也不访问业务数据库。
  vi.spyOn(globalThis, 'setInterval').mockImplementation(() => ({ unref() { return this } }) as NodeJS.Timeout)
  runtime = await import('../src/ws/judge')
  server = createServer()
  runtime.initJudgeWebSocket(server)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('测试监听地址无效')
  url = `ws://127.0.0.1:${address.port}/ws/judge`
})

afterAll(async () => {
  for (const socket of sockets) socket.terminate()
  if (runtime) await runtime.drainJudgeWebSocket(0)
  if (server?.listening) await new Promise<void>(resolve => server.close(() => resolve()))
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
})

async function register(payload: unknown) {
  const socket = new WebSocket(url)
  sockets.push(socket)
  const messages: Array<{ type: string; payload?: Record<string, unknown> }> = []
  const response = new Promise<{ type: string; payload?: Record<string, unknown> }>((resolve, reject) => {
    socket.on('error', reject)
    socket.on('message', data => {
      const message = JSON.parse(data.toString())
      messages.push(message)
      if (message.type === 'auth_success') socket.send(JSON.stringify({ type: 'register', payload }))
      if (message.type === 'registered' || message.type === 'error') resolve(message)
    })
  })
  const closed = new Promise<number>(resolve => socket.on('close', code => resolve(code)))
  await once(socket, 'open')
  socket.send(JSON.stringify({ type: 'auth', payload: { token: 'registration-test-only' } }))
  return { socket, response, closed, messages }
}

const valid = {
  judgeId: 'independent-test-judge',
  judgeVersion: '1.0.0',
  protocolVersion: JUDGE_PROTOCOL_VERSION,
  languages: ['cpp17', 'python3'],
  capabilities: [...JUDGE_CAPABILITIES],
}

describe('independent Judge registration boundary', () => {
  it('rejects old clients before adding them to the registry', async () => {
    const { response, closed } = await register({ judgeId: 'old', languages: ['cpp17'] })
    expect((await response).payload?.code).toBe('JUDGE_PROTOCOL_INCOMPATIBLE')
    expect(await closed).toBe(1002)
    expect(runtime.getJudgeStatus()).toMatchObject({ totalJudges: 0, activeConsumers: 0 })
  })

  it('rejects unsupported protocol versions and missing capabilities', async () => {
    for (const payload of [
      { ...valid, protocolVersion: JUDGE_PROTOCOL_VERSION + 1 },
      { ...valid, capabilities: ['judge'] },
    ]) {
      const { response, closed } = await register(payload)
      expect((await response).payload?.code).toBe('JUDGE_PROTOCOL_INCOMPATIBLE')
      expect(await closed).toBe(1002)
    }
    expect(runtime.getJudgeStatus().totalJudges).toBe(0)
  })

  it('accepts the versioned runtime without starting database consumption', async () => {
    replicaRegistration.mockResolvedValueOnce('b737a31b-8e69-4f39-805a-8baab1781a82')
    const { response, socket, closed } = await register(valid)
    expect(await response).toEqual({ type: 'registered', payload: {
      judgeId: valid.judgeId,
      connectionId: expect.stringMatching(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/),
      processBootId: null,
      capabilities: [],
    } })
    expect(runtime.getJudgeStatus()).toMatchObject({ totalJudges: 1, activeConsumers: 0 })
    socket.close()
    await closed
    await vi.waitFor(() => expect(runtime.getJudgeStatus().totalJudges).toBe(0))
  })

  it('关闭暂时被旧会话占用的连接，让同一个 Judge 可以重新注册', async () => {
    replicaRegistration.mockRejectedValueOnce(new Error('JUDGE_ID_ALREADY_CONNECTED'))
    const rejected = await register(valid)
    expect(await rejected.closed).toBe(1013)
    expect(runtime.getJudgeStatus().totalJudges).toBe(0)

    replicaRegistration.mockResolvedValueOnce('67b30643-d60b-4088-9bf6-80091fdbe189')
    const retry = await register(valid)
    expect(await retry.response).toMatchObject({ type: 'registered', payload: { judgeId: valid.judgeId } })
    retry.socket.close()
    await retry.closed
    await vi.waitFor(() => expect(runtime.getJudgeStatus().totalJudges).toBe(0))
  })
})
