import { ContextualLearningTagContracts, ProblemTagContracts, type TeachingTagSetting, type ContextTagProposal, type ContextTagReview, type ContextTagScope } from '@oi-manager/contracts'
import apiClient from '@/lib/apiClient'

export async function setContextTeachingTag(body: TeachingTagSetting) {
  const result = await apiClient.mutateContract(ContextualLearningTagContracts.teachingSetting, '/api/contextual-learning-tags/teaching-settings', body)
  if (!result.ok) throw result.error
  return result.data
}
export async function readContextualLearningTags(scope: ContextTagScope) {
  const result = await apiClient.mutateContract(ContextualLearningTagContracts.read, '/api/contextual-learning-tags/read', { scope })
  if (!result.ok) throw result.error
  return result.data
}
export async function proposeContextualLearningTag(body: ContextTagProposal) {
  const result = await apiClient.mutateContract(ContextualLearningTagContracts.propose, '/api/contextual-learning-tags/proposals', body)
  if (!result.ok) throw result.error
  return result.data
}
export async function reviewContextualLearningTag(body: ContextTagReview) {
  const result = await apiClient.mutateContract(ContextualLearningTagContracts.review, '/api/contextual-learning-tags/reviews', body)
  if (!result.ok) throw result.error
  return result.data
}
export async function contextualLearningTagHistory(scope: ContextTagScope) {
  const result = await apiClient.mutateContract(ContextualLearningTagContracts.history, '/api/contextual-learning-tags/history', { scope })
  if (!result.ok) throw result.error
  return result.data
}
export async function contextualTagOptions(solution: boolean) {
  const dimensions = solution ? ['T', 'K', 'P'] : ['L']
  const all = []
  for (const dimension of dimensions) {
    let page = 1
    for (;;) {
      const result = await apiClient.queryContract(ProblemTagContracts.listTags, `/api/problem-tags?dimension=${dimension}&page=${page}&pageSize=100`)
      all.push(...result.items)
      if (page * result.pageSize >= result.total) break
      page++
    }
  }
  return all
}
