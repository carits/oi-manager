import { describe, expect, it } from 'vitest'
import type { CrossStandard, QualityEvaluationVerificationRequest, QualityEvaluationVerificationResult } from '@carits/oi-manager-judge-protocol'
import { crossStandardEvidenceComplete } from '../src/modules/problem/problem-cross-standard-policy'
import { semanticReportPassed } from '../src/modules/problem/problem-platform-semantic-policy'
import { hashQualityEvidence } from '../src/modules/problem/problem.quality-hash'

const program: CrossStandard = { versionId: '12', sourceSha256: 'a'.repeat(64), language: 'cpp17', source: 'int main(){}', maxInputBytes: 100, timeLimitMs: 2000 }
const request = (): QualityEvaluationVerificationRequest => ({ taskType: 'quality_evaluation_verification', jobId: '1', fencingToken: 'fence', problemId: '8', testdataPath: '', problemConfig: { mode: 'acm' }, standard: { language: 'cpp17', source: '' }, validator: { language: 'cpp17', source: '' }, classifier: { language: 'cpp17', source: '' }, knownSubtaskIds: [1], cases: [{ key: 'sample', input: '1.in', output: '1.out', source: 'sample', expectedSubtaskIds: [] }, { key: 'official', input: '2.in', output: '2.out', source: 'official', expectedSubtaskIds: [1] }], hackVerification: { validInput: '1', invalidInput: 'bad', wrongSource: 'wrong', wrongLanguage: 'cpp17', configRevision: 4 } })
const report = (): NonNullable<QualityEvaluationVerificationResult['report']> => ({ outcome: 'passed', standard: { passed: true, verdict: 'Accepted', score: 100 }, checker: { passed: true }, validator: { passed: 2, failed: 0 }, classifier: { passed: 1, skipped: 1, failed: 0, required: true }, cases: [{ key: 'sample', validatorPassed: true, classifierPassed: null }, { key: 'official', validatorPassed: true, classifierPassed: true }], hackVerification: { passed: true, correctPreserved: true, wrongKilled: true, invalidRejected: true } })

describe('平台正式数据和 Hack 证据门禁', () => {
  it('样例参与 Validator 检查，但不要求评分分类；正式数据必须准确分类', () => {
    expect(semanticReportPassed(request(), report())).toBe(true)
    const bad = report(); bad.cases[1].classifierPassed = false
    expect(semanticReportPassed(request(), bad)).toBe(false)
  })
  it.each(['correctPreserved', 'wrongKilled', 'invalidRejected'] as const)('缺少真实 Hack 的 %s 证据不能通过', key => {
    const bad = report(); bad.hackVerification![key] = false
    expect(semanticReportPassed(request(), bad)).toBe(false)
  })
  it('拒绝空数据、少报、重复用例以及只修改计数伪装通过', () => {
    expect(semanticReportPassed({ ...request(), cases: [] }, report())).toBe(false)
    const missing = report(); missing.cases.pop()
    expect(semanticReportPassed(request(), missing)).toBe(false)
    const duplicate = report(); duplicate.cases.push(duplicate.cases[0])
    expect(semanticReportPassed(request(), duplicate)).toBe(false)
    const rejected = report(); rejected.cases[0].validatorPassed = false
    expect(semanticReportPassed(request(), rejected)).toBe(false)
  })
  it('交叉证据必须覆盖每个冻结版本和每个用例，冲突及摘要不同不能通过', () => {
    const passed = { versionId: '12', sourceSha256: program.sourceSha256, caseKey: 'a', outcome: 'passed' as const }
    expect(crossStandardEvidenceComplete([program], ['a'], [passed])).toBe(true)
    expect(crossStandardEvidenceComplete([program], ['a'], [])).toBe(false)
    expect(crossStandardEvidenceComplete([program], ['a', 'b'], [passed])).toBe(false)
    expect(crossStandardEvidenceComplete([program], ['a'], [passed, passed])).toBe(false)
    expect(crossStandardEvidenceComplete([program], ['a'], [{ ...passed, outcome: 'conflict' }])).toBe(false)
    expect(crossStandardEvidenceComplete([program], ['a'], [{ ...passed, sourceSha256: 'b'.repeat(64) }])).toBe(false)
    expect(crossStandardEvidenceComplete([program], ['a'], [{ ...passed, outcome: 'out_of_domain' }])).toBe(true)
  })
  it('JSON 重排保持身份，修改数据 fence、程序版本或内容会改变证据身份', () => {
    const base = { content: 'one', data: { graph: 'abc', fence: 1 }, evaluator: { version: 3 } }
    expect(hashQualityEvidence(base)).toBe(hashQualityEvidence({ evaluator: { version: 3 }, data: { fence: 1, graph: 'abc' }, content: 'one' }))
    for (const changed of [{ ...base, content: 'two' }, { ...base, data: { graph: 'abc', fence: 2 } }, { ...base, evaluator: { version: 4 } }]) expect(hashQualityEvidence(changed)).not.toBe(hashQualityEvidence(base))
  })
})
