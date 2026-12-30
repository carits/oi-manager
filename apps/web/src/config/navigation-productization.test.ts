import fs from 'node:fs'
import { describe, expect, it } from 'vitest'
import { getActiveNavItem, getNavConfig, personalNav, platformAdminNav, schoolManagerNav, studentNav, superAdminNav, teacherNav } from './navigation'
import { getNavigationIcon, hasNavigationIcon } from './navigationIcons'

describe('human navigation productization', () => {
  it('gives students direct access to their home and submissions', () => {
    expect(studentNav.items.map(item => item.label)).toEqual(expect.arrayContaining(['首页', '作业', '评测记录']))
    expect(studentNav.items.find(item => item.label === '首页')?.href).toBe('overview')
    expect(studentNav.items.find(item => item.label === '评测记录')?.href).toBe('submissions')
  })
  it('groups personal, school and platform navigation by user intent', () => {
    for (const config of [personalNav, teacherNav, schoolManagerNav, platformAdminNav]) expect(config.items.filter(item => item.href !== config.items[0]?.href).some(item => item.group)).toBe(true)
    expect(teacherNav.items.some(item => item.group === '教学')).toBe(true)
    expect(personalNav.items.some(item => item.group === '资源')).toBe(true)
  })
  it('gives every configured navigation item an explicit icon', () => {
    for (const config of [personalNav, studentNav, teacherNav, schoolManagerNav, platformAdminNav, superAdminNav]) expect(config.items.filter(item => !hasNavigationIcon(item.href))).toEqual([])
  })
  it('keeps diagnostics in primary navigation and teacher management under its school parent', () => {
    expect(teacherNav.items).toEqual(expect.arrayContaining([expect.objectContaining({ label: '评测记录', href: 'submissions' })]))
    expect(schoolManagerNav.items).toEqual(expect.arrayContaining([
      expect.objectContaining({ label: '学生', href: 'management?tab=students' }),
      expect.objectContaining({ label: '学校管理', href: 'management?tab=applications' }),
    ]))
    const management = fs.readFileSync(new URL('../components/organization-pages/teacher/management/page.tsx', import.meta.url), 'utf8')
    expect(management).toContain("label: terms.coach + '与权限'")
    expect(management).toContain("activeTab === 'teachers' && isManager")
    expect(management).toContain('<TeachersManagementContent />')
  })
  it('uses organization terms for non-school workspaces without changing route semantics', () => {
    const config = getNavConfig('organization_admin', 'organization', 'training_institution')
    expect(config.items).toEqual(expect.arrayContaining([
      expect.objectContaining({ label: '学员', href: 'management?tab=students' }),
      expect.objectContaining({ label: '机构信息', href: 'campus' }),
      expect.objectContaining({ label: '机构管理', href: 'management?tab=applications' }),
    ]))
    expect(config.items.some(item => item.label === '学校')).toBe(false)
  })
  it.each(['school', 'training_institution', 'coach_studio'])('%s 的组织称谓不影响图标和当前导航项', type => {
    const items = getNavConfig('organization_admin', 'organization', type).items
    for (const href of ['campus', 'management?tab=students', 'management?tab=applications']) {
      const item = items.find(entry => entry.href === href)!
      expect(getActiveNavItem(`/org/1/${href}`, items)).toBe(item)
      expect(hasNavigationIcon(item.href)).toBe(true)
      expect(getNavigationIcon(item.href)).toBe(getNavigationIcon(href))
    }
  })
  it('管理员旧收藏与首页统一进入账号中心', () => {
    const home = fs.readFileSync(new URL('../app/admin/page.tsx', import.meta.url), 'utf8')
    for (const page of ['security', 'platform-bindings', 'profile']) {
      const legacyPath = `/admin/${page}`
      const accountPath = `/account/${page}`
      const redirect = fs.readFileSync(new URL(`../app${legacyPath}/page.tsx`, import.meta.url), 'utf8')
      expect(redirect).toContain(`redirect('${accountPath}')`)
      expect(home).not.toContain(`href="${legacyPath}"`)
      if (page !== 'profile') expect(home).toContain(`href="${accountPath}"`)
    }
  })
  it('does not silently render the dashboard for unknown or forbidden organization modules', () => {
    const route = fs.readFileSync(new URL('../app/org/[organizationId]/[module]/page.tsx', import.meta.url), 'utf8')
    const resourceRoute = fs.readFileSync(new URL('../app/org/[organizationId]/[module]/[...segments]/page.tsx', import.meta.url), 'utf8')
    expect(route).toContain('status="403"')
    expect(route).toContain('status="404"')
    expect(route).not.toContain('router.replace(`/org/${organizationId}/overview`)')
    expect(resourceRoute).toContain('status="404"')
    expect(resourceRoute).not.toContain('router.replace(`${prefix}/${module}`)')
  })
  it('keeps account settings separate from business and workspace navigation', () => {
    const shell = fs.readFileSync(new URL('../components/AppShell.tsx', import.meta.url), 'utf8')
    for (const title of ['个人信息', '账号安全', '平台绑定']) expect(shell).toContain(title)
    expect(shell).not.toContain('>知识广场</Link>')
    expect(shell).not.toContain('>我的文章</Link>')
    expect(shell).not.toContain('切换身份')
    expect(shell.match(/<WorkspaceSwitcher\b/g)).toHaveLength(1)
    expect(shell.match(/alt="Carits 平台"/g)).toHaveLength(1)
    expect(shell).not.toContain('>我的钱包</Link>')
    expect(shell).not.toContain('>好友与私信</Link>')
  })
  it('知识广场仅保留个人和平台管理入口，组织导航不显示社区分组', () => {
    expect(personalNav.items.find(item => item.label === '知识广场')?.href).toBe('/personal/knowledge')
    for (const role of ['student', 'teacher', 'school_principal', 'organization_admin']) {
      const { items } = getNavConfig(role, 'organization')
      expect(items.some(item => item.group === '社区' || item.label === '知识广场' || item.href === 'knowledge')).toBe(false)
      expect(items.map(item => item.href)).toEqual(expect.arrayContaining(['teams', 'rankings']))
    }
    expect(platformAdminNav.items.find(item => item.label === '知识广场')?.href).toBe('/platform-admin/knowledge')
    expect(superAdminNav.items.find(item => item.label === '知识广场')?.href).toBe('/admin/knowledge')
  })
  it('fully hides the collapsed desktop sidebar and keeps the mobile drawer', () => {
    const shell = fs.readFileSync(new URL('../components/AppShell.tsx', import.meta.url), 'utf8')
    const styles = fs.readFileSync(new URL('../components/AppShell.module.css', import.meta.url), 'utf8')
    expect(shell).toContain("matchMedia('(min-width: 1100px)')")
    expect(shell).toContain("'expanded' : 'collapsed'")
    expect(shell).toContain("'drawer' : 'closed'")
    expect(shell).toContain('compactWorkspaceSwitcher')
    expect(styles).toContain('--collapsed-sidebar-width: 0px')
    expect(styles).toContain(".shell[data-desktop-sidebar='collapsed'] .sidebar { visibility: hidden; pointer-events: none; border: 0; padding: 0; }")
    expect(styles).not.toContain('.sidebar:not(.sidebarOpen)')
    expect(styles).toContain('@media (min-width: 1100px)')
    const switcherStyles = fs.readFileSync(new URL('../features/workspace/ui/WorkspaceSwitcher.module.css', import.meta.url), 'utf8')
    expect(switcherStyles).toContain(".root[data-compact='true']")
    expect(switcherStyles).toContain('position: fixed')
  })
})
