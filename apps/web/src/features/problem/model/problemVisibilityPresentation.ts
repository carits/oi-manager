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
  const isPublic = visibility === 'public'

  if (normalized === 'personal') {
    if (status === 'archived') {
      return {
        text: '已归档（不公开）',
        variant: 'neutral',
        detail: '个人题目已归档，不会对外公开。',
        effectivePublic: false,
      }
    }
    if (isPublic) {
      if (status === 'active') {
        return {
          text: '链接公开',
          variant: 'info',
          detail: '其他登录用户可通过题目链接查看和练习，不会进入平台公开题库。',
          effectivePublic: true,
        }
      }
      return {
        text: '链接公开（未生效）',
        variant: 'warning',
        detail: '已预设为链接公开，当前仍为草稿；启用练习后其他登录用户可通过链接查看和练习。',
        effectivePublic: false,
      }
    }
    return {
      text: '仅本人可见',
      variant: 'neutral',
      detail: '仅本人可见和练习，不会进入平台公开题库。',
      effectivePublic: false,
    }
  }

  if (normalized === 'organization') {
    if (status === 'archived') {
      return {
        text: '已归档（不公开）',
        variant: 'neutral',
        detail: '题目已归档，不再出现在组织公开题库中。',
        effectivePublic: false,
      }
    }
    if (isPublic) {
      if (status === 'published') {
        return {
          text: '组织内公开',
          variant: 'success',
          detail: '题目已在本组织题库公开，本组织内教师可查看和选题使用；不会进入平台公开题库。',
          effectivePublic: true,
        }
      }
      return {
        text: '组织内公开（草稿）',
        variant: 'warning',
        detail: '已设为组织内公开，当前为草稿；创建者与组织管理员可见，正式发布后本组织教师均可使用。',
        effectivePublic: false,
      }
    }
    return {
      text: '仅创建者可见',
      variant: 'neutral',
      detail: '仅题目创建者本人可见、管理和使用（组织管理员默认也不可见）；不会进入平台公开题库。',
      effectivePublic: false,
    }
  }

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
