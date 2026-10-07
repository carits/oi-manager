import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

const facts = vi.hoisted(() => ({ pending: [0,0,0,0,0,0], connections: [] as any[], tail: Promise.resolve() }))
vi.mock('pg', () => ({ Pool: class {
  on() {}
  async connect() {
    let releaseLock: (() => void) | null = null
    return {
      async query(sql: string) {
        if (sql.includes('pg_advisory_unlock')) { releaseLock?.(); return }
        if (sql.includes('pg_advisory_lock')) {
          const previous = facts.tail
          facts.tail = new Promise<void>(resolve => { releaseLock = resolve })
          await previous
        }
      }, release() {},
    }
  }
} }))
vi.mock('../src/ws/judge', () => ({ getJudgeStatus: () => ({ judges: facts.connections }) }))
vi.mock('../src/prisma', () => ({ prisma: Object.fromEntries(['judgeAttempt','problemHackAttempt','problemDataGenerationJob','candidateEvaluationRun','problemJudgeProgramVerificationJob','qualityEvaluationJob'].map((name,index) => [name,{ count: async () => facts.pending[index] }])) }))
import { readJudgeControl, setJudgePaused, withJudgeGate } from '../src/modules/system/judge-control'
import { judgeDrainStatus } from '../src/modules/system/ops-runtime'

const originalDir = process.env.JUDGE_CONTROL_STATE_DIR
const temporary: string[] = []
afterEach(async () => {
  if (originalDir === undefined) delete process.env.JUDGE_CONTROL_STATE_DIR
  else process.env.JUDGE_CONTROL_STATE_DIR = originalDir
  facts.pending.fill(0); facts.connections=[]
  for (const directory of temporary.splice(0)) await fs.rm(directory,{recursive:true,force:true})
})
async function setup() {
  const directory=await fs.mkdtemp(path.join(os.tmpdir(),'oi-node-control-'))
  temporary.push(directory); process.env.JUDGE_CONTROL_STATE_DIR=directory
}
describe('节点接单屏障',()=>{
  it('等待已经进入的领取结束，再持久暂停；下一次领取看到暂停',async()=>{
    await setup()
    let finish: (()=>void) | undefined
    const order:string[]=[]
    const claim=withJudgeGate('judge-1',async()=>{ order.push('claim'); await new Promise<void>(r=>{finish=r}); order.push('registered-owner') })
    await vi.waitFor(()=>expect(finish).toBeDefined())
    const pause=setJudgePaused('judge-1',true,'operation-1').then(()=>order.push('paused'))
    await new Promise(r=>setTimeout(r,20)); expect(order).toEqual(['claim'])
    finish!(); await Promise.all([claim,pause])
    expect(order).toEqual(['claim','registered-owner','paused'])
    expect((await withJudgeGate('judge-1',()=>readJudgeControl('judge-1'))).paused).toBe(true)
    expect((await readJudgeControl('judge-1')).generation).toBe('operation-1')
  })
  it('损坏状态、路径逃逸与重复请求冲突均拒绝',async()=>{
    await setup(); await setJudgePaused('judge-1',true,'operation-1')
    await expect(setJudgePaused('judge-1',false,'operation-1')).rejects.toThrow('OPERATION_CONFLICT')
    await expect(readJudgeControl('../secret')).rejects.toThrow('INVALID_JUDGE_ID')
    await fs.writeFile(path.join(process.env.JUDGE_CONTROL_STATE_DIR!,'judge-1.json'),'invalid')
    await expect(readJudgeControl('judge-1')).rejects.toThrow()
  })
  it('执行为空但结果未确认、代次不匹配、任一任务未终态都不能排空',async()=>{
    await setup(); await setJudgePaused('judge-1',true,'operation-1')
    const connection={judgeId:'judge-1',lastHeartbeatAt:new Date().toISOString(),protocolVersion:1,claiming:0,processingCount:0,nodeState:{total:0,generation:'operation-1'}}
    facts.connections=[connection]
    expect((await judgeDrainStatus('judge-1')).status).toBe('drained')
    for (let i=0;i<6;i++) { facts.pending[i]=1; expect((await judgeDrainStatus('judge-1')).status).toBe('draining'); facts.pending[i]=0 }
    connection.nodeState.total=1; expect((await judgeDrainStatus('judge-1')).status).toBe('draining')
    connection.nodeState.total=0; connection.nodeState.generation='old'; expect((await judgeDrainStatus('judge-1')).status).toBe('draining')
    connection.nodeState.generation='operation-1'; connection.lastHeartbeatAt='2020-01-01T00:00:00Z'; expect((await judgeDrainStatus('judge-1')).status).toBe('draining')
    facts.connections=[]; expect((await judgeDrainStatus('judge-1')).status).toBe('draining')
  })
})
