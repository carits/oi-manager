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
  _scope?: ProblemScopeLike,
): ProblemStatusBadgeInfo {
  if (status === 'published' || status === 'active') return { text: '已发布', variant: 'success' }
  if (status === 'archived') return { text: '已归档', variant: 'neutral' }
  return { text: '草稿', variant: 'warning' }
}

export function getVisibilityPresentation(
  visibility: string | undefined,
  status: string | undefined,
  scope: ProblemScopeLike,
): ProblemVisibilityBadgeInfo {
  const normalized = normalizeProblemScope(scope)
  const isPublic = visibility === 'public'
  const isPublished = normalized === 'personal' ? status === 'active' : status === 'published'
  const isDraft = !isPublished && status !== 'archived'

  if (normalized === 'personal') {
    if (isPublic) {
      return {
        text: '公开',
        variant: 'success',
        detail: isDraft
          ? '已设为公开；发布后所有用户均可搜索、查看和练习，题目归属仍为您个人。'
          : '所有用户均可搜索、查看、提交及复用，题目归属仍为您个人（不进入平台官方题库）。',
        effectivePublic: isPublished,
      }
    }
    return {
      text: '仅自己可见',
      variant: 'neutral',
      detail: '仅本人可见、管理和练习，不对外展示。',
      effectivePublic: false,
    }
  }

  if (normalized === 'organization') {
    if (isPublic) {
      return {
        text: '组织内公开',
        variant: 'success',
        detail: isDraft
          ? '已设为组织内公开；发布后本组织教师均可搜索、查看和用于教学，其他组织不可见。'
          : '本组织符合权限的教师均可搜索、查看和用于教学；其他组织不可见。',
        effectivePublic: isPublished,
      }
    }
    return {
      text: '关闭公开',
      variant: 'neutral',
      detail: '仅创建者及有管理权限的组织管理员可见与管理，其他普通教师无法在组织题库发现；已有活动引用不受影响。',
      effectivePublic: false,
    }
  }

  if (isPublic) {
    return {
      text: '公开',
      variant: 'success',
      detail: isDraft
        ? '已设为公开；发布后将进入平台公开题库，符合访问政策的用户均可发现与使用。'
        : '所有符合平台访问政策的用户均可搜索、查看和使用。',
      effectivePublic: isPublished,
    }
  }
  return {
    text: '仅授权使用',
    variant: 'info',
    detail: '仅平台管理员及获得授权的组织教师可见和使用，不会出现在平台公开题库。',
    effectivePublic: false,
  }
}
