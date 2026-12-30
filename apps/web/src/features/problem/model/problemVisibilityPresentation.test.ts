import { describe, expect, it } from 'vitest'
import {
  getPublishStatusPresentation,
  getVisibilityPresentation,
  visibilityFilterOptions,
  visibilityLabels,
} from './problemVisibilityPresentation'

describe('problemVisibilityPresentation', () => {
  it('unifies publish status to 草稿 / 已发布 across platform, organization, and personal libraries', () => {
    expect(getPublishStatusPresentation('draft', 'platform')).toEqual({ text: '草稿', variant: 'warning' })
    expect(getPublishStatusPresentation('published', 'platform')).toEqual({ text: '已发布', variant: 'success' })
    expect(getPublishStatusPresentation('archived', 'platform')).toEqual({ text: '已归档', variant: 'neutral' })
    expect(getPublishStatusPresentation('active', 'personal')).toEqual({ text: '已发布', variant: 'success' })
    expect(getPublishStatusPresentation('draft', 'personal')).toEqual({ text: '草稿', variant: 'warning' })
    expect(getPublishStatusPresentation('published', 'organization')).toEqual({ text: '已发布', variant: 'success' })
  })

  it('明确区分组织内可见、公开和私有，保持各自的可见范围说明', () => {
    expect(visibilityLabels).toEqual({ public: '公开', private: '私有', organization: '组织内可见' })
    expect(visibilityFilterOptions).toEqual([
      { value: '', label: '全部可见范围' },
      { value: 'public', label: '公开' },
      { value: 'private', label: '私有' },
    ])

    // 平台题库
    expect(getVisibilityPresentation('public', 'published', 'platform')).toMatchObject({
      text: '公开',
      variant: 'info',
      effectivePublic: true,
    })
    expect(getVisibilityPresentation('private', 'published', 'platform')).toMatchObject({
      text: '私有',
      variant: 'neutral',
      detail: '仅平台管理员及已授权组织可访问。',
      effectivePublic: false,
    })
    expect(getVisibilityPresentation('public', 'draft', 'platform')).toMatchObject({
      text: '公开',
      variant: 'info',
      effectivePublic: false,
    })

    // 组织题库
    expect(getVisibilityPresentation('private', 'published', 'organization')).toMatchObject({
      text: '私有',
      variant: 'neutral',
      detail: '仅创建者及有管理权限的组织管理员可访问。',
      effectivePublic: false,
    })
    expect(getVisibilityPresentation('public', 'published', 'school')).toMatchObject({
      text: '组织内可见',
      variant: 'info',
      effectivePublic: true,
    })
    expect(getVisibilityPresentation('public', 'draft', 'organization')).toMatchObject({
      text: '组织内可见',
      variant: 'info',
      effectivePublic: false,
    })

    // 个人题库
    expect(getVisibilityPresentation('private', 'active', 'personal')).toMatchObject({
      text: '私有',
      variant: 'neutral',
      detail: '仅题目所有者本人可访问。',
      effectivePublic: false,
    })
    expect(getVisibilityPresentation('public', 'active', 'personal')).toMatchObject({
      text: '公开',
      variant: 'info',
      effectivePublic: true,
    })
    expect(getVisibilityPresentation('public', 'draft', 'personal')).toMatchObject({
      text: '公开',
      variant: 'info',
      effectivePublic: false,
    })
  })
})
