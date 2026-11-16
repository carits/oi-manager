import assert from 'node:assert/strict'
import { chmod, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { syncOpsAgentConfig } from './sync-ops-agent-config.mjs'

test('syncs endpoint and token atomically when the desired revision changes', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'oi-ops-sync-'))
  const configFile = path.join(directory, 'agent.json')
  const tokenFile = path.join(directory, 'agent.token')
  const syncTokenFile = path.join(directory, 'sync.token')
  const stateDir = path.join(directory, 'state')
  await writeFile(configFile, `${JSON.stringify({ nodeId: 'apiA', environment: 'production', endpoint: 'https://old.example.test/ingest', token: 'must-not-be-in-agent-json', secretRoot: directory, secretRef: 'agent.token' })}\n`)
  await writeFile(tokenFile, 'old-token\n')
  await writeFile(syncTokenFile, 'sync-token\n')
  await chmod(tokenFile, 0o600)
  await chmod(syncTokenFile, 0o600)

  const originalFetch = globalThis.fetch
  const calls = []
  globalThis.fetch = async (_url, options = {}) => {
    calls.push({ url: String(_url), options })
    const url = String(_url)
    const data = url.includes('/desired')
      ? { environment: 'production', nodeId: 'apiA', endpoint: 'https://new.example.test/ingest', token: 'new-token', revision: 2 }
      : { environment: 'production', nodeId: 'apiA', revision: 2, applyStatus: 'applied' }
    return new Response(JSON.stringify({ success: true, data }), { status: 200, headers: { 'content-type': 'application/json' } })
  }
  try {
    const result = await syncOpsAgentConfig({
      OPS_REPORTING_API_ORIGIN: 'http://127.0.0.1:3002',
      OPS_REPORTING_ENVIRONMENT: 'production',
      OPS_REPORTING_NODE_ID: 'apiA',
      OPS_REPORTING_AGENT_CONFIG: configFile,
      OPS_REPORTING_AGENT_TOKEN_FILE: tokenFile,
      OPS_REPORTING_SYNC_TOKEN_FILE: syncTokenFile,
      OPS_REPORTING_STATE_DIR: stateDir,
      OPS_REPORTING_SKIP_SYSTEMCTL: 'true',
    })
    assert.equal(result.changed, true)
    const updatedConfig = await readFile(configFile, 'utf8')
    assert.match(updatedConfig, /new\.example\.test/)
    assert.doesNotMatch(updatedConfig, /must-not-be-in-agent-json/)
    assert.equal((await readFile(tokenFile, 'utf8')).trim(), 'new-token')
    assert.equal(calls.length, 2)
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('refuses to send the machine Token to a remote API origin', async () => {
  await assert.rejects(
    syncOpsAgentConfig({
      OPS_REPORTING_API_ORIGIN: 'https://ops.example.test',
      OPS_REPORTING_ENVIRONMENT: 'production',
      OPS_REPORTING_NODE_ID: 'apiA',
      OPS_REPORTING_AGENT_CONFIG: 'agent.json',
      OPS_REPORTING_SYNC_TOKEN_FILE: 'sync.token',
    }),
    /回环地址/,
  )
})
