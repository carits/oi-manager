export const problemManagementSections = ['content', 'tags', 'judge', 'testdata', 'contributions', 'publish'] as const
export type ProblemManagementSection = typeof problemManagementSections[number]

const focuses: Record<ProblemManagementSection, readonly string[]> = {
  content: ['statement', 'solution', 'attachments', 'identity'],
  tags: [],
  judge: ['configuration', 'programs', 'checker', 'standard', 'validator', 'classifier'],
  testdata: ['import', 'generate', 'groups', 'promotion', 'programs', 'standard', 'validator', 'generator', 'classifier'],
  contributions: ['candidates', 'tasks'],
  publish: ['checks'],
}
const legacyTabs: Record<string, { section: ProblemManagementSection; focus?: string }> = {
  statement: { section: 'content', focus: 'statement' },
  solution: { section: 'content', focus: 'solution' },
  attachments: { section: 'content', focus: 'attachments' },
  settings: { section: 'publish' },
  judge_settings: { section: 'judge' },
}

function validWorkspace(workspace: string) {
  const parts = workspace.split('/')
  return parts[0] === '' && ((parts.length === 2 && ['personal', 'platform-admin', 'admin'].includes(parts[1]))
    || (parts.length === 3 && parts[1] === 'org' && /^[A-Za-z0-9_-]+$/.test(parts[2])))
}

export function safeProblemReturnTo(value: string | null | undefined, workspace: string): string | null {
  if (!validWorkspace(workspace) || !value?.startsWith('/') || value.startsWith('//') || /[\\\u0000-\u001f]/.test(value)) return null
  try {
    const url = new URL(value, 'https://workspace.invalid')
    const path = decodeURIComponent(url.pathname)
    if (url.origin !== 'https://workspace.invalid' || /[\\\u0000-\u001f]/.test(path) || path.includes('%')) return null
    if (path !== workspace && !path.startsWith(workspace + '/')) return null
    return url.pathname + url.search + url.hash
  } catch { return null }
}

export function testdataViewForFocus(focus?: string): 'files' | 'generation' | 'versions' {
  if (focus === 'promotion') return 'versions'
  if (['generate', 'programs', 'standard', 'validator', 'generator', 'classifier'].includes(focus || '')) return 'generation'
  return 'files'
}

function currentLocation(section: ProblemManagementSection, focus?: string): { section: ProblemManagementSection; focus?: string } {
  if (section === 'judge' && testdataViewForFocus(focus) === 'generation') return { section: 'testdata', focus }
  if (section === 'publish' && focus === 'promotion') return { section: 'testdata', focus }
  return { section, focus }
}

export function parseProblemManagementLocation(params: Pick<URLSearchParams, 'get'>, workspace: string) {
  const requested = params.get('section')
  const known = problemManagementSections.includes(requested as ProblemManagementSection)
  const location = known ? currentLocation(requested as ProblemManagementSection, params.get('focus') ?? undefined)
    : requested === 'judge-assets' ? { section: 'testdata' as const, focus: 'programs' }
    : legacyTabs[params.get('tab') ?? ''] ?? { section: 'content' as const }
  return {
    section: location.section,
    focus: location.focus && focuses[location.section].includes(location.focus) ? location.focus : undefined,
    returnTo: safeProblemReturnTo(params.get('returnTo'), workspace),
  }
}

export function problemManagementHref(workspace: string, id: string, options: { section?: ProblemManagementSection; focus?: string; returnTo?: string | null; newDraft?: boolean } = {}) {
  if (!validWorkspace(workspace) || !id || ['undefined', 'null'].includes(id)) throw new Error('题目管理上下文无效')
  const section = options.section ?? 'content'
  if (!problemManagementSections.includes(section)) throw new Error('题目管理分区无效')
  const location = currentLocation(section, options.focus)
  const params = new URLSearchParams({ section: location.section })
  if (location.focus && focuses[location.section].includes(location.focus)) params.set('focus', location.focus)
  const returnTo = safeProblemReturnTo(options.returnTo, workspace)
  if (returnTo) params.set('returnTo', returnTo)
  if (options.newDraft) params.set('new', '1')
  return `${workspace}/problems/${encodeURIComponent(id)}/manage?${params}`
}
