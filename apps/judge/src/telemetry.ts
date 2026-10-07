import fs from 'node:fs'
import path from 'node:path'
import { monitorEventLoopDelay } from 'node:perf_hooks'
import crypto from 'node:crypto'
import { captureRuntimeIdentity } from '@oi-manager/shared/runtime-identity'
import { publishOpsTelemetry } from '@oi-manager/shared/ops-telemetry'

export type TaskType = 'submission' | 'hack' | 'data_generation' | 'candidate_evaluation' | 'judge_program_verification' | 'quality_evaluation_verification'

export class JudgeTelemetry {
  private readonly counters = new Map<string, number>()
  private readonly taskDurations: Record<TaskType, number[]> = { submission: [], hack: [], data_generation: [], candidate_evaluation: [], judge_program_verification: [], quality_evaluation_verification: [] }
  private readonly active = new Map<string, { type: TaskType; stage: 'preparing' | 'executing' | 'awaiting_ack'; startedAt: number }>()
  private readonly runtime = captureRuntimeIdentity('judge')
  private windowId = crypto.randomUUID()
  private lastCompletedWindow: unknown = null
  private control: { paused: boolean; generation: string } | null = null
  private capacity = 0
  private sampleCounts: Record<string, number> = {}
  private dataCache: Record<string, number> = {}
  private dataCacheCapacity: unknown = null
  private lastCacheScan = 0
  private cacheScanning = false

  noteDataCacheRoot(root: string) {
    if (this.cacheScanning || Date.now() - this.lastCacheScan < 300_000) return
    this.cacheScanning = true; this.lastCacheScan = Date.now()
    // 只统计目录元数据，最多两万文件/200ms；不读取文件内容、不阻塞任务。
    void (async () => {
      const folders = [root], started = performance.now()
      let files = 0, bytes = 0, blocks = 0, truncated = false
      while (folders.length && !truncated) {
        const folder = folders.pop()!
        for await (const entry of await fs.promises.opendir(folder)) {
          if (files >= 20_000 || performance.now() - started >= 200) { truncated = true; break }
          const file = path.join(folder, entry.name)
          if (entry.isDirectory()) folders.push(file)
          else if (entry.isFile()) { const info = await fs.promises.lstat(file); files++; bytes += info.size; blocks += info.blocks * 512 }
        }
      }
      const disk = await fs.promises.statfs(root)
      this.dataCacheCapacity = {quality:'available',observedAt:new Date().toISOString(),files,logicalBytes:bytes,allocatedBytes:blocks,truncated,diskCapacityBytes:disk.blocks * disk.bsize,diskAvailableBytes:disk.bavail * disk.bsize}
    })().catch(() => { this.dataCacheCapacity = {quality:'error',observedAt:new Date().toISOString()} }).finally(() => { this.cacheScanning = false })
  }

  beginDelivery(key: string, type: TaskType) {
    if (this.active.has(key)) throw new Error('DUPLICATE_DELIVERY')
    this.active.set(key, { type, stage: 'preparing', startedAt: performance.now() })
  }
  setStage(key: string, stage: 'executing' | 'awaiting_ack') {
    const task = this.active.get(key)
    if (task) task.stage = stage
    this.flush()
  }
  acknowledge(key: string) { this.active.delete(key); this.flush() }
  abandonAcknowledgments() {
    for (const [key, task] of this.active) if (task.stage === 'awaiting_ack') this.active.delete(key)
  }
  executionSummary() {
    const stages = { preparing: 0, executing: 0, awaiting_ack: 0 }
    for (const task of this.active.values()) stages[task.stage]++
    return { ...stages, total: this.active.size }
  }
  setControl(paused: boolean, generation: string) { this.control = { paused, generation }; this.flush() }
  setCapacity(capacity: number) { this.capacity = capacity }
  recordAsset(name: string, amount = 1) { this.dataCache[name] = (this.dataCache[name] || 0) + amount }
  private readonly eventLoopDelay = monitorEventLoopDelay({ resolution: 20 })
  private interval: NodeJS.Timeout | null = null
  private opsInterval: NodeJS.Timeout | null = null
  private startedAt = Date.now()
  private windowStartedAt = Date.now()
  private inFlight = 0
  private connected = false
  private authenticated = false
  private judgeId = process.env.JUDGE_ID || 'unknown'
  private lastMessageAt: string | null = null
  private lastTaskAt: string | null = null
  private compileCache: Record<string, number> = {}

