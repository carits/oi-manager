import { describe, expect, it } from 'vitest'
import {
  isPortableReplicatedProblemConfig,
  type CandidateEvaluationRequest, type DatasetInventoryMessage,
  type DatasetInventoryRequestMessage, type DatasetReplicaControlMessage,
  type DatasetReplicaReportMessage, type DatasetSyncPlanMessage,
  type DatasetSyncStatusMessage, type HackJudgeRequest, type JudgeRequest,
  type QualityEvaluationVerificationRequest, type WSMessage, type HomeInventoryMessage,
  type HomeInventoryRequestMessage, parseHomeInventoryPayload, parseHomeInventoryRequest,
  homeInventoryChunkCanonical,
} from './index'
import crypto from 'node:crypto'

describe('数据任务与副本控制消息契约', () => {
  it('四类 v1 任务可保留 testdataPath，不要求 Manifest 字段', () => {
    const judge: JudgeRequest = { submissionId: 's', problemId: 'p', code: 'code', language: 'cpp17', config: {}, testdataPath: '/legacy/p' }
    const hack: HackJudgeRequest = {
      taskType: 'hack', hackAttemptId: 'h', problemId: 'p', testdataPath: '/legacy/p', config: {},
      judgeConfigHash: 'a'.repeat(64), hackConfigRevision: 1, inputMode: 'data',
      hackSource: 'code', hackLanguage: 'cpp17', standardSource: 'code', validatorSource: 'code',
    }
    const candidate: CandidateEvaluationRequest = {
      taskType: 'candidate_evaluation', runId: 'r', candidateId: 'c', problemId: 'p', fencingToken: 'f', stage: 'l1',
      testdataPath: '/legacy/p', problemConfig: {}, candidateInputBase64: '', candidateOutputBase64: '',
      maxExecutionCount: 1, maxCpuMilliseconds: 1, cases: [], samples: [],
    }
    const quality: QualityEvaluationVerificationRequest = {
      taskType: 'quality_evaluation_verification', jobId: 'q', problemId: 'p', fencingToken: 'f',
      testdataPath: '/legacy/p', problemConfig: {}, standard: { language: 'cpp17', source: 'code' },
      validator: { language: 'cpp17', source: 'code' }, knownSubtaskIds: [], cases: [],
    }
    const tasks: Array<JudgeRequest | HackJudgeRequest | CandidateEvaluationRequest | QualityEvaluationVerificationRequest> = [judge, hack, candidate, quality]
    for (const legacy of tasks) {
      expect(legacy.datasetManifestHash).toBeUndefined()
      const replicated: typeof legacy = { ...legacy, datasetManifestHash: 'a'.repeat(64), datasetSlot: 'STABLE' }
      expect(replicated).toMatchObject({ datasetManifestHash: 'a'.repeat(64), datasetSlot: 'STABLE', testdataPath: '/legacy/p' })
    }
    expect({ ...candidate, datasetManifestHash: 'a'.repeat(64) }.fencingToken).toBe('f')
    expect({ ...quality, datasetManifestHash: 'a'.repeat(64) }.fencingToken).toBe('f')
  })

  it('库存、控制、状态与异常报告保留完整 problemId/slot/hash 身份并符合 WS type', () => {
    const identity = { problemId: 'p', slot: 'STABLE', manifestHash: 'a'.repeat(64) } as const
    const messages: WSMessage[] = [
      { type: 'dataset_inventory_request', payload: {} } satisfies DatasetInventoryRequestMessage,
      { type: 'dataset_inventory', payload: { complete: true, replicas: [{ ...identity, replicaId: 'r', status: 'ready' }] } } satisfies DatasetInventoryMessage,
      { type: 'home_inventory_request', payload: { problemId: '123', homeEpoch: '7', requestId: 'req-1' } } satisfies HomeInventoryRequestMessage,
      { type: 'home_inventory', payload: { snapshotId: 'snap-1', problemId: '123', judgeId: 'judge-1', homeEpoch: '7', connectionId: 'conn-1', processBootId: 'boot-1', dataVolumeId: 'volume-1', inventoryEpoch: '42', sequence: '42', complete: true, inventoryManifestHash: 'd'.repeat(64), fileCount: 2, objectCount: 2, totalBytes: 3, generatedAt: 1, files: [{ filename: '1.in', size: 1, sha256: 'a'.repeat(64), role: 'input' }, { filename: '1.out', size: 2, sha256: 'b'.repeat(64), role: 'output' }] } } satisfies HomeInventoryMessage,
      { type: 'dataset_replica_control', payload: { ...identity, action: 'activate' } } satisfies DatasetReplicaControlMessage,
      { type: 'dataset_replica_report', payload: { ...identity, status: 'missing' } } satisfies DatasetReplicaReportMessage,
      { type: 'dataset_sync_status', payload: { ...identity, replicaId: 'r', status: 'ready', transferredBytes: 0, verifiedObjectCount: 0 } } satisfies DatasetSyncStatusMessage,
      { type: 'dataset_sync_plan', payload: { replicaId: 'r', problemId: 'p', slot: 'STABLE', manifest: {
        ...identity, schemaVersion: 1, graphHash: 'b'.repeat(64), judgeConfigHash: 'c'.repeat(64), objectCount: 0, totalBytes: 0, files: [],
      } } } satisfies DatasetSyncPlanMessage,
    ]
    expect(messages.map(message => message.type)).toHaveLength(8)
  })

  it('严格校验固定 Home 逐文件库存和请求', () => {
    const raw = { snapshotId: 'snap-1', problemId: '123', judgeId: 'judge-1', homeEpoch: '7', connectionId: 'conn-1', processBootId: 'boot-1', dataVolumeId: 'volume-1', inventoryEpoch: '42', sequence: '42', complete: true, inventoryManifestHash: 'd'.repeat(64), fileCount: 2, objectCount: 2, totalBytes: 3, generatedAt: 1, files: [{ filename: '1.in', size: 1, sha256: 'a'.repeat(64), role: 'input' }, { filename: '1.out', size: 2, sha256: 'b'.repeat(64), role: 'output' }] } as const
    expect(parseHomeInventoryPayload(raw).files).toHaveLength(2)
    expect(parseHomeInventoryRequest({ problemId: '123', homeEpoch: '7', requestId: 'req-1', maxEntries: 100 })).toMatchObject({ problemId: '123', maxEntries: 100 })
    expect(() => parseHomeInventoryPayload({ ...raw, fileCount: 1 })).toThrow('HOME_INVENTORY_SUMMARY_INVALID')
    expect(() => parseHomeInventoryPayload({ ...raw, files: [{ ...raw.files[0], filename: '../escape' }, raw.files[1]] })).toThrow('HOME_INVENTORY_FILENAME_INVALID')
    expect(() => parseHomeInventoryRequest({ problemId: '0', homeEpoch: '7', requestId: 'req-1' })).toThrow('HOME_INVENTORY_PROBLEM_ID_INVALID')
  })

  it('分片摘要覆盖分片文件身份且与顺序无关', () => {
    const files = [
      { filename: '1.out', size: 2, sha256: 'b'.repeat(64), role: 'output' as const },
      { filename: '1.in', size: 1, sha256: 'a'.repeat(64), role: 'input' as const },
    ]
    const digest = crypto.createHash('sha256').update(homeInventoryChunkCanonical(files)).digest('hex')
    const raw = {
      snapshotId: 'snap-chunk', problemId: '123', judgeId: 'judge-1', homeEpoch: '7', connectionId: 'conn-1',
      processBootId: 'boot-1', dataVolumeId: 'volume-1', inventoryEpoch: '42', sequence: '42', complete: false,
      inventoryManifestHash: 'd'.repeat(64), fileCount: 2, objectCount: 2, totalBytes: 3, generatedAt: 1,
      files, chunk: { index: 0, count: 1, sha256: digest },
    }
    expect(parseHomeInventoryPayload(raw).chunk?.sha256).toBe(digest)
  })
})

