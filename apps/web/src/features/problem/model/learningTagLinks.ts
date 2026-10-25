import { currentWorkspacePrefix } from '@/lib/workspacePath'

export function learningTagFilterHref(pathname: string, tagId: number, scope: { problemListId?: number; trainingRoundId?: number }): string | null {
  const ids = [scope.problemListId, scope.trainingRoundId].filter(id => id !== undefined)
  if (!Number.isSafeInteger(tagId) || tagId < 1 || tagId > 2147483647 || ids.length !== 1 ||
    ids.some(id => !Number.isSafeInteger(id) || id! < 1 || id! > 2147483647)) return null
  const query = new URLSearchParams({ tagL: String(tagId) })
  if (scope.problemListId !== undefined) query.set('tagProblemListId', String(scope.problemListId))
  else query.set('tagTrainingRoundId', String(scope.trainingRoundId))
  return `${currentWorkspacePrefix(pathname)}/problems?${query}`
}