  constructor() {
    this.eventLoopDelay.enable()
  }

  increment(name: string): void {
    this.counters.set(name, (this.counters.get(name) || 0) + 1)
  }

  setConnection(connected: boolean, authenticated = false): void {
    const changed = this.connected !== connected
    this.connected = connected
    this.authenticated = authenticated
    if (changed) this.increment(connected ? 'connection.opened' : 'connection.closed')
    this.flush()
  }

  setAuthenticated(authenticated: boolean): void {
    const changed = this.authenticated !== authenticated
    this.authenticated = authenticated
    if (changed) this.increment(authenticated ? 'auth.succeeded' : 'auth.failed')
  }

  setJudgeId(judgeId: string): void {
    this.judgeId = judgeId || 'unknown'
    this.flush()
  }

  noteMessage(): void {
    this.lastMessageAt = new Date().toISOString()
    this.increment('message.received')
  }

  startTask(type: TaskType): number {
    this.inFlight += 1
    this.lastTaskAt = new Date().toISOString()
    this.increment(`task.${type}.received`)
    return performance.now()
  }

  finishTask(type: TaskType, outcome: string, startedAt: number): void {
    this.inFlight = Math.max(0, this.inFlight - 1)
    this.increment(`task.${type}.${outcome.toLowerCase().replace(/[^a-z0-9]+/g, '_')}`)
    const durations = this.taskDurations[type]
    durations.push(Math.max(0, Math.round(performance.now() - startedAt)))
    this.sampleCounts[type] = (this.sampleCounts[type] || 0) + 1
    if (durations.length > 500) durations.shift()
    this.flush()
  }

  setCompileCache(stats: Record<string, number>): void {
    this.compileCache = { ...stats }
  }

  private percentile(values: number[], percentile: number): number | null {
    if (!values.length) return null
    const sorted = [...values].sort((left, right) => left - right)
    const index = Math.min(sorted.length - 1, Math.floor((percentile / 100) * sorted.length))
    return sorted[index]
  }

  snapshot() {
    const memory = process.memoryUsage()
    const cacheCapacity = this.dataCacheCapacity as {quality:string;observedAt:string} | null
    const eventLoopP99 = this.eventLoopDelay.percentile(99)
    return {
      schemaVersion: 2,
      generatedAt: new Date().toISOString(),
      window: {
        id: this.windowId,
        completed: false,
        startedAt: new Date(this.windowStartedAt).toISOString(),
        durationSeconds: Math.max(0, Math.floor((Date.now() - this.windowStartedAt) / 1000)),
      },
      judgeId: this.judgeId,
      runtime: this.runtime,
      lastCompletedWindow: this.lastCompletedWindow,
      control: this.control,
      capacity: this.capacity,
      execution: this.executionSummary(),
      dataCache: { ...this.dataCache, capacity: cacheCapacity && Date.now() - Date.parse(cacheCapacity.observedAt) > 600_000 ? {...cacheCapacity,quality:'stale'} : cacheCapacity },
      samples: Object.fromEntries(Object.entries(this.taskDurations).map(([type, values]) => [type, { count: this.sampleCounts[type] || 0, retained: values.length, truncated: (this.sampleCounts[type] || 0) > values.length, p95Ms: this.percentile(values, 95) }])),
      process: {
        pid: process.pid,
        uptimeSeconds: Math.floor((Date.now() - this.startedAt) / 1000),
        rssBytes: memory.rss,
        heapUsedBytes: memory.heapUsed,
        eventLoopDelayP99Ms: Number.isFinite(eventLoopP99) ? Math.round((eventLoopP99 / 1_000_000) * 1000) / 1000 : 0,
      },
      connection: {
        connected: this.connected,
        authenticated: this.authenticated,
        lastMessageAt: this.lastMessageAt,
      },
      tasks: {
        inFlight: Math.max(this.active.size, this.inFlight),
        lastTaskAt: this.lastTaskAt,
        submissionDurationP50Ms: this.percentile(this.taskDurations.submission, 50),
        submissionDurationP95Ms: this.percentile(this.taskDurations.submission, 95),
        hackDurationP50Ms: this.percentile(this.taskDurations.hack, 50),
        hackDurationP95Ms: this.percentile(this.taskDurations.hack, 95),
      },
      compileCache: this.compileCache,
      counters: Object.fromEntries(Array.from(this.counters.entries()).sort(([left], [right]) => left.localeCompare(right))),
    }
  }