describe('跨机配置程序源码快照', () => {
  it('支持现有 code/language 字段及额外文件内容，不扩展 Manifest role', () => {
    expect(isPortableReplicatedProblemConfig({})).toBe(true)
    expect(isPortableReplicatedProblemConfig({
      checker_type: 'testlib', checker: { code: 'int main() {}', language: 'cpp17' },
      interactor: { code: 'int main() {}', language: 'cpp17' }, manager: { code: 'int main() {}', language: 'cpp17' },
      user_extra_files: { 'helper.txt': 'literal content' }, judge_extra_files: { 'helper.txt': 'literal content' },
    })).toBe(true)
  })
  it('拒绝 file 优先的混合配置、legacy 文件引用和缺失源码', () => {
    for (const kind of ['checker', 'interactor', 'manager']) {
      for (const program of ['checker.cpp', { file: 'checker.cpp' }, { file: '/server/checker.cpp', code: 'snapshot' }, { code: '' }, { code: ' ' }, { code: 'snapshot', language: '' }, { code: 'snapshot', lang: 'python3' }, { code: 'snapshot', lang: 'python3', language: 'cpp17' }, null]) {
        expect(isPortableReplicatedProblemConfig({ [kind]: program })).toBe(false)
      }
      expect(isPortableReplicatedProblemConfig({ [kind]: { code: 'snapshot', language: 'cpp17' } })).toBe(true)
    }
  })
  it('拒绝交互/通信/自定义 Checker 未给程序快照及不安全额外文件名', () => {
    for (const config of [
      { type: 'interactive' }, { type: 'communication' }, { checker_type: 'testlib' },
      { user_extra_files: { '../escape': 'content' } }, { judge_extra_files: { '/absolute': 'content' } },
      { user_extra_files: { 'helper.txt': 1 } }, { user_extra_files: [] },
    ]) expect(isPortableReplicatedProblemConfig(config)).toBe(false)
    expect(isPortableReplicatedProblemConfig({ type: 'interactive', interactor: { code: 'snapshot' } })).toBe(true)
    expect(isPortableReplicatedProblemConfig({ type: 'communication', manager: { code: 'snapshot' } })).toBe(true)
  })
})
