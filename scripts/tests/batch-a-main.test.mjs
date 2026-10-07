import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { spawnSync } from 'node:child_process'
import { fixture } from './batch-a-fixture.mjs'

function success(result) { assert.equal(result.status, 0, result.stdout + result.stderr + String(result.error || '')) }
function noLocalJudge(f) {
  const unexpected = f.commands().filter(row => row.args.some(arg => /oi-manager-judge|oi-judge|:5050|judge-metrics|\/etc\/oi-manager-judge\.env/.test(arg)))
  assert.deepEqual(unexpected, [])
}
test('Main limits/security audit succeeds without local Judge and retains platform limits', () => {
  const f = fixture()
  try {
    success(f.run('scripts/audit-runtime-limits.mjs'))
    success(f.run('scripts/audit-runtime-security.mjs', { RUNTIME_JUDGE_ENV: '/nonexistent/judge.env' }))
    assert.notEqual(f.run('scripts/audit-runtime-limits.mjs', { FIXTURE_BAD_DATABASE: '1' }).status, 0)
    assert.notEqual(f.run('scripts/audit-runtime-limits.mjs', { FIXTURE_BAD_UNIT: 'oi-manager-worker.service' }).status, 0)
    fs.chmodSync(f.env.RUNTIME_SERVER_ENV, 0o666)
    assert.notEqual(f.run('scripts/audit-runtime-security.mjs').status, 0)
    noLocalJudge(f)
  } finally { f.cleanup() }
})
test('Main monitor requires logical health but never local Judge/container/5050', () => {
  const f = fixture()
  try {
    success(f.run('scripts/monitor-services.sh', { NODE_ENV: 'production' }))
    const failed = f.run('scripts/monitor-services.sh', { NODE_ENV: 'production', FIXTURE_CLUSTER_STALE: '1' })
    assert.notEqual(failed.status, 0)
    assert.match(fs.readFileSync(f.env.MONITOR_STATE_FILE, 'utf8'), /failed:judge-cluster/)
    success(f.run('scripts/monitor-services.sh', { NODE_ENV: 'production', FIXTURE_CLUSTER_STALE: '1', MONITOR_JUDGE_CLUSTER_CHECK: '0' }))
    assert.notEqual(f.run('scripts/monitor-services.sh', { NODE_ENV: 'production', MONITOR_JUDGE_CLUSTER_CHECK: 'auto' }).status, 0)
    assert.notEqual(f.run('scripts/monitor-services.sh', { NODE_ENV: 'production', FIXTURE_DB_DOWN: '1' }).status, 0)
    noLocalJudge(f)
  } finally { f.cleanup() }
})
test('Main dependency wait checks only PostgreSQL; smoke needs explicit independent checkout', () => {
  const f = fixture()
  try {
    success(f.run('scripts/wait-runtime-dependencies.sh', {}, ['database']))
    assert.equal(f.run('scripts/wait-runtime-dependencies.sh', {}, ['judge']).status, 2)
    assert.notEqual(f.run('scripts/smoke-go-judge.mjs', { JUDGE_ROOT: '' }).status, 0)
    assert.notEqual(f.run('scripts/smoke-go-judge.mjs', { JUDGE_ROOT: f.root }).status, 0)
    noLocalJudge(f)
  } finally { f.cleanup() }
})
test('Main incident verifier retains required evidence and excludes Judge-local artifacts', () => {
  const f = fixture()
  try {
    success(f.run('scripts/verify-incident-evidence.sh', { NODE_ENV: 'production' }))
    const cli = f.commands().find(row => row.name === 'pnpm' && row.args.includes('scripts/judge-cluster-snapshot.ts'))
    assert.ok(cli)
    assert.equal(cli.args.includes('--enforce'), false)
    noLocalJudge(f)
    success(f.run('scripts/capture-incident-evidence.sh', { INCIDENT_JUDGE_CLUSTER_CHECK: '0' }))
    const archive = fs.readdirSync(f.env.INCIDENT_EVIDENCE_DIR).find(name => name.endsWith('.tar.gz'))
    const contents = spawnSync('tar', ['-xOzf', path.join(f.env.INCIDENT_EVIDENCE_DIR, archive), './application/judge-cluster.json'], { encoding: 'utf8' })
    success(contents)
    assert.equal(JSON.parse(contents.stdout).status, 'disabled')
  } finally { f.cleanup() }
})
test('Main log archive retains platform evidence without touching Judge-local units or containers', () => {
  const f = fixture()
  try {
    const spool = path.join(f.root, 'log-spool')
    const upload = path.join(f.root, 'fixture-upload.sh')
    const verify = path.join(f.root, 'fixture-verify.sh')
    const remote = path.join(f.root, 'fixture-archive-remote')
    fs.mkdirSync(remote)
    fs.writeFileSync(upload, '#!/bin/sh\ncp -- "$LOG_ARCHIVE_PATH" "' + remote + '/$LOG_ARCHIVE_NAME"\ncp -- "$LOG_ARCHIVE_CHECKSUM_PATH" "' + remote + '/$LOG_ARCHIVE_NAME.sha256"\n', { mode: 0o755 })
    fs.writeFileSync(verify, '#!/bin/sh\n[ "$(sha256sum "' + remote + '/$LOG_ARCHIVE_NAME" | cut -d " " -f 1)" = "$LOG_ARCHIVE_SHA256" ]\n', { mode: 0o755 })
    success(f.run('scripts/archive-operations-logs.sh', {
      LOG_ARCHIVE_SPOOL_DIR: spool, LOG_ARCHIVE_LOCK_FILE: path.join(f.temporary, 'archive.lock'),
      LOG_ARCHIVE_COMMAND: upload, LOG_ARCHIVE_VERIFY_COMMAND: verify,
    }))
    const name = fs.readdirSync(spool).find(name => name.endsWith('.tar.gz'))
    assert.ok(name)
    assert.ok(fs.existsSync(path.join(spool, name + '.uploaded')))
    const list = spawnSync('tar', ['-tzf', path.join(spool, name)], { encoding: 'utf8' })
    success(list)
    for (const required of ['./manifest.txt', './journal/oi-manager-worker.service.log',
      './journal/oi-manager-executor@1.service.log', './journal/oi-manager-operations@monitor.service.log',
      './docker/oi-postgres.log']) assert.ok(list.stdout.split('\n').includes(required), required)
    assert.doesNotMatch(list.stdout, /oi-manager-judge|oi-judge|judge-metrics/)
    noLocalJudge(f)
  } finally { f.cleanup() }
})