  private targetPath(): string {
    if (process.env.JUDGE_METRICS_SNAPSHOT_PATH) return path.resolve(process.env.JUDGE_METRICS_SNAPSHOT_PATH)
    const root = process.env.OI_MANAGER_ROOT || path.resolve(process.cwd(), '../..')
    return path.join(root, '.run', 'judge-metrics.json')
  }

  private writeSnapshot(snapshot: ReturnType<JudgeTelemetry['snapshot']>): string | null {
    publishOpsTelemetry('judge', { runtime: snapshot.runtime, judgeId: snapshot.judgeId, window: snapshot.window, lastCompletedWindow: snapshot.lastCompletedWindow, process: snapshot.process, connection: snapshot.connection, execution: snapshot.execution, control: snapshot.control, capacity: snapshot.capacity, samples: snapshot.samples, dataCache: snapshot.dataCache, compileCache: snapshot.compileCache, counters: snapshot.counters })
    const target = this.targetPath()
    const temporary = `${target}.next.${process.pid}`
    try {
      fs.mkdirSync(path.dirname(target), { recursive: true })
      fs.writeFileSync(temporary, `${JSON.stringify(snapshot, null, 2)}\n`, { mode: 0o600 })
      fs.renameSync(temporary, target)
      return target
    } catch (error) {
      try { fs.rmSync(temporary, { force: true }) } catch { /* best effort */ }
      console.warn('[JudgeMetrics] snapshot failed:', error instanceof Error ? error.message : String(error))
      return null
    }
  }

  flush(): string | null {
    return this.writeSnapshot(this.snapshot())
  }

  private resetWindow(): void {
    this.counters.clear()
    for (const values of Object.values(this.taskDurations)) values.length = 0
    this.sampleCounts = {}
    this.dataCache = {}
    this.windowId = crypto.randomUUID()
    this.windowStartedAt = Date.now()
    this.eventLoopDelay.reset()
  }

  start(intervalMs = 60_000): void {
    if (this.interval) return
    this.flush()
    this.interval = setInterval(() => {
      const snapshot = this.snapshot()
      this.lastCompletedWindow = { window: { ...snapshot.window, completed: true }, counters: snapshot.counters, samples: snapshot.samples, dataCache: snapshot.dataCache }
      snapshot.lastCompletedWindow = this.lastCompletedWindow
      this.writeSnapshot(snapshot)
      this.resetWindow()
      console.log(JSON.stringify({ type: 'judge_metrics_summary', ...snapshot }))
    }, intervalMs)
    this.interval.unref()
    if (process.env.OPS_TELEMETRY_DIR) {
      this.opsInterval = setInterval(() => this.flush(), 15_000)
      this.opsInterval.unref()
    }
  }

  stop(): void {
    if (this.interval) clearInterval(this.interval)
    if (this.opsInterval) clearInterval(this.opsInterval)
    this.interval = null
    this.opsInterval = null
    this.flush()
  }
}

export const judgeTelemetry = new JudgeTelemetry()
