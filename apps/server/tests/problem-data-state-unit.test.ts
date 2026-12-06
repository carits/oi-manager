import { describe, expect, it } from 'vitest'
import { classifyProblemDataState, chooseProblemDataSlot, evaluateProblemDataSubmission, problemDataPrimaryAction, problemDataReasonCodes, publicProblemDataReason } from '../src/modules/problem/problem-data-readiness.service'
import { inventoryCoversFormalCases } from '../src/modules/problem/problem.judge-readiness.service'
import { uniqueSubtaskCases } from '../src/modules/problem/problem.oi-candidate-policy'
import { appendSamplesToOiSpec, validateSpec } from '../src/modules/problem/problem.testset-slot.service'
import { importOperationStateForWriter, testdataOperationRetryPolicy, testdataOperationSlot, testdataOperationView } from '../src/modules/testdata/application/testdata-import.service'
import { languageGateError, localJudgeLanguagePolicy } from '../src/modules/judge/application/judge-language.service'

describe('统一评测数据状态机', () => {
  it('当地评测版本的语言设置优先，缺字段才沿用历史本地限制', () => {
    const legacy = JSON.stringify(['cpp17'])
    expect(localJudgeLanguagePolicy('mode: oi\nlangs: [python3]', legacy)).toBe('["python3"]')
    expect(localJudgeLanguagePolicy('mode: oi\nlangs: []', legacy)).toBeNull()
    expect(localJudgeLanguagePolicy('mode: oi', legacy)).toBe(legacy)
    expect(localJudgeLanguagePolicy('mode: acm', '[{"id":"54","name":"GNU G++"}]')).toBeNull()
    expect(localJudgeLanguagePolicy('langs: invalid', legacy)).toBe('"invalid"')
    expect(localJudgeLanguagePolicy('langs: [', legacy)).toBe('null')
  })

  it('按数据槽隔离导入操作；旧记录默认属于稳定数据', () => {
    expect(testdataOperationSlot('EVOLVING', { slot: 'STABLE' })).toBe('EVOLVING')
    expect(testdataOperationSlot({ slot: 'EVOLVING' })).toBe('EVOLVING')
    expect(testdataOperationSlot({ slot: 'STABLE' })).toBe('STABLE')
    expect(testdataOperationSlot({ requestKey: 'legacy' })).toBe('STABLE')
    expect(testdataOperationSlot(null)).toBe('STABLE')
  })

  it('把当前稳定数据与更新进度分开：稳定可用优先保持 ready', () => {
    expect(classifyProblemDataState(true, {
      ready: true, pending: false, checks: [],
    }, { state: 'VERIFYING' })).toBe('ready')
  })

  it('区分未配置、检查中、固定节点不可用和配置不完整', () => {
    expect(classifyProblemDataState(false, { ready: false, pending: false, checks: [{ code: 'CONFIG_REQUIRED', passed: false }] }, null)).toBe('unconfigured')
    expect(classifyProblemDataState(false, { ready: false, pending: false, checks: [{ code: 'CONFIG_REQUIRED', passed: false }] }, { state: 'REQUESTED' })).toBe('checking')
    expect(classifyProblemDataState(true, { ready: false, pending: false, checks: [] }, { state: 'VERIFYING' })).toBe('checking')
    expect(classifyProblemDataState(true, { ready: false, pending: true, checks: [{ code: 'JUDGE_HOME_CONNECTED', passed: false }] }, null)).toBe('unavailable')
    expect(classifyProblemDataState(true, { ready: false, pending: false, checks: [{ code: 'TESTDATA_COMPLETE', passed: false }] }, null)).toBe('incomplete')
    expect(classifyProblemDataState(true, { ready: false, pending: false, checks: [{ code: 'JUDGE_HOME_CAPABILITY', passed: false }] }, null)).toBe('error')
  })

  it('把远端结果未知与确定性数据异常分开', () => {
    const readiness = { ready: false, pending: false, checks: [] }
    expect(classifyProblemDataState(true, readiness, { state: 'UNCERTAIN' })).toBe('unknown')
    expect(classifyProblemDataState(true, readiness, { state: 'RECONCILE_REQUIRED' })).toBe('unknown')
    expect(problemDataReasonCodes(readiness, { state: 'UNCERTAIN' })).toEqual(['OPERATION_OUTCOME_UNKNOWN'])
    expect(testdataOperationView({
      id: 'operation-reconcile', problemId: 79, kind: 'IMPORT', state: 'RECONCILE_REQUIRED',
      errorCode: 'INVENTORY_MISMATCH', metadata: { requestKey: 'request-reconcile', mode: 'append', source: 'official', files: [] },
      createdAt: new Date('2026-11-15T00:00:00.000Z'), updatedAt: new Date('2026-11-15T00:00:00.000Z'),
    })).toMatchObject({ outcome: 'unknown', currentDataUnaffected: false })
    expect(testdataOperationRetryPolicy('UNCERTAIN')).toBe('reconcile')
    expect(testdataOperationRetryPolicy('RECONCILE_REQUIRED')).toBe('reconcile')
    expect(testdataOperationRetryPolicy('FAILED')).toBe('retry')
  })

  it('切换中的数据始终带有可操作的阻断原因', () => {
    expect(problemDataReasonCodes({ pending: true, checks: [] })).toEqual(['WRITER_GATE_CLOSED'])
    expect(problemDataReasonCodes({ pending: false, checks: [] })).toEqual(['STATUS_CHECK_FAILED'])
    expect(problemDataReasonCodes({ pending: true, checks: [{ code: 'JUDGE_HOME_CONNECTED', passed: false }] })).toEqual(['JUDGE_HOME_CONNECTED'])
  })

  it('把已提交但尚未完成 Writer 的操作显示为等待，且明确原数据未受影响', () => {
    const now = new Date('2026-11-15T00:00:00.000Z')
    const view = testdataOperationView({
      id: 'operation-1',
      problemId: 79,
      kind: 'IMPORT',
      state: 'DB_COMMITTED',
      errorCode: null,
      metadata: { requestKey: 'request-1', mode: 'append', source: 'official', files: [], baseIdentity: { graphHash: 'base', fencingToken: 1 }, observedIdentity: { graphHash: 'base', fencingToken: 1 } },
      createdAt: now,
      updatedAt: now,
    })
    expect(view.phase).toBe('waiting')
    expect(view.outcome).toBe('pending')
    expect(view.currentDataUnaffected).toBe(true)
    expect(view.message).toContain('等待')
  })

  it('固定 Judge 写入结果未知时保留远端回执数量，不把它伪装成已启用', () => {
    const now = new Date('2026-11-15T00:00:00.000Z')
    const view = testdataOperationView({
      id: 'operation-remote-uncertain',
      problemId: 79,
      kind: 'IMPORT',
      state: 'UNCERTAIN',
      errorCode: 'JUDGE_DATA_UPLOAD_UNCERTAIN',
      metadata: {
        requestKey: 'request-remote-uncertain', mode: 'append', source: 'official', files: [],
        remoteFiles: [{ filename: '1.in', size: 3, sha256: 'a'.repeat(64) }],
      },
      createdAt: now,
      updatedAt: now,
    })
    expect(view).toMatchObject({ uploadedFiles: 1, totalFiles: 1, outcome: 'unknown', currentDataUnaffected: false })
  })

  it('固定 Judge 的 Writer 成功后仍等待 Home 库存证据', () => {
    expect(importOperationStateForWriter('SUCCEEDED', true)).toBe('DB_COMMITTED')
    expect(importOperationStateForWriter('SUCCEEDED', false)).toBe('SUCCEEDED')
    expect(importOperationStateForWriter('FAILED', true)).toBe('FAILED')
    expect(importOperationStateForWriter('CANCELLED', true)).toBe('FAILED')
  })

  it('库存回执登记后只允许重试原始启用，不允许重新上传', () => {
    expect(testdataOperationRetryPolicy('RECONCILE_REQUIRED', { phase: 'receipt_reconciled' })).toBe('retry')
    expect(testdataOperationRetryPolicy('RECONCILE_REQUIRED', { phase: 'commit_failed_remote' })).toBe('reconcile')
    expect(testdataOperationRetryPolicy('RECONCILE_REQUIRED')).toBe('reconcile')
  })

  it('所有活动提交入口共享同一套可评测/暂不可用判定', () => {
    const ready = { problemId: 79, usage: 'contest' as const, activityId: 12, local: {
      state: 'ready' as const, canSubmit: true, reasonCodes: [], message: '本题当前可以评测',
      primaryAction: null, checkedAt: new Date().toISOString(), verifiedAt: null, statusRevision: '1',
    }, update: null }
    expect(evaluateProblemDataSubmission(ready)).toMatchObject({ ok: true, transient: false })

    const checking = { ...ready, local: { ...ready.local, state: 'checking' as const, canSubmit: false, reasonCodes: ['WRITER_GATE_CLOSED'], message: '正在检查' } }
    expect(evaluateProblemDataSubmission(checking)).toMatchObject({ ok: false, transient: true, reasonCodes: ['WRITER_GATE_CLOSED'] })
    expect(evaluateProblemDataSubmission(null)).toMatchObject({ ok: false, transient: true, reasonCodes: ['STATUS_CHECK_FAILED'] })
  })

  it('普通使用者只看到稳定的评测原因，不暴露 Home 与库存细节', () => {
    expect(publicProblemDataReason('unavailable')).toEqual({
      reasonCodes: ['EVALUATION_UNAVAILABLE'], message: '本题评测服务暂不可用，请稍后重试',
    })
    expect(publicProblemDataReason('unknown')).toEqual({
      reasonCodes: ['EVALUATION_STATUS_UNKNOWN'], message: '本题评测状态暂时无法确认，请稍后重试',
    })
  })

  it('普通使用者不获得数据维护动作，维护者才看到下一步操作', () => {
    expect(problemDataPrimaryAction('incomplete', false)).toBeNull()
    expect(problemDataPrimaryAction('incomplete', true)).toEqual({ type: 'review', label: '检查评测数据' })
    expect(problemDataPrimaryAction('ready', false)).toBeNull()
  })

  it('只有训练在存在增强数据时使用 EVOLVING，其他场景固定使用 STABLE', () => {
    expect(chooseProblemDataSlot('practice', true)).toBe('STABLE')
    expect(chooseProblemDataSlot('assignment', true)).toBe('STABLE')
    expect(chooseProblemDataSlot('contest', true)).toBe('STABLE')
    expect(chooseProblemDataSlot('training', false)).toBe('STABLE')
    expect(chooseProblemDataSlot('training', true)).toBe('EVOLVING')
  })

  it('OI 子任务容量不把样例算进正式测试点', () => {
    const cases = uniqueSubtaskCases({
      id: 1,
      score: 100,
      if: [],
      groups: [{
        key: 'official', name: '官方', kind: 'official', score: 100, type: 'min',
        cases: [
          { inputName: '1.in', outputName: '1.out', inputObjectId: 1, outputObjectId: 2, source: 'official' },
          { inputName: 'sample.in', outputName: 'sample.out', inputObjectId: 3, outputObjectId: 4, source: 'sample' },
        ],
      }],
    })
    expect(cases).toHaveLength(1)
    expect(cases[0].source).toBe('official')
  })

  it('所有活动共享 OI 样例执行清单，但样例不改变评分组分值或正式容量', () => {
    const spec = {
      mode: 'oi' as const,
      subtasks: [{
        id: 1, score: 100, if: [], groups: [{
          key: 'official', name: '官方', kind: 'official' as const, score: 100, type: 'min' as const,
          cases: [{ inputName: '1.in', outputName: '1.out', inputObjectId: 1, outputObjectId: 2, source: 'official' }],
        }, {
          key: 'hack-gate', name: 'Hack', kind: 'hack_gate' as const, score: 0, type: 'min' as const, cases: [],
        }],
      }],
    }
    const sample = { testcaseId: 9, inputName: 'sample.in', outputName: 'sample.out', inputObjectId: 3, outputObjectId: 4, source: 'sample' }
    const next = appendSamplesToOiSpec(spec, [sample])
    const group = next.subtasks![0].groups[0]
    expect(group.score).toBe(100)
    expect(group.cases.map(item => item.source)).toEqual(['official', 'sample'])
    expect(appendSamplesToOiSpec(next, [sample]).subtasks![0].groups[0].cases).toHaveLength(2)
  })

  it('ACM 样例参与执行但不占正式测试点容量', () => {
    const cases = Array.from({ length: 100 }, (_, index) => ({
      testcaseId: index + 1, inputName: `${index + 1}.in`, outputName: `${index + 1}.out`,
      inputObjectId: index + 1, outputObjectId: index + 1001, source: 'official',
    }))
    cases.push({ testcaseId: 1001, inputName: 'sample.in', outputName: 'sample.out', inputObjectId: 2001, outputObjectId: 3001, source: 'sample' })
    expect(() => validateSpec({ mode: 'acm', cases })).not.toThrow()
  })

  it('固定评测机库存必须覆盖活动槽实际引用的文件和哈希', () => {
    const formalCases = [{
      inputName: '1.in', outputName: '1.out',
      InputObject: { sha256: 'input-sha', size: 3 },
      OutputObject: { sha256: 'output-sha', size: 4 },
    }]
    expect(inventoryCoversFormalCases(formalCases, [
      { filename: '1.in', sha256: 'input-sha', size: 3 },
      { filename: '1.out', sha256: 'output-sha', size: 4 },
    ])).toBe(true)
    expect(inventoryCoversFormalCases(formalCases, [
      { filename: '1.in', sha256: 'old-input-sha', size: 3 },
      { filename: '1.out', sha256: 'output-sha', size: 4 },
    ])).toBe(false)
    expect(inventoryCoversFormalCases(formalCases, [
      { filename: '1.in', sha256: 'input-sha', size: 3 },
    ])).toBe(false)
  })

  it('语言阻断原因使用统一的评测节点能力语义', () => {
    expect(languageGateError({ languages: [], defaultLanguage: null, reason: 'configuration_invalid' }, 'cpp17')).toEqual({
      code: 'LANGUAGE_CONFIGURATION_INVALID', message: '题目允许的编程语言配置无效',
    })
    expect(languageGateError({ languages: [], defaultLanguage: null, reason: 'judge_unavailable' }, 'cpp17')).toEqual({
      code: 'JUDGE_UNAVAILABLE', message: '当前没有可用的评测节点，请稍后重试',
    })
    expect(languageGateError({ languages: ['python3'], defaultLanguage: 'python3', reason: null }, 'cpp17')).toEqual({
      code: 'LANGUAGE_UNSUPPORTED', message: '当前不支持使用 cpp17 提交，可用语言：python3',
    })
  })
})


