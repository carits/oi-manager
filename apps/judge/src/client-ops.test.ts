import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { WebSocketServer, WebSocket } from 'ws'
const settings = vi.hoisted(() => ({backendUrl:'',judgeId:'isolated-judge',judgeToken:'isolated-token',maxConcurrent:1,testdataDir:''}))
vi.mock('./config',()=>({config:settings}))
vi.mock('./judge',()=>({judge:async(p:any)=>({submissionId:p.submissionId,result:'Accepted',time:0,memory:0,score:100,cases:[]})}))
vi.mock('./hack',()=>({judgeHack:async(p:any)=>({hackAttemptId:p.hackAttemptId,outcome:'valid'})}))
vi.mock('./data-generation',()=>({generateTestdata:async(p:any)=>({jobId:p.jobId})}))
vi.mock('./candidate-evaluation',()=>({evaluateCandidate:async(p:any)=>({runId:p.runId})}))
vi.mock('./judge-program-verification',()=>({verifyJudgeProgram:async(p:any)=>({jobId:p.jobId})}))
vi.mock('./quality-evaluation-verification',()=>({verifyQualityEvaluation:async(p:any)=>({jobId:p.jobId})}))
import { client } from './client'
import { judgeTelemetry } from './telemetry'
let server:WebSocketServer | undefined
let directory:string | undefined
const original=process.env.JUDGE_METRICS_SNAPSHOT_PATH
afterEach(async()=>{
  client.disconnect()
  if(server){for(const socket of server.clients)socket.terminate();await new Promise<void>(r=>server!.close(()=>r()));server=undefined}
  if(directory)fs.rmSync(directory,{recursive:true,force:true})
  if(original===undefined)delete process.env.JUDGE_METRICS_SNAPSHOT_PATH;else process.env.JUDGE_METRICS_SNAPSHOT_PATH=original
})
describe('真实本机 WebSocket 的六类结果确认',()=>{
  it('回传仍占用待确认阶段，控制代次和逐项 ACK 后才归零',async()=>{
    directory=fs.mkdtempSync(path.join(os.tmpdir(),'oi-ops-client-'));process.env.JUDGE_METRICS_SNAPSHOT_PATH=path.join(directory,'metrics.json')
    server=new WebSocketServer({host:'127.0.0.1',port:0})
    await new Promise<void>(r=>server!.once('listening',r))
    settings.backendUrl=`ws://127.0.0.1:${(server.address() as any).port}`
    let socket:WebSocket | undefined;const results:any[]=[];const messages:any[]=[]
    server.on('connection',ws=>{socket=ws;ws.on('message',data=>{
      const m=JSON.parse(data.toString());messages.push(m)
      if(m.type==='auth')ws.send(JSON.stringify({type:'auth_success',payload:{}}))
      if(m.type==='register')ws.send(JSON.stringify({type:'registered',payload:{judgeId:'isolated-judge'}}))
      if(m.type==='result'||m.type.endsWith('_result'))results.push(m)
    })})
    client.connect();await vi.waitFor(()=>expect(messages.some(m=>m.type==='start')).toBe(true))
    const kinds=['judge','hack','data_generation','candidate_evaluation','judge_program_verification','quality_evaluation_verification']
    for(const [index,type] of kinds.entries())socket!.send(JSON.stringify({type,payload:{opsDeliveryId:`delivery-${index}`,submissionId:index+1,hackAttemptId:`hack-${index}`,jobId:`job-${index}`,runId:`run-${index}`,problemId:'fixture',language:'cpp17',code:'',config:{}}}))
    await vi.waitFor(()=>expect(results.length).toBe(6))
    expect(new Set(results.map(m=>m.payload.opsDeliveryId)).size).toBe(6)
    expect(judgeTelemetry.executionSummary()).toMatchObject({total:6,awaiting_ack:6})
    socket!.send(JSON.stringify({type:'node_control',payload:{schemaVersion:1,paused:true,generation:'drain-1'}}))
    await vi.waitFor(()=>expect(messages.some(m=>m.type==='node_state'&&m.payload.generation==='drain-1'&&m.payload.total===6)).toBe(true))
    for(const m of results)socket!.send(JSON.stringify({type:'result_ack',payload:{schemaVersion:1,opsDeliveryId:m.payload.opsDeliveryId}}))
    await vi.waitFor(()=>expect(judgeTelemetry.executionSummary().total).toBe(0))
    expect(messages.filter(m=>m.type==='node_state').at(-1).payload).toMatchObject({generation:'drain-1',total:0})
  })
})
