import { describe, expect, it } from 'vitest'
import { getPublishStatusPresentation, getVisibilityPresentation } from './problemVisibilityPresentation'

describe('problemVisibilityPresentation', () => {
  it('maps platform status x visibility matrix accurately', () => {
    expect(getPublishStatusPresentation('published', 'platform').text).toBe('已发布')
    expect(getPublishStatusPresentation('draft', 'platform').text).toBe('草稿')
    expect(getPublishStatusPresentation('archived', 'platform').text).toBe('已归档')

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
      variant: 'warning',
      effectivePublic: false,
    })
    expect(getVisibilityPresentation('private', 'draft', 'platform')).toMatchObject({
      text: '公开范围未生效',
      variant: 'neutral',
      effectivePublic: false,
    })
    expect(getVisibilityPresentation('public', 'archived', 'platform')).toMatchObject({
      text: '已归档（不公开）',
      effectivePublic: false,
    })
  })

  it('keeps organization and personal library labels explicit', () => {
    expect(getVisibilityPresentation('private', 'published', 'organization').text).toBe('组织内可见')
    expect(getVisibilityPresentation('private', 'published', 'school').text).toBe('组织内可见')
    expect(getVisibilityPresentation('private', 'active', 'personal').text).toBe('仅本人可见')
    expect(getPublishStatusPresentation('active', 'personal').text).toBe('已启用')
  })
})