describe('操作对当前数据的真实影响', () => {
  const view = (kind: string, state: string, metadata: any) => testdataOperationView({ id: 'op', problemId: 1, kind, state, metadata, errorCode: null, createdAt: new Date(), updatedAt: new Date() })
  it('导出成功、等待或失败都不改变当前数据', () => {
    for (const state of ['REQUESTED', 'VERIFYING', 'SUCCEEDED', 'FAILED']) expect(view('EXPORT', state, null).currentDataUnaffected).toBe(true)
  })
  it('删除操作也读取图身份；切换已发生但等待库存不能声称原数据未受影响', () => {
    const baseIdentity = { graphHash: 'before', fencingToken: 4 }
    expect(view('DELETE', 'VERIFYING', { baseIdentity, observedIdentity: baseIdentity }).currentDataUnaffected).toBe(true)
    expect(view('DELETE', 'VERIFYING', { baseIdentity, observedIdentity: { graphHash: 'after', fencingToken: 5 } }).currentDataUnaffected).toBe(false)
    const switched = view('IMPORT', 'VERIFYING', { requestKey: 'k', mode: 'append', source: 'official', files: [], writerStatus: 'SUCCEEDED', baseIdentity, observedIdentity: { graphHash: 'after', fencingToken: 5 } })
    expect(switched.currentDataUnaffected).toBe(false)
    expect(switched.message).toContain('数据已切换')
  })
  it('附加比赛检查失败时，即使基础 ready 为 true 也不能返回 ready', () => {
    expect(classifyProblemDataState(true, { ready: true, pending: false, checks: [{ code: 'CONTEST_POLICY', passed: false }] }, null)).not.toBe('ready')
  })
})
