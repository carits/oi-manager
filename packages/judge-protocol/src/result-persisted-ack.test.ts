import { describe, expect, it } from 'vitest'
import { isJudgeResultPersistedAck } from './messages'

const ack = {
  taskType: 'submission', taskId: '12', judgeAttemptId: '34', fencingToken: 'fence-1',
  connectionId: 'connection-1', processBootId: 'boot-1',
  home: { homeJudgeId: 'judge-1', homeEpoch: '1', connectionId: 'home-connection',
    processBootId: 'home-boot', dataVolumeId: 'disk-1' },
}

describe('结果落库回执契约', () => {
  it('必须绑定原任务、尝试、fence、连接与进程启动身份', () => {
    expect(isJudgeResultPersistedAck(ack)).toBe(true)
    for (const field of ['taskId', 'judgeAttemptId', 'fencingToken', 'connectionId', 'processBootId'])
      expect(isJudgeResultPersistedAck({ ...ack, [field]: '' })).toBe(false)
    expect(isJudgeResultPersistedAck({ ...ack, taskType: 'unknown' })).toBe(false)
    expect(isJudgeResultPersistedAck({ ...ack, home: { ...ack.home, dataVolumeId: '' } })).toBe(false)
  })
  it('无数据 Home 的非提交任务不需要 attempt 字段', () => {
    expect(isJudgeResultPersistedAck({ taskType: 'data_generation', taskId: '99',
      fencingToken: 'fence', connectionId: 'connection', processBootId: 'boot' })).toBe(true)
  })
})
