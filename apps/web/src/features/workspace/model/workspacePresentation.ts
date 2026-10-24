import type { WorkspaceSummary } from '@oi-manager/contracts'
import { workspaceRoleLabel } from './workspaceRouting'
import { getOrganizationTerms } from '@/lib/organizationTerms'

export function workspaceTitle(workspace: WorkspaceSummary): string {
  return workspace.type === 'platform' ? '平台管理' : workspace.type === 'personal' ? '个人空间' : workspace.organizationName || `${getOrganizationTerms(workspace.organizationType).organization}工作区`
}
export function workspaceSubtitle(workspace: WorkspaceSummary, username: string): string {
  return workspace.type === 'platform' ? '平台管理员' : workspace.type === 'personal' ? username : workspaceRoleLabel(workspace.relationLabel, workspace.organizationType)
}
export function isCurrentWorkspace(workspace: WorkspaceSummary, organizationId: string | number | undefined): boolean {
  return workspace.type === 'organization'
    ? Boolean(organizationId && String(workspace.organizationId) === String(organizationId))
    : workspace.type === 'personal' && !organizationId
}
export function filterWorkspaces(workspaces: WorkspaceSummary[], query: string, username: string): WorkspaceSummary[] {
  const search = query.trim().toLocaleLowerCase()
  return search ? workspaces.filter(workspace => `${workspaceTitle(workspace)} ${workspaceSubtitle(workspace, username)}`.toLocaleLowerCase().includes(search)) : workspaces
}
