import { describe, expect, it } from 'vitest'
import { getPublishStatusPresentation, getVisibilityPresentation } from './problemVisibilityPresentation'

describe('problemVisibilityPresentation', () => {
  it('distinguishes publish status across platform, organization, and personal libraries', () => {
    expect(getPublishStatusPresentation('draft', 'platform')).toEqual({ text: '草稿', variant: 'warning' })
    expect(getPublishStatusPresentation('published', 'platform')).toEqual({ text: '已发布', variant: 'success' })
    expect(getPublishStatusPresentation('archived', 'platform')).toEqual({ text: '已归档', variant: 'neutral' })
    expect(getPublishStatusPresentation('active', 'personal')).toEqual({ text: '已启用', variant: 'success' })
    expect(getPublishStatusPresentation('draft', 'personal')).toEqual({ text: '草稿', variant: 'warning' })
    expect(getPublishStatusPresentation('published', 'organization')).toEqual({ text: '已发布', variant: 'success' })
  })

  it('maps visibility rules independently for all 4 status combinations and all 3 library scopes', () => {
    // 平台题库：4 种核心组合
    expect(getVisibilityPresentation('public', 'published', 'platform')).toMatchObject({
      text: '公开题库',
      effectivePublic: true,
    })
    expect(getVisibilityPresentation('private', 'published', 'platform')).toMatchObject({
      text: '仅授权使用',
      effectivePublic: false,
    })
    expect(getVisibilityPresentation('public', 'draft', 'platform')).toMatchObject({
      text: '公开范围未生效',
      effectivePublic: false,
    })
    expect(getVisibilityPresentation('public', 'archived', 'platform')).toMatchObject({
      text: '已归档（不公开）',
      effectivePublic: false,
    })

    // 组织题库：支持仅创建者可见 / 组织内公开
    expect(getVisibilityPresentation('private', 'published', 'organization')).toMatchObject({
      text: '仅创建者可见',
      effectivePublic: false,
    })
    expect(getVisibilityPresentation('public', 'published', 'school')).toMatchObject({
      text: '组织内公开',
      effectivePublic: true,
    })
    expect(getVisibilityPresentation('public', 'draft', 'organization')).toMatchObject({
      text: '组织内公开（草稿）',
      effectivePublic: false,
    })
    expect(getVisibilityPresentation('public', 'archived', 'organization')).toMatchObject({
      text: '已归档（不公开）',
      effectivePublic: false,
    })

    // 个人题库：支持仅本人可见 / 链接公开
    expect(getVisibilityPresentation('private', 'active', 'personal')).toMatchObject({
      text: '仅本人可见',
      effectivePublic: false,
    })
    expect(getVisibilityPresentation('public', 'active', 'personal')).toMatchObject({
      text: '链接公开',
      effectivePublic: true,
    })
    expect(getVisibilityPresentation('public', 'draft', 'personal')).toMatchObject({
      text: '链接公开（未生效）',
      effectivePublic: false,
    })
  })
})
