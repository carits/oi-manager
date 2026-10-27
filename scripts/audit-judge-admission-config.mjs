#!/usr/bin/env node

import fs from 'node:fs'

const envFile = process.env.JUDGE_ENV_FILE || '/etc/oi-manager-judge.env'
const enforce = process.argv.includes('--enforce')

function readEnv(file) {
  if (!fs.existsSync(file)) return {}
  const values = {}
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/)
    if (!match || match[1].startsWith('#')) continue
    values[match[1]] = match[2].replace(/^['"]|['"]$/g, '')
  }
  return values
}

const values = { ...readEnv(envFile), ...process.env }
const checks = [
  ['JUDGE_DATA_MODE', values.JUDGE_DATA_MODE || 'legacy_local', 'replicated'],
  ['JUDGE_HOME_MODE', values.JUDGE_HOME_MODE || 'observe', 'strict'],
  ['DATA_SYNC_MODE', values.DATA_SYNC_MODE || '', 'rsync'],
  ['DATA_SYNC_VERIFY_SHA256', values.DATA_SYNC_VERIFY_SHA256 || '', 'true'],
  ['JUDGE_DATA_VOLUME_ID', values.JUDGE_DATA_VOLUME_ID || '', 'configured'],
  ['JUDGE_DATA_MOUNT', values.JUDGE_DATA_MOUNT || '', 'configured'],
  ['DATA_SYNC_SOURCE', values.DATA_SYNC_SOURCE || '', 'configured'],
]

const results = checks.map(([name, actual, expected]) => ({
  name,
  actual: name.includes('SOURCE') && actual ? '[configured]' : actual,
  expected,
  passed: expected === 'configured' ? Boolean(actual) : actual === expected,
}))
const verified = results.every(result => result.passed)

const report = {
  schemaVersion: 1,
  generatedAt: new Date().toISOString(),
  evidenceScope: 'judge_configuration_only',
  envFile,
  status: verified ? 'verified' : 'blocked',
  strictAdmission: verified,
  checks: results,
  note: verified
    ? 'Configuration is eligible for strict data admission; task-level placement and readiness still require runtime probes.'
    : 'Strict data admission is not enabled or is missing required configuration; do not claim production strict admission.',
}

console.log(JSON.stringify(report, null, 2))
if (enforce && !verified) process.exit(1)
