import { describe, expect, it } from 'vitest'
import { getPublishStatusPresentation, getVisibilityPresentation } from './problemVisibilityPresentation'

describe('problemVisibilityPresentation', () => {
  it('unifies publish status to 草稿 / 已发布 across platform, organization, and personal libraries', () => {
    expect(getPublishStatusPresentation('draft', 'platform')).toEqual({ text: '草稿', variant: 'warning' })
    expect(getPublishStatusPresentation('published', 'platform')).toEqual({ text: '已发布', variant: 'success' })
    expect(getPublishStatusPresentation('archived', 'platform')).toEqual({ text: '已归档', variant: 'neutral' })
    expect(getPublishStatusPresentation('active', 'personal')).toEqual({ text: '已发布', variant: 'success' })
    expect(getPublishStatusPresentation('draft', 'personal')).toEqual({ text: '草稿', variant: 'warning' })
    expect(getPublishStatusPresentation('published', 'organization')).toEqual({ text: '已发布', variant: 'success' })
  })

  it('keeps clean 2-option visibility labels orthogonal to publish status for all 3 library scopes', () => {
    // 平台题库：公开 / 仅授权使用
    expect(getVisibilityPresentation('public', 'published', 'platform')).toMatchObject({
      text: '公开',
      effectivePublic: true,
    })
    expect(getVisibilityPresentation('private', 'published', 'platform')).toMatchObject({
      text: '仅授权使用',
      effectivePublic: false,
    })
    expect(getVisibilityPresentation('public', 'draft', 'platform')).toMatchObject({
      text: '公开',
      effectivePublic: false,
    })

    // 组织题库：组织内公开 / 关闭公开
    expect(getVisibilityPresentation('private', 'published', 'organization')).toMatchObject({
      text: '关闭公开',
      effectivePublic: false,
    })
    expect(getVisibilityPresentation('public', 'published', 'school')).toMatchObject({
      text: '组织内公开',
      effectivePublic: true,
    })
    expect(getVisibilityPresentation('public', 'draft', 'organization')).toMatchObject({
      text: '组织内公开',
      effectivePublic: false,
    })

    // 个人题库：公开 / 仅自己可见
    expect(getVisibilityPresentation('private', 'active', 'personal')).toMatchObject({
      text: '仅自己可见',
      effectivePublic: false,
    })
    expect(getVisibilityPresentation('public', 'active', 'personal')).toMatchObject({
      text: '公开',
      effectivePublic: true,
    })
    expect(getVisibilityPresentation('public', 'draft', 'personal')).toMatchObject({
      text: '公开',
      effectivePublic: false,
    })
  })
})
