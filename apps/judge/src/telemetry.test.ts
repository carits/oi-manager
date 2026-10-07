import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { JudgeTelemetry } from './telemetry'

const originalPath = process.env.JUDGE_METRICS_SNAPSHOT_PATH
const temporaryDirectories: string[] = []

afterEach(() => {
  if (originalPath === undefined) delete process.env.JUDGE_METRICS_SNAPSHOT_PATH
  else process.env.JUDGE_METRICS_SNAPSHOT_PATH = originalPath
  for (const directory of temporaryDirectories.splice(0)) fs.rmSync(directory, { recursive: true, force: true })
})

describe('Judge telemetry', () => {
  it('轻量刷新不关闭窗口，完成窗口在后续刷新中保持身份', () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'oi-judge-window-'))
    temporaryDirectories.push(directory)
    process.env.JUDGE_METRICS_SNAPSHOT_PATH = path.join(directory, 'raw.json')
    const originalOps = process.env.OPS_TELEMETRY_DIR
    process.env.OPS_TELEMETRY_DIR = directory
    vi.useFakeTimers()
    const telemetry = new JudgeTelemetry()
    try {
      telemetry.start()
      const id = telemetry.snapshot().window.id
      telemetry.increment('sample')
      vi.advanceTimersByTime(15_000)
      const partial = JSON.parse(fs.readFileSync(path.join(directory, 'judge.json'), 'utf8')).data
      expect(partial.window.id).toBe(id)
      expect(partial.lastCompletedWindow).toBeNull()
      vi.advanceTimersByTime(45_000)
      vi.advanceTimersByTime(15_000)
      const next = JSON.parse(fs.readFileSync(path.join(directory, 'judge.json'), 'utf8')).data
      expect(next.window.id).not.toBe(id)
      expect(next.lastCompletedWindow.window).toMatchObject({id,completed:true})
      expect(next.lastCompletedWindow.counters.sample).toBe(1)
      expect(next.counters.sample).toBeUndefined()
    } finally {
      telemetry.stop(); vi.useRealTimers()
      if (originalOps === undefined) delete process.env.OPS_TELEMETRY_DIR
      else process.env.OPS_TELEMETRY_DIR = originalOps
    }
  })
  it('六类任务均等待持久化确认，执行结束不等于排空', () => {
    const telemetry = new JudgeTelemetry()
    const types = ['submission','hack','data_generation','candidate_evaluation','judge_program_verification','quality_evaluation_verification'] as const
    for (const type of types) { telemetry.beginDelivery(type,type); telemetry.setStage(type,'executing') }
    expect(telemetry.executionSummary()).toMatchObject({total:6,executing:6})
    for (const type of types) telemetry.setStage(type,'awaiting_ack')
    expect(telemetry.executionSummary()).toMatchObject({total:6,awaiting_ack:6})
    for (const type of types) telemetry.acknowledge(type)
    expect(telemetry.executionSummary().total).toBe(0)
  })
  it('persists connection, task, cache and process evidence atomically', () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'oi-judge-metrics-'))
    temporaryDirectories.push(directory)
    const target = path.join(directory, 'judge-metrics.json')
    process.env.JUDGE_METRICS_SNAPSHOT_PATH = target

    const telemetry = new JudgeTelemetry()
    telemetry.increment('connection.attempted')
    telemetry.setConnection(true)
    telemetry.setAuthenticated(true)
    telemetry.setJudgeId('judge-observability-test')
    telemetry.noteMessage()
    const startedAt = telemetry.startTask('submission')
    telemetry.finishTask('submission', 'Accepted', startedAt)
    telemetry.setCompileCache({ entries: 2, activeReferences: 0 })

    expect(telemetry.flush()).toBe(target)
    const snapshot = JSON.parse(fs.readFileSync(target, 'utf8'))
    expect(snapshot.schemaVersion).toBe(2)
    expect(snapshot.window.durationSeconds).toBeGreaterThanOrEqual(0)
    expect(snapshot.judgeId).toBe('judge-observability-test')
    expect(snapshot.connection).toMatchObject({ connected: true, authenticated: true })
    expect(snapshot.tasks.inFlight).toBe(0)
    expect(snapshot.compileCache).toEqual({ entries: 2, activeReferences: 0 })
    expect(snapshot.counters).toMatchObject({
      'connection.attempted': 1,
      'connection.opened': 1,
      'auth.succeeded': 1,
      'message.received': 1,
      'task.submission.received': 1,
      'task.submission.accepted': 1,
    })
    if (process.platform !== 'win32') expect(fs.statSync(target).mode & 0o077).toBe(0)
  })
})
