import { canNavigate, fallbackHref, listHref, nextWorkspaceFocusIndex, notificationTeamHref, organizationUnavailableMessage, resolveNotificationHref, resourceHref, workspaceHref, workspaceRoleLabel } from './workspaceRouting'
import { describe, expect, it } from 'vitest'
import { organizationModulesForRole, type WorkspaceSummary } from '@oi-manager/contracts'

describe('组织路由能力', () => {
  const organization = { workspace: 'organization' as const, organizationId: '1', accountRole: 'user', organizationRole: 'student' }

  it('只生成组织和个人规范路径', () => {
    expect(resourceHref('team', organization, 'team_1')).toBe('/org/1/teams/team_1')
    expect(resourceHref('contest', organization, 18)).toBe('/org/1/contests/18')
    expect(resourceHref('submission', organization, 9)).toBe('/org/1/submissions/9')
    expect(listHref('homework', organization)).toBe('/org/1/homeworks')
    expect(listHref('training', organization)).toBe('/org/1/training-sessions')
    expect(resourceHref('training', organization, 7)).toBe('/org/1/training-sessions/7')
    expect(notificationTeamHref('organization', '1', 'team:team_1')).toBe('/org/1/teams/team_1')
  })

  it('缺少组织上下文时拒绝生成资源地址', () => {
    expect(resourceHref('team', { workspace: 'organization', accountRole: 'user', organizationRole: 'teacher' }, 'team_1')).toBeNull()
    expect(fallbackHref({ workspace: 'organization', accountRole: 'user', organizationRole: 'teacher' })).toBe('/identity')
    expect(canNavigate(null)).toBe(false)
    expect(resourceHref('training', { ...organization, organizationId: undefined }, 7)).toBeNull()
    expect(resourceHref('training', { workspace: 'platform', accountRole: 'platform_admin' }, 7)).toBeNull()
    expect(resourceHref('training', organization, '  ')).toBeNull()
  })

  it('个人路径保持隔离', () => {
    const personal = { workspace: 'personal' as const, accountRole: 'user' }
    expect(resourceHref('team', personal, 'team_1')).toBe('/personal/teams/team_1')
    expect(listHref('contest', personal)).toBe('/personal/contests')
    expect(listHref('training', personal)).toBe('/personal/training-sessions')
    expect(resourceHref('training', personal, 7)).toBe('/personal/training-sessions/7')
    expect(notificationTeamHref('personal', undefined, 'team:team_1')).toBe('/personal/teams/team_1')
    expect(notificationTeamHref('platform', undefined, 'team:team_1')).toBeNull()
    expect(resolveNotificationHref('organization', '1', '/account/notifications')).toBe('/account/notifications')
    expect(resolveNotificationHref('organization', '1', 'team:team_1')).toBe('/org/1/teams/team_1')
  })

  it('切换工作区时保留合法模块和管理子视图', () => {
    const personal: WorkspaceSummary = { type: 'personal', availableModules: [] }
    const campus: WorkspaceSummary = {
      type: 'organization', organizationId: 1, organizationName: '学校', organizationType: 'school',
      organizationMembershipId: 1, memberRole: 'student', relationType: 'enrolled',
      relationLabel: '本校学生', availableModules: [],
    }
    expect(workspaceHref(personal, 'knowledge')).toBe('/personal/knowledge')
    expect(workspaceHref(campus, 'knowledge')).toBe('/org/1/overview')
    expect(workspaceHref({ ...campus, availableModules: ['knowledge'] }, 'knowledge')).toBe('/org/1/overview')
    expect(workspaceHref({ ...campus, availableModules: ['submissions'] }, 'submissions')).toBe('/org/1/submissions')
    expect(workspaceHref({ ...campus, memberRole: 'school_principal', relationLabel: '学校负责人', availableModules: ['management'] }, 'management', 'tab=wallet')).toBe('/org/1/management?tab=wallet')
    expect(workspaceHref({ ...campus, relationLabel: '学校负责人', availableModules: ['management'] }, 'management', 'tab=teachers')).toBe('/org/1/overview')
    expect(workspaceHref({ ...campus, memberRole: 'organization_admin', availableModules: [] }, 'management', 'tab=teachers')).toBe('/org/1/overview')
  })

  it.each(['school_principal', 'organization_admin', 'teacher'])('切换到 %s 时根据目标角色保留分区，清除原组织参数', memberRole => {
    const target: WorkspaceSummary = {
      type: 'organization', organizationId: 2, organizationName: '目标组织',
      organizationType: memberRole === 'organization_admin' ? 'training_institution' : 'school',
      organizationMembershipId: 2, memberRole, relationType: 'employee',
      relationLabel: memberRole === 'teacher' ? '学校负责人' : '成员', availableModules: [...organizationModulesForRole(memberRole)],
    }
    expect(workspaceHref(target, 'problems')).toBe('/org/2/problems')
    const base = '/org/2/management'
    for (const tab of ['teachers', 'settings', 'guardian', 'branding']) {
      expect(workspaceHref(target, 'management', `tab=${tab}&applicationId=1&studentId=4&q=name`))
        .toBe(memberRole === 'teacher' ? base : `${base}?tab=${tab}`)
    }
    for (const tab of ['applications', 'invitations', 'wallet']) {
      expect(workspaceHref(target, 'management', `tab=${tab}&applicationId=1&q=name`)).toBe(`${base}?tab=${tab}`)
    }
    expect(workspaceHref(target, 'management', 'tab=unknown')).toBe(base)
    expect(workspaceHref(target, 'management', 'tab=students&studentId=10')).toBe(base)
  })

  it('按组织类型显示学习者和教学人员称谓', () => {
    expect(workspaceRoleLabel('student', 'training_institution')).toBe('学员')
    expect(workspaceRoleLabel('teacher', 'coach_studio')).toBe('教练')
    expect(workspaceRoleLabel('organization_admin', 'coach_studio')).toBe('工作室负责人')
    expect(workspaceRoleLabel('school_principal', 'training_institution')).toBe('机构负责人')
  })

  it('将组织角色枚举转换为中文显示名称', () => {
    expect(workspaceRoleLabel('student')).toBe('学生')
    expect(workspaceRoleLabel('teacher')).toBe('教师')
    expect(workspaceRoleLabel('school_principal')).toBe('学校负责人')
  })

  it('计算身份浮层的循环键盘焦点', () => {
    expect(nextWorkspaceFocusIndex(-1, 3, 'ArrowDown')).toBe(0)
    expect(nextWorkspaceFocusIndex(-1, 3, 'ArrowUp')).toBe(2)
    expect(nextWorkspaceFocusIndex(2, 3, 'ArrowDown')).toBe(0)
    expect(nextWorkspaceFocusIndex(0, 3, 'ArrowUp')).toBe(2)
    expect(nextWorkspaceFocusIndex(1, 3, 'Home')).toBe(0)
    expect(nextWorkspaceFocusIndex(1, 3, 'End')).toBe(2)
    expect(nextWorkspaceFocusIndex(0, 0, 'ArrowDown')).toBe(-1)
  })

  it('用安全文案解释组织身份失效原因', () => {
    expect(organizationUnavailableMessage('ORGANIZATION_ACCESS_DENIED')).toContain('移除或停用')
    expect(organizationUnavailableMessage('ORGANIZATION_NOT_AVAILABLE')).toContain('组织当前不可用')
    expect(organizationUnavailableMessage('UNKNOWN')).toContain('身份已失效')
  })
})
