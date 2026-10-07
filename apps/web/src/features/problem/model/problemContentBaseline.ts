import type { ProblemEditorDetail, ProblemEditorMutation } from '@oi-manager/contracts'

type ContentBasis = Pick<ProblemEditorDetail, 'platform' | 'problemId' | 'title' | 'difficulty' | 'visibility' | 'status' | 'ojBindings' | 'statements' | 'solutions'>

// Row IDs may change when content is saved; compare the content the editor can overwrite.
export function contentBaseline(value: ContentBasis) {
  const rows = (items: ContentBasis['statements']) => items.map(item => ({
    format: item.format, language: item.language, content: item.content ?? null,
    fileUrl: item.fileUrl ?? null, isVisible: item.isVisible ?? true,
  }))
  return JSON.stringify({
    platform: value.platform, problemId: value.problemId, title: value.title,
    difficulty: value.difficulty ?? null, visibility: value.visibility, status: value.status,
    ojBindings: value.ojBindings, statements: rows(value.statements), solutions: rows(value.solutions),
  })
}

export function savedContentBasis(original: ContentBasis, draft: ProblemEditorMutation, identity: { platform: string; problemId: string }): ContentBasis {
  return {
    ...original, ...identity, title: draft.title ?? original.title,
    difficulty: draft.difficulty === undefined ? original.difficulty : draft.difficulty,
    status: draft.status ?? original.status, visibility: draft.visibility ?? original.visibility,
    ojBindings: draft.ojBindings === undefined ? original.ojBindings : JSON.stringify(draft.ojBindings),
    statements: draft.statements === undefined ? original.statements : draft.statements.map(row => ({ ...row, id: row.id ?? '', content: row.content ?? null, fileUrl: row.fileUrl ?? null, isVisible: row.isVisible ?? true })),
    solutions: draft.solutions === undefined ? original.solutions : draft.solutions.map(row => ({ ...row, id: row.id ?? '', content: row.content ?? null, fileUrl: row.fileUrl ?? null, isVisible: row.isVisible ?? true })),
  }
}
