import type { CrossStandard, CrossStandardResult } from '@carits/oi-manager-judge-protocol'

/** 配置了交叉 STD 时，缺少任意版本/用例证据都不能按成功采用。 */
export function crossStandardEvidenceComplete(programs: CrossStandard[], keys: string[], results: CrossStandardResult[] | undefined) {
  if (programs.length > 2 || new Set(programs.map(item => item.versionId)).size !== programs.length) return false
  const evidence = results || []
  return programs.every(program => keys.every(key => {
    const matches = evidence.filter(item => item.caseKey === key && item.versionId === program.versionId)
    return matches.length === 1 && matches[0].sourceSha256 === program.sourceSha256
      && ['passed', 'out_of_domain'].includes(matches[0].outcome)
  }))
}
