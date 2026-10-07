import fs from 'node:fs'
import { spawnSync } from 'node:child_process'
const [name, ...args] = process.argv.slice(2)
fs.appendFileSync(process.env.FIXTURE_COMMAND_LOG, JSON.stringify({ name, args }) + '\n')
const text = args.join(' ')
const output = value => console.log(typeof value === 'string' ? value : JSON.stringify(value))
const fail = () => process.exit(1)
if (/^(stop|restart|daemon-reload|enable|disable|kill)$/.test(args[0] || '')) throw new Error('Fixture forbids mutating commands')
if (name === 'sudo') fail()
if (name === 'docker') {
  if (text.includes('oi-judge')) fail()
  if (args[0] === 'inspect') {
    if (text.includes('--format')) output('healthy')
    else output([{ HostConfig: { RestartPolicy: { Name: process.env.FIXTURE_BAD_DATABASE ? 'no' : 'unless-stopped' } } }])
  } else if (args[0] === 'exec' && process.env.FIXTURE_DB_DOWN === '1') fail()
  else output('fixture postgres')
} else if (name === 'systemctl') {
  if (text.includes('oi-manager-judge')) fail()
  if (args[0] === 'show') {
    const unit = args[1]
    let values
    if (unit.endsWith('.timer')) {
      const trigger = {
        monitor: 'monitor', 'backup-db': 'backup-db', 'backup-assets': 'backup-assets',
        'verify-db': 'verify-db', 'verify-assets': 'verify-assets', 'security-baseline': 'security-baseline',
      }[unit.replace(/^oi-manager-/, '').replace(/\.timer$/, '')]
      values = { ActiveState: 'active', UnitFileState: 'enabled', Persistent: 'yes', Triggers: 'oi-manager-operations@' + trigger + '.service', NextElapseUSecRealtime: 'fixture' }
    } else if (unit.startsWith('oi-manager-operations@')) {
      values = { MemoryMax: 1536 * 1024 ** 2, TasksMax: '512', LimitNOFILE: '65536', TimeoutStartUSec: '2h',
        NoNewPrivileges: 'yes', User: 'ecs-user', Group: 'ecs-user', Result: 'success', Requires: '', Wants: 'docker.service' }
    } else {
      const api = unit.includes('server@')
      const worker = /worker|executor/.test(unit)
      const router = unit.includes('api-router')
      values = { MemoryMax: (router ? 128 : worker ? 768 : 1024) * 1024 ** 2,
        TasksMax: router ? '128' : api ? '512' : '256', LimitNOFILE: '65536', TimeoutStopUSec: router ? '30s' : '45s',
        StartLimitBurst: '10', StartLimitIntervalUSec: '1min', Requires: api || worker ? 'docker.service' : '',
        ExecStartPre: api || worker ? '/fixture/scripts/wait-runtime-dependencies.sh database' : '',
        MainPID: process.env.FIXTURE_PID, NRestarts: '0', Result: 'success' }
    }
    if (process.env.FIXTURE_BAD_UNIT === unit) values.MemoryMax = 1
    if (text.includes('--value')) {
      const key = args.find(x => x.startsWith('--property=')).slice(11)
      output(values[key] ?? '')
    } else output(Object.entries(values).map(([key, value]) => key + '=' + value).join('\n'))
  } else if (text.includes('missing-operation')) fail()
} else if (name === 'curl') {
  if (/127\.0\.0\.1:18\d{3}\//.test(text)) {
    const result = spawnSync('/usr/bin/curl', args, { stdio: 'inherit' })
    process.exit(result.status ?? 1)
  }
  if (/:5050(?:\/|$)/.test(text) || /127\.0\.0\.1:[12]\//.test(text)) fail()
  else if (text.includes('/api/health')) output({ schemaVersion: 1, status: 'ok', service: 'api', success: true, timestamp: new Date().toISOString() })
  else if (text.includes('/api/readiness')) output({ schemaVersion: 1, status: 'ready', service: 'api', dependencies: { database: { status: 'ready' } } })
  else output('fixture web')
} else if (name === 'pnpm') {
  const snapshot = { schemaVersion: 1, generatedAt: new Date().toISOString(), nodes: [{ judgeId: 'fixture', connected: true, lastSeenAt: new Date().toISOString() }], replicas: {}, waitingForTasks: [], alerts: [] }
  if (text.includes('judge-cluster-snapshot.ts') && process.env.FIXTURE_CLUSTER_STALE === '1') {
    snapshot.nodes[0].lastSeenAt = '2000-01-01T00:00:00.000Z'
    snapshot.nodes[0].connected = false
    snapshot.alerts = ['JUDGE_CONNECTION_PROJECTION_STALE']
    output(snapshot)
    if (args.includes('--enforce')) fail()
  } else output(text.includes('judge-cluster-snapshot.ts') ? snapshot : { ok: true })
} else if (name === 'ss') output('LISTEN 0 511 127.0.0.1:5432 0.0.0.0:*')
else if (name === 'df') output('Filesystem 1024-blocks Used Available Capacity Mounted\nfixture 1000000 1000 999000 1% /fixture')
else output('fixture ' + name)
