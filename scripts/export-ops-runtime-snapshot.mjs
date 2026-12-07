#!/usr/bin/env node
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

const [activeFile, outputPath] = process.argv.slice(2)
if (!activeFile || !outputPath || process.argv.length !== 4) {
  throw new Error('用法: export-ops-runtime-snapshot.mjs <活动 API 槽文件> <平台快照文件>')
}

const port = fs.readFileSync(activeFile, 'utf8').trim()
if (!['3302', '3303'].includes(port)) throw new Error('活动 API 槽无效')
const workingDirectory = execFileSync('systemctl', [
  'show', `oi-manager-server@${port}.service`, '--property=WorkingDirectory', '--value',
], { encoding: 'utf8' }).trim()
// 只允许已知工作目录形态，不因正式发布迁入 /opt 而丢失监控。
const allowedDirectory = /^\/data\/oi-manager-[a-zA-Z0-9_-]+\/apps\/server$/.test(workingDirectory)
  || /^\/opt\/oi-manager\/releases\/(?:main|develop)-[a-f0-9]{12}-[0-9]{14}\/apps\/server$/.test(workingDirectory)
if (!allowedDirectory) {
  throw new Error('活动 API 工作目录无效')
}
const metricsPath = path.join(path.dirname(path.dirname(workingDirectory)), '.run', `metrics-${port}.json`)
let metrics = null
try {
  metrics = JSON.parse(fs.readFileSync(metricsPath, 'utf8'))
} catch {
  // 指标暂缺时仍输出过期状态，避免平台继续显示上一次的健康数值。
}
const generatedAt = metrics?.generatedAt
const ageMs = Date.now() - Date.parse(generatedAt)
const available = metrics?.schemaVersion >= 2
  && Number.isFinite(ageMs)
  && ageMs >= 0
  && ageMs <= 10 * 60_000
  && Number.isFinite(Date.parse(metrics.window?.startedAt))
  && Array.isArray(metrics.endpoints)
  && Array.isArray(metrics.runtimeEvents?.series)
const endpoints = available ? metrics.endpoints : []
const events = available ? metrics.runtimeEvents.series : []
const sum = (items, field) => items.reduce((total, item) => total + Number(item[field] || 0), 0)
const clientErrors = events
  .filter(item => item.action === 'client_telemetry')
  .reduce((total, item) => total + Number(item.count || 0), 0)
const latency = field => endpoints.length ? Math.max(...endpoints.map(item => Number(item[field] || 0))) : null
const source = {
  source: 'runtime',
  generatedAt: available ? generatedAt : null,
  windowId: available ? `api-${port}-${metrics.window.startedAt}` : undefined,
  windowStart: available ? metrics.window.startedAt : undefined,
  windowEnd: available ? generatedAt : undefined,
  quality: available ? 'available' : 'stale',
  data: {
    requestCount: available ? sum(endpoints, 'count') : null,
    errorCount: available ? sum(endpoints, 'status5xx') + clientErrors : null,
    p95Ms: available ? latency('p95Ms') : null,
    p99Ms: available ? latency('p99Ms') : null,
    queueDepth: null,
    oldestWaitSeconds: null,
    infraErrors: null,
  },
}
const directory = path.dirname(outputPath)
const temporary = path.join(directory, `.${path.basename(outputPath)}.${process.pid}.next`)
fs.writeFileSync(temporary, JSON.stringify(source) + '\n', { mode: 0o644 })
fs.renameSync(temporary, outputPath)
console.log(JSON.stringify({
  source: source.source,
  quality: source.quality,
  generatedAt: source.generatedAt,
  errorCount: source.data.errorCount,
  clientErrors,
}))
