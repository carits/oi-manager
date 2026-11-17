import type { QualityEvaluationVerificationRequest, QualityEvaluationVerificationResult } from '@carits/oi-manager-judge-protocol'
import { crossStandardEvidenceComplete } from './problem-cross-standard-policy'

export function semanticReportPassed(request: Omit<QualityEvaluationVerificationRequest, 'home' | 'jobId' | 'fencingToken'>, report: QualityEvaluationVerificationResult['report']) {
  if (!request?.cases?.length || !report || report.outcome !== 'passed' || !report.standard?.passed || !report.checker?.passed || report.validator?.failed !== 0
    || report.validator.passed !== request.cases.length || (request.classifier && (report.classifier?.failed !== 0
      || report.classifier.passed !== request.cases.filter(item => item.source !== 'sample').length
      || (report.classifier.skipped || 0) !== request.cases.filter(item => item.source === 'sample').length))) return false
  if (!request.cases.every(expected => {
    const matching = report.cases.filter(actual => actual.key === expected.key)
    return matching.length === 1 && matching[0].validatorPassed === true
      && (!request.classifier || expected.source === 'sample' ? matching[0].classifierPassed !== false : matching[0].classifierPassed === true)
  })) return false
  return crossStandardEvidenceComplete(request.crossStandards || [], request.cases.map(item => item.key), report.crossStandards)
    && (!request.hackVerification || Boolean(report.hackVerification?.passed && report.hackVerification.correctPreserved && report.hackVerification.wrongKilled && report.hackVerification.invalidRejected))
}

