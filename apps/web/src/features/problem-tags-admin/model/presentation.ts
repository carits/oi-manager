import { TagAdminDefinitionSchema, type TagAdminDefinition } from '@oi-manager/contracts'

export const dimensions = [
  { value: 'K', label: '知识' }, { value: 'S', label: '问题结构' }, { value: 'T', label: '解题技术' },
  { value: 'P', label: '思维模式' }, { value: 'Q', label: '任务类型' }, { value: 'L', label: '学习用途' },
] as const
export const statuses = [{ value: 'DRAFT', label: '草稿' }, { value: 'ACTIVE', label: '已启用' }, { value: 'DEPRECATED', label: '已废弃' }, { value: 'MERGED', label: '已合并' }] as const
export const relationTypes = [{ value: 'REQUIRED', label: '必需前置' }, { value: 'RECOMMENDED', label: '建议前置' }, { value: 'RELATED', label: '相关知识' }] as const
export const dimensionLabel = (value: string) => dimensions.find(item => item.value === value)?.label || '其他维度'
export const statusLabel = (value: string) => statuses.find(item => item.value === value)?.label || '状态待确认'
const taxonomyStatuses = new Map([['DRAFT', '草稿'], ['ACTIVE', '已发布'], ['ARCHIVED', '已归档']])
export const taxonomyStatusLabel = (value: string) => taxonomyStatuses.get(value) || '状态待确认'
export const relationLabel = (value: string) => relationTypes.find(item => item.value === value)?.label || '关联知识'
const actions: Record<string, string> = { create: '创建', update: '编辑定义', activate: '启用字典标签', deprecate: '废弃标签', merge: '合并标签', prerequisites: '调整前置知识', publish: '发布体系', archive: '归档体系' }
export const actionLabel = (value: string) => Object.prototype.hasOwnProperty.call(actions, value) ? actions[value] : '字典变更'
export function definition(value: unknown): TagAdminDefinition {
  const source = record(value)
  const parsed = TagAdminDefinitionSchema.safeParse({ title: source.title, description: source.description, dimensions: source.dimensions })
  return parsed.success ? parsed.data : { title: '', description: '', dimensions: [] }
}
export function emptyDefinition(): TagAdminDefinition {
  return { title: '', description: '', dimensions: dimensions.map(item => ({ dimension: item.value, name: item.label, definition: '' })) }
}
export function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
}
export const stringList = (value: unknown): string[] => Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []
export const lines = (value: string) => value.split('\n').map(item => item.trim()).filter(Boolean)
export function snapshotSummary(value: unknown) {
  const outer = record(value)
  const item = 'tag' in outer ? record(outer.tag) : outer
  return [
    ...(typeof item.name === 'string' ? [{ label: '名称', text: item.name }] : []),
    ...(typeof item.status === 'string' ? [{ label: '状态', text: statusLabel(item.status) }] : []),
    ...(typeof item.dimension === 'string' ? [{ label: '维度', text: dimensionLabel(item.dimension) }] : []),
    ...(['parentName', 'mergedIntoName'] as const).flatMap(key => typeof item[key] === 'string' ? [{ label: key === 'parentName' ? '目录父标签' : '合并目标', text: item[key] as string }] : []),
    ...(Array.isArray(outer.items) ? outer.items.flatMap(value => {
      const edge = record(value)
      return typeof edge.prerequisiteName === 'string' ? [{ label: relationLabel(String(edge.relationType)), text: edge.prerequisiteName + (typeof record(edge.evidence).statement === 'string' ? '：' + record(edge.evidence).statement : '') }] : []
    }) : []),
    ...(['definition', 'inclusionCriteria', 'exclusionCriteria'] as const).flatMap(key => typeof item[key] === 'string' ? [{ label: { definition: '定义', inclusionCriteria: '适用条件', exclusionCriteria: '排除条件' }[key], text: item[key] as string }] : []),
    ...(['confusableWith', 'examples'] as const).flatMap(key => stringList(item[key]).length ? [{ label: key === 'examples' ? '示例' : '易混标签', text: stringList(item[key]).join('；') }] : []),
    ...(Array.isArray(outer.items) ? [{ label: '前置关系数量', text: String(outer.items.length) }] : []),
  ]
}
export function taxonomySnapshotSummary(value: unknown) {
  const item = record(value)
  const data = definition(item.definitionSnapshot)
  return [
    ...(data.title ? [{ label: '体系名称', text: data.title }, { label: '体系说明', text: data.description }] : []),
    ...(typeof item.status === 'string' ? [{ label: '状态', text: taxonomyStatusLabel(item.status) }] : []),
    ...data.dimensions.map(row => ({ label: dimensionLabel(row.dimension), text: row.definition })),
  ]
}
export function reviewHref(problemId: number, accountRole?: string | null) {
  const workspace = accountRole === 'super_admin' ? '/admin' : '/platform-admin'
  return `${workspace}/problems/${problemId}/manage?section=tags&returnTo=${encodeURIComponent(workspace + '/problem-tags')}`
}
