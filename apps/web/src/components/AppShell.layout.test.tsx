import { readFileSync } from 'node:fs'
import { createElement, type AnchorHTMLAttributes } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { AppShell } from './AppShell'

vi.mock('next/navigation', () => ({
  usePathname: () => '/org/org-a/overview',
  useSearchParams: () => new URLSearchParams(),
}))
vi.mock('next/link', () => ({ default: (props: AnchorHTMLAttributes<HTMLAnchorElement>) => createElement('a', props) }))
vi.mock('@/features/auth', () => ({ useAuth: () => ({
  user: { userId: 'user-1', username: 'teacher1', accountRole: 'user', organizationId: 'org-a', organizationName: 'School A', organizationRole: 'teacher' },
  logout: () => undefined,
}) }))
vi.mock('@/features/workspace', () => ({ WorkspaceSwitcher: ({ compact }: { compact?: boolean }) => createElement('button', { 'data-workspace-trigger': true, 'data-compact': compact || undefined }, 'School A') }))
vi.mock('@/features/chat', () => ({ ChatButton: () => createElement('button', { 'data-chat-trigger': true }, 'Chat') }))
vi.mock('@/features/notification', () => ({ NotificationBell: () => createElement('button', { 'data-notification-trigger': true }, 'Notifications') }))
vi.mock('@/components/navigation/UnsavedChangesProvider', () => ({ useNavigationGuard: () => ({ requestAction: () => undefined }) }))
vi.mock('@/components/user/UserAvatar', () => ({ UserAvatar: () => null }))

describe('账号菜单入口', () => {
  it('从个人信息开始，不重复提供个人主页入口', () => {
    const source = readFileSync(new URL('./AppShell.tsx', import.meta.url), 'utf8')
    const items = [...source.matchAll(/role="menuitem"[^>]*>([\s\S]*?)<\/(?:Link|button)>/g)]
    expect(items[0]?.[1]).toContain('个人信息')
    expect(items.some(item => item[1].includes('个人主页'))).toBe(false)
    expect(source).toContain('href={accountPaths.profile}')
  })
})

describe('AppShell server first frame', () => {
  it.each([true, false])('serializes the resolved desktop preference (%s) without an effect correction', expanded => {
    const html = renderToString(<AppShell initialSidebarExpanded={expanded}><p>Content</p></AppShell>)
    expect(html).toContain(`data-desktop-sidebar="${expanded ? 'expanded' : 'collapsed'}"`)
    expect(html).toContain('data-drawer-open="false"')
    expect(html).toContain('data-navigation-motion="false"')
    // CSS handles the actual viewport before JavaScript can run.
    expect(html).toContain('data-navigation-mode="pending"')
    expect(html).toMatch(new RegExp(`<aside[^>]*aria-hidden="${expanded ? 'false' : 'true'}"`))
  })
  it('组织首帧只显示当前组织品牌，工作区切换仍是侧栏首个控件', () => {
    const html = renderToString(<AppShell><p>Content</p></AppShell>)
    const header = html.match(/<header\b[\s\S]*?<\/header>/)?.[0] || ''
    const aside = html.match(/<aside\b[\s\S]*?<\/aside>/)?.[0] || ''
    expect(header).toContain('data-brand-scope="organization"')
    expect(header).toContain('School A')
    expect(html).not.toContain('alt="Carits 平台"')
    expect(html.match(/data-workspace-trigger/g)).toHaveLength(1)
    expect(header).not.toContain('data-workspace-trigger')
    expect(aside.indexOf('data-workspace-trigger')).toBeGreaterThan(-1)
    expect(aside.indexOf('data-workspace-trigger')).toBeLessThan(aside.indexOf('<nav'))
    expect(header.indexOf('data-chat-trigger')).toBeGreaterThan(-1)
    expect(header.indexOf('data-chat-trigger')).toBeLessThan(header.indexOf('data-notification-trigger'))
    expect(html).toContain('data-app-content="true"')
  })
  it('hides the sidebar workspace control when the desktop preference is collapsed', () => {
    const html = renderToString(<AppShell initialSidebarExpanded={false}><p>Content</p></AppShell>)
    expect(html).toContain('data-desktop-sidebar="collapsed"')
    expect(html).toContain('data-workspace-trigger="true"')
    expect(html).toMatch(/<aside[^>]*aria-hidden="true"/)
  })
})
