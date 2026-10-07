import path from 'node:path'
import { createRequire } from 'node:module'
import { randomUUID } from 'node:crypto'

const root = path.resolve(process.argv[2])
const server = createRequire(path.join(root, 'server/package.json'))
const judge = createRequire(path.join(root, 'judge/package.json'))
for (const require of [server, judge]) {
  for (const name of Object.keys(require('./package.json').dependencies)) require.resolve(name)
}
const { PrismaClient } = server('@prisma/client')
const prisma = new PrismaClient()
await prisma.$disconnect()
// 仅加载模块，不建立连接；使用一次性隔离身份，不能读取业务凭据。
process.env.JUDGE_TOKEN = randomUUID()
process.env.JUDGE_ID = 'isolated-release-probe'
process.env.SERVER_URL = 'ws://127.0.0.1:1'
judge('./dist/client.js')
const web = createRequire(path.join(root, 'web/apps/web/server.js'))
web.resolve('next/package.json')
console.log('RELEASE_RUNTIME_DEPENDENCIES_OK')
