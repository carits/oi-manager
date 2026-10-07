import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn, spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const sourceRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
export function fixture() {
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'main-batch-a-'))
  const root = path.join(temporary, 'main')
  const bin = path.join(temporary, 'bin')
  fs.mkdirSync(bin, { recursive: true })
  fs.mkdirSync(root, { recursive: true })
  fs.cpSync(path.join(sourceRoot, 'scripts'), path.join(root, 'scripts'), { recursive: true })
  for (const dir of ['.run', 'apps/web/.next-current', 'apps/server', 'backups', 'assets/snapshots', 'security', 'systemd', 'nginx']) {
    fs.mkdirSync(path.join(root, dir), { recursive: true })
  }
  fs.writeFileSync(path.join(root, 'apps/web/.next-current/BUILD_ID'), 'fixture')
  fs.writeFileSync(path.join(root, '.run/api-active-upstream'), '3302')
  fs.writeFileSync(path.join(root, 'backups/oi_manager_fixture.dump'), 'fixture')
  const envFile = path.join(root, 'apps/server/.env')
  fs.writeFileSync(envFile, 'JWT_SECRET=' + 'j'.repeat(32) + '\nJUDGE_TOKEN=' + 't'.repeat(32) +
    '\nACCOUNT_ENCRYPT_KEY=' + 'a'.repeat(64) + '\nCORS_ORIGINS=https://example.invalid\nAPP_ENV=production\nCOOKIE_SECURE=true\n', { mode: 0o600 })
  const driver = path.join(root, 'scripts/tests/batch-a-command-fixture.mjs')
  const serviceProcess = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { env: { ...process.env, NODE_ENV: 'production' }, stdio: 'ignore' })
  for (const name of ['docker', 'systemctl', 'journalctl', 'curl', 'pnpm', 'ss', 'sudo', 'df', 'dmesg', 'last', 'free', 'ps', 'uptime']) {
    fs.writeFileSync(path.join(bin, name), '#!/bin/sh\nexec "' + process.execPath + '" "' + driver + '" "' + name + '" "$@"\n', { mode: 0o755 })
  }
  const env = {
    ...process.env, PATH: bin + path.delimiter + process.env.PATH,
    FIXTURE_ROOT: root, FIXTURE_COMMAND_LOG: path.join(temporary, 'commands.jsonl'),
    RUNTIME_SERVER_ENV: envFile, MONITOR_BACKUP_DIR: path.join(root, 'backups'),
    MONITOR_STATE_FILE: path.join(root, '.run/monitor.state'),
    MONITOR_RESTART_STATE_FILE: path.join(root, '.run/restarts.state'),
    MONITOR_LOCK_FILE: path.join(temporary, 'monitor.lock'), MONITOR_INCIDENT_CAPTURE_COMMAND: '',
    MONITOR_METRICS_CHECK: '0', MONITOR_OPERATIONAL_STATE_CHECK: '1',
    MONITOR_RESTORE_VERIFY_CHECK: '0', MONITOR_ASSET_BACKUP_CHECK: '0', MONITOR_SECURITY_BASELINE_CHECK: '0',
    INCIDENT_EVIDENCE_DIR: path.join(root, 'incidents'), INCIDENT_EVIDENCE_LOCK_FILE: path.join(temporary, 'incident.lock'),
    INCIDENT_BACKUP_DIR: path.join(root, 'backups'), INCIDENT_ASSET_DIR: path.join(root, 'assets'),
    INCIDENT_SECURITY_DIR: path.join(root, 'security'), INCIDENT_SYSTEMD_DIR: path.join(root, 'systemd'),
    INCIDENT_NGINX_DIR: path.join(root, 'nginx'),
    INCIDENT_VERIFY_FIXTURE: '1', OPERATIONS_OBSERVABILITY_FIXTURE: '1',
    FIXTURE_PID: String(serviceProcess.pid), OI_DEPENDENCY_WAIT_SECONDS: '1',
  }
  return {
    root, env, temporary,
    run(script, extra = {}, args = []) {
      return spawnSync(script.endsWith('.sh') ? 'bash' : process.execPath, [path.join(root, script), ...args],
        { cwd: root, env: { ...env, ...extra }, encoding: 'utf8', timeout: 60_000 })
    },
    commands() { return fs.readFileSync(env.FIXTURE_COMMAND_LOG, 'utf8').trim().split('\n').filter(Boolean).map(JSON.parse) },
    cleanup() { serviceProcess.kill(); fs.rmSync(temporary, { recursive: true, force: true }) },
  }
}
