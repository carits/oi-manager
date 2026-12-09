import type { QualityEvaluationVerificationRequest, QualityEvaluationVerificationResult } from '@carits/oi-manager-judge-protocol'

export function semanticReportPassed(request: Omit<QualityEvaluationVerificationRequest, 'home' | 'jobId' | 'fencingToken'>, report: QualityEvaluationVerificationResult['report']) {
  if (!request?.cases?.length || !report || report.outcome !== 'passed' || !report.checker?.passed) return false
  if (request.standard && !report.standard?.passed) return false
  if (request.validator && (report.validator?.failed !== 0 || report.validator.passed !== request.cases.length)) return false
  if (request.classifier && (report.classifier?.failed !== 0
    || report.classifier.passed !== request.cases.filter(item => item.source !== 'sample').length
    || (report.classifier.skipped || 0) !== request.cases.filter(item => item.source === 'sample').length)) return false
  if (!request.cases.every(expected => {
    const matching = report.cases.filter(actual => actual.key === expected.key)
    if (matching.length !== 1) return false
    if (matching[0].readable === false) return false
    if (request.validator && matching[0].validatorPassed !== true) return false
    if (request.classifier && expected.source !== 'sample' && matching[0].classifierPassed !== true) return false
    if (request.classifier && expected.source === 'sample' && matching[0].classifierPassed === false) return false
    return true
  })) return false
  return !request.hackVerification || Boolean(report.hackVerification?.passed && report.hackVerification.correctPreserved && report.hackVerification.wrongKilled && report.hackVerification.invalidRejected)
}
