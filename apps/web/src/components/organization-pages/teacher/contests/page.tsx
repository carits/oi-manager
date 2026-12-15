'use client'

import { useParams, usePathname, useRouter, useSearchParams } from 'next/navigation'
import { Select } from '@/components/ui/FormControls'
import { getOrganizationTerms } from '@/lib/organizationTerms'
import { useAuth } from '@/features/auth'
import { currentWorkspacePrefix } from '@/lib/workspacePath'
import { useResource } from '@/hooks/useResource'
import { TeamContestList } from '@/features/contest/TeamContestList'
import { AsyncRegion } from '@/components/ui/AsyncRegion'
import { PageFrame } from '@/components/ui/PageFrame'
import { PageHeader } from '@/components/ui/PageHeader'
import { Toolbar, ToolbarGroup } from '@/components/ui/Toolbar'
import styles from '@/components/TrainingIndex.module.css'

interface Team { id: string; name: string }
interface TeamPayload { items?: Team[]; data?: Team[] }
function normalizeTeams(payload: TeamPayload | Team[] | undefined) { return Array.isArray(payload) ? payload : payload?.items || payload?.data || [] }

export default function TeacherContestsPage() {
  const { sessionKey, user } = useAuth()
  const router = useRouter()
  const pathname = usePathname()
  const { organizationId } = useParams<{ organizationId?: string }>()
  const pathPrefix = currentWorkspacePrefix(pathname, '/personal/contests', '/contests')
  const searchParams = useSearchParams()
  const canManage = Boolean(user?.organizationCapabilities?.includes('contest.manage'))
  const fromOverview = canManage && searchParams.get('create') === '1' && searchParams.get('from') === 'overview'
  const teamEndpoint = organizationId
    ? `/api/teams?organizationId=${encodeURIComponent(organizationId)}&view=mine&pageSize=100`
    : '/api/teams?view=mine&pageSize=100'
  const resource = useResource<TeamPayload | Team[]>(teamEndpoint, { sessionKey, isEmpty: data => normalizeTeams(data).length === 0 && !organizationId, dedupingInterval: 30000 })
  const teams = normalizeTeams(resource.data)
  const scopeOptions = [...(organizationId ? [{ value: 'organization:' + organizationId, label: getOrganizationTerms(user?.organizationType).organization + '比赛' }] : []), ...teams.map(team => ({ value: 'team:' + team.id, label: team.name }))]
  const requestedTeamId = searchParams.get('teamId')
  const requestedScope = requestedTeamId ? `team:${requestedTeamId}` : searchParams.get('scope')
  const activeScope = scopeOptions.some(option => option.value === requestedScope) ? requestedScope! : scopeOptions[0]?.value
  const setScope = (scope: string) => { const params = new URLSearchParams(searchParams.toString()); params.delete('scope'); const [type, id] = scope.split(':'); type === 'team' ? params.set('teamId', id) : params.delete('teamId'); router.replace(pathPrefix + '/contests?' + params, { scroll: false }) }
  const [scopeType, scopeId] = activeScope?.split(':') || []

  return (
    <PageFrame>
      <PageHeader title='比赛' />
      <AsyncRegion state={resource.state} onRetry={resource.retry} emptyText='暂无可管理的比赛范围' skeletonRows={5}>
        {() => <>
          <Toolbar><ToolbarGroup><label htmlFor='contest-scope' className={styles.summary}>比赛范围</label><Select id='contest-scope' className={styles.scopeSelect} value={activeScope} onChange={event => setScope(event.target.value)}>{scopeOptions.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}</Select></ToolbarGroup></Toolbar>
          {scopeType === 'organization' && scopeId ? <TeamContestList
            key={scopeId} organizationId={scopeId} basePath={pathPrefix} isAdmin={canManage} mode='contest'
            onQuickCreateClose={fromOverview ? () => router.replace(pathPrefix + '/overview') : undefined}
          /> : scopeType === 'team' && scopeId ? <TeamContestList key={scopeId} teamId={scopeId} basePath={pathPrefix} isAdmin mode='contest' /> : null}
        </>}
      </AsyncRegion>
    </PageFrame>
  )
}
