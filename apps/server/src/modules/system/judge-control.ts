import fs from 'node:fs/promises'
import path from 'node:path'
import { Pool } from 'pg'

let pool: Pool | undefined

export interface JudgeControlState { schemaVersion: 1; judgeId: string; paused: boolean; generation: string; changedAt: string }
export function judgeControlEnabled() { return Boolean(process.env.JUDGE_CONTROL_STATE_DIR) }
function statePath(judgeId: string) {
  if (!/^[a-zA-Z0-9_-]{1,100}$/.test(judgeId)) throw new Error('INVALID_JUDGE_ID')
  if (!process.env.JUDGE_CONTROL_STATE_DIR) throw new Error('UNSUPPORTED')
  return path.join(process.env.JUDGE_CONTROL_STATE_DIR, `${judgeId}.json`)
}
export async function readJudgeControl(judgeId: string): Promise<JudgeControlState> {
  const file = statePath(judgeId)
  try {
    const s = JSON.parse(await fs.readFile(file, 'utf8'))
    if (s.schemaVersion !== 1 || s.judgeId !== judgeId || typeof s.paused !== 'boolean' || typeof s.generation !== 'string') throw new Error('INVALID_JUDGE_CONTROL')
    return s
  } catch (error: any) {
    if (error.code !== 'ENOENT') throw error
    return { schemaVersion: 1, judgeId, paused: false, generation: 'initial', changedAt: new Date(0).toISOString() }
  }
}
/** 所有 API 使用同一数据库 advisory lock，暂停与领取共用临界区，无新增业务表。 */
export async function withJudgeGate<T>(judgeId: string, operation: () => Promise<T>): Promise<T> {
  if (!judgeControlEnabled()) return operation()
  statePath(judgeId)
  if (!pool) {
    pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 4, connectionTimeoutMillis: 3000 })
    pool.on('error', () => { console.warn('[Ops] 节点协调数据库连接不可用') })
  }
  const client = await pool.connect()
  let locked = false
  try {
    await client.query("SET lock_timeout = '3s'")
    await client.query("SELECT pg_advisory_lock(hashtext('oi-judge-control-v1'), hashtext($1))", [judgeId])
    locked = true
    return await operation()
  } finally {
    if (locked) {
      try { await client.query("SELECT pg_advisory_unlock(hashtext('oi-judge-control-v1'), hashtext($1))", [judgeId]) }
      catch { client.release(true); return Promise.reject(new Error('JUDGE_GATE_UNAVAILABLE')) }
    }
    client.release()
  }
}
export async function setJudgePaused(judgeId: string, paused: boolean, generation: string) {
  if (!/^[a-zA-Z0-9_-]{1,100}$/.test(generation)) throw new Error('INVALID_OPERATION_ID')
  return withJudgeGate(judgeId, async () => {
    const file = statePath(judgeId)
    const current = await readJudgeControl(judgeId)
    if (current.generation === generation) {
      if (current.paused !== paused) throw new Error('OPERATION_CONFLICT')
      return current
    }
    const state: JudgeControlState = { schemaVersion: 1, judgeId, paused, generation, changedAt: new Date().toISOString() }
    await fs.mkdir(path.dirname(file), { recursive: true, mode: 0o700 })
    const temp = `${file}.${process.pid}.next`
    const handle = await fs.open(temp, 'w', 0o600)
    try { await handle.writeFile(JSON.stringify(state)); await handle.sync() } finally { await handle.close() }
    await fs.rename(temp, file)
    if (process.platform !== 'win32') {
      const directory = await fs.open(path.dirname(file), 'r')
      try { await directory.sync() } finally { await directory.close() }
    }
    return state
  })
}
