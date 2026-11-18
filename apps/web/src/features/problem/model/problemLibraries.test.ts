import { describe, expect, it } from 'vitest'
import { libraryTargetForWorkspace, visibleWorkspaceLibraries, type LibraryEntry } from './problemLibraries'

const personal: LibraryEntry = { scope: 'personal', organizationId: null, canCreate: true }
const organization: LibraryEntry = { scope: 'organization', organizationId: 42, canCreate: true }
const otherOrg: LibraryEntry = { ...organization, organizationId: 43 }
const platform: LibraryEntry = { scope: 'platform', organizationId: null, canCreate: false }

describe('题库工作区与服务端目录', () => {
  it('从当前 URL 生成明确创建目标', () => {
    expect(libraryTargetForWorkspace('/personal/problems/new')).toEqual({ scope: 'personal' })
    expect(libraryTargetForWorkspace('/org/42/problems/new')).toEqual({
      scope: 'organization',
      organizationId: 42,
    })
    expect(libraryTargetForWorkspace('/platform-admin/problems/new')).toEqual({ scope: 'platform' })
    expect(() => libraryTargetForWorkspace('/org/bad/problems')).toThrow()
    expect(() => libraryTargetForWorkspace('/org/9007199254740993/problems')).toThrow()
    expect(() => libraryTargetForWorkspace('/unknown')).toThrow()
  })
  it('组织仅显示本工作区与平台目录', () => {
    expect(
      visibleWorkspaceLibraries([personal, platform, otherOrg, organization], {
        scope: 'organization',
        organizationId: 42,
      }),
    ).toEqual([organization, platform])
  })
  it('个人工作区优先显示自己的题库，遵循服务端入口权限', () => {
    expect(visibleWorkspaceLibraries([platform, organization, personal], { scope: 'personal' })).toEqual([
      personal,
      platform,
    ])
    expect(visibleWorkspaceLibraries([otherOrg, platform], { scope: 'personal' })).toEqual([platform])
    expect(visibleWorkspaceLibraries([], { scope: 'personal' })).toEqual([])
  })
})
