import http from 'node:http'
import { prisma } from '../../src/prisma'
import { registerReplicaNode } from '../../src/modules/judge/application/judge-data-replica.service'
import { JUDGE_CAPABILITIES } from '@carits/oi-manager-judge-protocol'
import crypto from 'node:crypto'

const scope = new URL(process.env.TEST_DATABASE_URL || '')
if (scope.pathname !== '/oi_manager_single_home_v3_test_20261008' || scope.searchParams.get('schema') !== 'e2e'
  || process.env.DATABASE_URL !== process.env.TEST_DATABASE_URL) throw new Error('ISOLATED_DATABASE_REQUIRED')
const judgeId = process.argv[2]
if (!judgeId?.startsWith('cas-')) throw new Error('ISOLATED_JUDGE_REQUIRED')
const processBootId = crypto.randomUUID()
const server = http.createServer(async (request, response) => {
  if (request.method !== 'POST' || request.url !== '/register') { response.writeHead(404).end(); return }
  try {
    const connectionId = await registerReplicaNode({ judgeId, processBootId, judgeVersion: '1.2.0',
      protocolVersion: 3, capabilities: [...JUDGE_CAPABILITIES, 'dataset_replication_v1', 'single_home_capacity_v1'],
      languages: ['cpp17'] }, () => {})
    response.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ connectionId, processBootId }))
  } catch (error) {
    const code = error instanceof Error ? error.message : 'REGISTRATION_FAILED'
    response.writeHead(code === 'JUDGE_ID_ALREADY_CONNECTED' ? 409 : 500, { 'Content-Type': 'application/json' })
      .end(JSON.stringify({ code }))
  }
})
server.listen(0, '127.0.0.1', () => {
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('TEST_LISTENER_FAILED')
  console.log(JSON.stringify({ port: address.port, pid: process.pid }))
})
process.once('SIGTERM', () => {
  server.closeAllConnections()
  server.close(() => { void prisma.$disconnect().finally(() => process.exit(0)) })
})
