export type ProblemBadgeVariant = 'success' | 'warning' | 'info' | 'neutral' | 'error'

export type ProblemScopeLike = 'platform' | 'organization' | 'school' | 'personal' | string | undefined

export const visibilityLabels = {
  public: '公开',
  private: '私有',
  organization: '组织内可见',
} as const

export const visibilityFilterOptions = [
  { value: '', label: '全部可见范围' },
  { value: 'public', label: visibilityLabels.public },
  { value: 'private', label: visibilityLabels.private },
] as const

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
        text: visibilityLabels.public,
        variant: 'info',
        detail: isDraft
          ? '发布后，符合访问权限的全站用户可搜索和使用该题目。'
          : '符合访问权限的全站用户可搜索和使用该题目，归属仍为您个人。',
        effectivePublic: isPublished,
      }
    }
    return {
      text: visibilityLabels.private,
      variant: 'neutral',
      detail: '仅题目所有者本人可访问。',
      effectivePublic: false,
    }
  }

  if (normalized === 'organization') {
    if (isPublic) {
      return {
        text: visibilityLabels.organization,
        variant: 'info',
        detail: isDraft
          ? '发布后，本组织符合权限的教师可搜索和使用该题目。'
          : '本组织符合权限的教师可搜索和使用该题目。',
        effectivePublic: isPublished,
      }
    }
    return {
      text: visibilityLabels.private,
      variant: 'neutral',
      detail: '仅创建者及有管理权限的组织管理员可访问。',
      effectivePublic: false,
    }
  }

  if (isPublic) {
    return {
      text: visibilityLabels.public,
      variant: 'info',
      detail: isDraft
        ? '发布后，符合平台访问权限的用户可搜索和使用该题目。'
        : '符合平台访问权限的用户可搜索和使用该题目。',
      effectivePublic: isPublished,
    }
  }
  return {
    text: visibilityLabels.private,
    variant: 'neutral',
    detail: '仅平台管理员及已授权组织可访问。',
    effectivePublic: false,
  }
}
