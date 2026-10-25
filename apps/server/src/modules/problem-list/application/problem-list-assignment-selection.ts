import type { ProblemListAssignmentSelection } from '@oi-manager/contracts'
import { ProblemListApplicationError } from './problem-list-crud.service'

/** 范围来自当前可编辑题单；请求排列不改变章节和条目的教学顺序。 */
export function selectAssignmentEntries<T extends { id: string; problemId: number }>(
  sections: Array<{ id: number; title: string; ProblemListEntry: T[] }>,
  selection: ProblemListAssignmentSelection,
) {
  const invalid = (message: string): never => { throw new ProblemListApplicationError(422, message, 'PROBLEM_LIST_ASSIGNMENT_SELECTION_INVALID') }
  const sectionIds = selection.sectionIds || sections.map(section => section.id)
  if (new Set(sectionIds).size !== sectionIds.length || sectionIds.some(id => !sections.some(section => section.id === id))) {
    invalid('所选章节已变化或不属于当前题单，请刷新后重新选择')
  }
  const requested = new Set(sectionIds)
  const entries = sections.filter(section => requested.has(section.id)).flatMap(section =>
    section.ProblemListEntry.map(entry => ({ ...entry, sourceSectionId: section.id, sourceSectionTitle: section.title })))
  if (entries.length > 500) invalid('一次最多从题单创建 500 道作业题目，请缩小章节范围')
  const categories = new Map<string, 'REQUIRED' | 'OPTIONAL' | 'CHALLENGE'>()
  for (const row of selection.entryCategories || []) {
    if (categories.has(row.entryId) || !entries.some(entry => entry.id === row.entryId)) {
      invalid('题目分类与所选章节不一致，请重新检查')
    }
    categories.set(row.entryId, row.category)
  }
  if (new Set(entries.map(entry => entry.problemId)).size !== entries.length) {
    invalid('所选章节包含重复题目，请调整章节范围或先整理题单；系统不会静默丢弃条目')
  }
  return entries.map(entry => ({ ...entry, category: categories.get(entry.id) || 'REQUIRED' as const }))
}
