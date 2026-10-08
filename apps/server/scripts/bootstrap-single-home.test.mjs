import { test } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { fileURLToPath } from 'node:url'

const execute = promisify(execFile)
const script = fileURLToPath(new URL('./bootstrap-single-home.ts', import.meta.url))
test('逐题导入使用现有登录 Cookie 和对应 Origin，不发送 Bearer', async () => {
  let received
  const server = http.createServer((req, res) => {
    received = { cookie: req.headers.cookie, authorization: req.headers.authorization, origin: req.headers.origin, url: req.url }
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ success: true, data: [] }))
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const base = 'http://127.0.0.1:' + server.address().port
  try {
    await assert.rejects(execute(process.execPath, ['--import', 'tsx', script,
      '--base-url', base, '--judge-id', 'judge-fixture', '--confirm-current-source'], {
      env: { ...process.env, JUDGE_ADMIN_SESSION: 'fixture.admin.session' }, timeout: 10000,
    }), error => {
      assert.match(error.stderr, /没有可导入的当前数据清单/)
      assert.doesNotMatch(error.stderr, /fixture.admin.session/)
      return true
    })
    assert.deepEqual(received, { cookie: 'oi_session=fixture.admin.session', authorization: undefined,
      origin: base, url: '/api/admin/data/judge-datasets/current' })
  } finally { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)) }
})
test('缺少会话时拒绝运行，不恢复旧 Bearer 认证', async () => {
  await assert.rejects(execute(process.execPath, ['--import', 'tsx', script,
    '--base-url', 'http://127.0.0.1:9', '--judge-id', 'judge-fixture', '--confirm-current-source'], {
    env: { ...process.env, JUDGE_ADMIN_SESSION: '', JUDGE_ADMIN_BEARER: 'obsolete.fixture' }, timeout: 10000,
  }), error => {
    assert.match(error.stderr, /必须提供管理员环境令牌/)
    assert.doesNotMatch(error.stderr, /obsolete.fixture|fetch failed/)
    return true
  })
})
