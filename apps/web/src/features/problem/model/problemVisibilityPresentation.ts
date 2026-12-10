export type ProblemBadgeVariant = 'success' | 'warning' | 'info' | 'neutral' | 'error'

export type ProblemScopeLike = 'platform' | 'organization' | 'school' | 'personal' | string | undefined

export interface ProblemStatusBadgeInfo {
  text: string
  variant: ProblemBadgeVariant
}

export interface ProblemVisibilityBadgeInfo {
  text: string
  variant: ProblemBadgeVariant
  detail: string
  effectivePublic: boolean
}

export function normalizeProblemScope(scope: ProblemScopeLike): 'platform' | 'organization' | 'personal' {
  if (scope === 'platform') return 'platform'
  if (scope === 'personal') return 'personal'
  return 'organization'
}

export function getPublishStatusPresentation(
  status: string | undefined,
  scope: ProblemScopeLike,
): ProblemStatusBadgeInfo {
  const normalized = normalizeProblemScope(scope)
  if (normalized === 'personal') {
    if (status === 'active') return { text: '已启用', variant: 'success' }
    if (status === 'archived') return { text: '已归档', variant: 'neutral' }
    return { text: '草稿', variant: 'warning' }
  }
  if (status === 'published') return { text: '已发布', variant: 'success' }
  if (status === 'archived') return { text: '已归档', variant: 'neutral' }
  return { text: '草稿', variant: 'warning' }
}

export function getVisibilityPresentation(
  visibility: string | undefined,
  status: string | undefined,
  scope: ProblemScopeLike,
): ProblemVisibilityBadgeInfo {
  const normalized = normalizeProblemScope(scope)
  if (normalized === 'personal') {
    return {
      text: '仅本人可见',
      variant: 'neutral',
      detail: '个人题目仅本人可见，不进入平台公开题库。',
      effectivePublic: false,
    }
  }
  if (normalized === 'organization') {
    return {
      text: '组织内可见',
      variant: 'neutral',
      detail: '组织题库题目仅在本组织内按权限可见，不进入平台公开题库。',
      effectivePublic: false,
    }
  }

  const isPublic = visibility === 'public'
  if (status === 'published') {
    if (isPublic) {
      return {
        text: '公开题库',
        variant: 'success',
        detail: '题目已在平台公开题库展示，符合平台访问政策的用户可以搜索和发现。',
        effectivePublic: true,
      }
    }
    return {
      text: '仅授权使用',
      variant: 'info',
      detail: '题目不会出现在平台公开题库，仅平台管理员和已获授权组织的教师可见和使用。',
      effectivePublic: false,
    }
  }
  if (status === 'archived') {
    return {
      text: '已归档（不公开）',
      variant: 'neutral',
      detail: '题目已归档，不会出现在平台公开题库。',
      effectivePublic: false,
    }
  }
  if (isPublic) {
    return {
      text: '公开范围未生效',
      variant: 'warning',
      detail: '已预设为公开题库，当前仍为草稿；正式发布后将进入公开题库。',
      effectivePublic: false,
    }
  }
  return {
    text: '公开范围未生效',
    variant: 'neutral',
    detail: '当前为草稿，默认设为仅授权使用；正式发布后按可见范围生效。',
    effectivePublic: false,
  }
}
