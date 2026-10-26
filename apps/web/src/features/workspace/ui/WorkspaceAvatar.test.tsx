// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it } from 'vitest'
import type { WorkspaceSummary } from '@oi-manager/contracts'
import { WorkspaceAvatar } from './WorkspaceAvatar'

const organization: WorkspaceSummary = { type: 'organization', organizationId: 42, organizationName: '第一中学', organizationType: 'school', organizationMembershipId: 9, memberRole: 'owner', relationType: 'member', relationLabel: '学校负责人', availableModules: [], avatarUrl: '/org-avatar.png', logoUrl: '/org-logo.png' }
const dispose: Array<() => void> = []
function mount(workspace: WorkspaceSummary, avatar?: string) {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  const host = document.createElement('div'); document.body.append(host)
  const root = createRoot(host)
  const render = (next: WorkspaceSummary, nextAvatar = avatar) => act(() => root.render(<WorkspaceAvatar workspace={next} avatar={nextAvatar} username="teacher1" />))
  render(workspace)
  dispose.push(() => { act(() => root.unmount()); host.remove() })
  return { host, render, fail: () => act(() => { host.querySelector('img')!.dispatchEvent(new Event('error')) }) }
}
afterEach(() => { dispose.splice(0).forEach(fn => fn()) })
describe('工作区真实品牌图片', () => {
  it('优先组织头像，失败后使用完整 LOGO，再失败才使用默认图标', () => {
    const view = mount(organization)
    expect(view.host.querySelector('img')?.getAttribute('src')).toBe('/org-avatar.png')
    view.fail()
    expect(view.host.querySelector('img')?.getAttribute('src')).toBe('/org-logo.png')
    view.fail()
    expect(view.host.querySelector('img')).toBeNull()
    expect(view.host.querySelector('svg')).not.toBeNull()
  })
  it('只有横向 LOGO 时也能展示，缺失素材时不出现坏图', () => {
    const view = mount({ ...organization, avatarUrl: null })
    expect(view.host.querySelector('img')?.getAttribute('src')).toBe('/org-logo.png')
    view.render({ ...organization, avatarUrl: null, logoUrl: null })
    expect(view.host.querySelector('img')).toBeNull()
  })
  it('个人空间使用账号头像并复用首字回退，不使用组织头像', () => {
    const view = mount({ type: 'personal', availableModules: [] }, '/personal-avatar.png')
    expect(view.host.querySelector('img')?.getAttribute('src')).toBe('/personal-avatar.png')
    view.fail()
    expect(view.host.textContent).toBe('T')
  })
  it('切换组织与头像更新不沿用旧组织失败状态', () => {
    const view = mount(organization)
    view.fail()
    view.render({ ...organization, organizationId: 43 })
    expect(view.host.querySelector('img')?.getAttribute('src')).toBe('/org-avatar.png')
    view.render({ ...organization, avatarUrl: '/new-avatar.png' })
    expect(view.host.querySelector('img')?.getAttribute('src')).toBe('/new-avatar.png')
  })
  it('平台工作区仍使用平台身份图标', () => {
    const view = mount({ type: 'platform', availableModules: [] })
    expect(view.host.querySelector('svg')).not.toBeNull()
    expect(view.host.querySelector('img')).toBeNull()
  })
})
