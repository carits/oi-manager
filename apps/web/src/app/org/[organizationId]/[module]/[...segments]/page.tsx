'use client'

import { useEffect } from 'react'
import dynamic from 'next/dynamic'
import { useParams, useRouter } from 'next/navigation'
import { useAuth } from '@/features/auth'
import { ContextualRecovery } from '@/components/navigation/ContextualRecovery'
import { RouteLoadingFallback } from '@/components/ui/RouteLoadingFallback'

const loading = () => <RouteLoadingFallback />

const TeamDetailPage = dynamic(() => import('@/features/team').then(mod => mod.TeamDetailPage), { loading })
const ContestDetailPage = dynamic(() => import('@/features/contest/ContestDetailPage').then(mod => mod.ContestDetailPage), { loading })
const ProblemDetail = dynamic(() => import('@/features/problem/ProblemDetail').then(mod => mod.ProblemDetail), { loading })
const ProblemForm = dynamic(() => import('@/features/problem/ProblemForm').then(mod => mod.ProblemForm), { loading })
const ProblemNote = dynamic(() => import('@/features/problem/ProblemNote').then(mod => mod.ProblemNote), { loading })
const SubmissionDetailPage = dynamic(() => import('@/features/submission').then(mod => mod.SubmissionDetailPage), { loading })
const ProblemListDetailPage = dynamic(() => import('@/features/problem/ProblemListDetailPage').then(mod => mod.ProblemListDetailPage), { loading })
const NewProblemListPage = dynamic(() => import('@/features/problem/NewProblemListPage').then(mod => mod.NewProblemListPage), { loading })
const ContestStatementManagementPage = dynamic(() => import('@/features/contest/ContestStatementManagementPage').then(mod => mod.ContestStatementManagementPage), { loading })
const TrainingSessionWorkspace = dynamic(() => import('@/features/training-session/TrainingSessionWorkspace').then(mod => mod.TrainingSessionWorkspace), { loading })
const AssignmentWorkspace = dynamic(() => import('@/features/assignment').then(mod => mod.AssignmentWorkspace), { loading })
const BlogDiscoveryDetail = dynamic(() => import('@/features/blog').then(mod => mod.BlogDiscoveryDetail), { loading })
const OrganizationLearnerDetailPage = dynamic(() => import('@/features/organization-account').then(mod => mod.OrganizationLearnerDetailPage), { loading })

export default function OrganizationResourcePage() {
  const { organizationId, module, segments } = useParams<{ organizationId: string; module: string; segments: string[] }>()
  const { user } = useAuth()
  const router = useRouter()
  const parts = segments || []
  const prefix = `/org/${organizationId}`
  const userType = user?.organizationRole === 'student' ? 'student' : 'teacher'
  const legacyTeamContestId = module === 'teams' && parts.length >= 3 && parts[1] === 'contests' ? parts[2] : null
  const legacyTeamContestSuffix = parts[3] === 'statements' ? '/statements' : ''
  useEffect(() => {
    if (legacyTeamContestId) router.replace(`${prefix}/contests/${legacyTeamContestId}${legacyTeamContestSuffix}`)
  }, [legacyTeamContestId, legacyTeamContestSuffix, prefix, router])

  if (legacyTeamContestId) return <ContextualRecovery title="正在打开比赛" description="比赛详情已统一到学校比赛页面。" />

  if (module === 'learners' && parts.length === 1) return <OrganizationLearnerDetailPage />
  if (module === 'teams' && parts.length === 1) {
    return <TeamDetailPage userType={userType} basePath={`${prefix}/teams`} requiredRole={['teacher', 'school_principal', 'organization_admin', 'student']} teamIdOverride={parts[0]} />
  }
  if (module === 'teams' && parts.length === 3 && ['trainings', 'homeworks'].includes(parts[1])) {
    return <ContestDetailPage basePath={`${prefix}/teams`} contestIdOverride={parts[2]} />
  }
  if (module === 'teams' && parts.length === 4 && ['trainings', 'homeworks'].includes(parts[1]) && parts[3] === 'statements') {
    return <ContestStatementManagementPage contestId={parts[2]} backPath={`${prefix}/teams/${parts[0]}/${parts[1]}/${parts[2]}`} />
  }
  if ((module === 'contests' || module === 'homeworks') && parts.length === 2 && parts[1] === 'statements') {
    return <ContestStatementManagementPage contestId={parts[0]} backPath={`${prefix}/${module}/${parts[0]}`} />
  }
  if (module === 'homeworks' && parts.length === 1) {
    return <AssignmentWorkspace />
  }
  if (module === 'contests' && parts.length === 1) {
    return <ContestDetailPage basePath={prefix} contestIdOverride={parts[0]} />
  }
  if (module === 'training-sessions' && parts.length === 1) return <TrainingSessionWorkspace sessionId={parts[0]} />
  if (module === 'problems' && parts.length === 1 && parts[0] === 'new') {
    return <ProblemForm mode="create" role={userType} />
  }
  if (module === 'problems' && parts.length === 2 && ['edit', 'manage'].includes(parts[1])) {
    return <ProblemForm mode="edit" role={userType} problemId={parts[0]} />
  }
  if (module === 'problems' && parts.length === 2 && parts[1] === 'note') {
    return <ProblemNote role={userType} problemId={parts[0]} />
  }
  if (module === 'problems' && parts.length === 1) return <ProblemDetail role={userType} problemId={parts[0]} />
  if (module === 'submissions' && parts.length === 1) return <SubmissionDetailPage role={userType} submissionId={parts[0]} />
  if (module === 'problem-lists' && parts.length === 1 && parts[0] === 'new') {
    if (userType === 'student') return <ContextualRecovery status="403" title="无法创建题单" description="校园学生不能创建学校题单。" />
    return <NewProblemListPage />
  }
  if (module === 'problem-lists' && parts.length === 1) return <ProblemListDetailPage listIdOverride={parts[0]} />
  if (module === 'knowledge' && parts.length === 1) return <BlogDiscoveryDetail id={parts[0]} workspaceBasePath={`${prefix}/knowledge`} embedded />
  return <ContextualRecovery status="404" title="这里没有这个学校页面" description="链接可能已经失效，或功能位置发生了变化。" />
}
