'use client'

import { useEffect } from 'react'
import dynamic from 'next/dynamic'
import { useParams, useRouter } from 'next/navigation'
import { useAuth } from '@/features/auth'
import { ContextualRecovery } from '@/components/navigation/ContextualRecovery'
import { RouteLoadingFallback } from '@/components/ui/RouteLoadingFallback'
import { getOrganizationTerms } from '@/lib/organizationTerms'

const loading = () => <RouteLoadingFallback />

const TeacherHome = dynamic(() => import('@/components/organization-pages/teacher/page'), { loading })
const StudentHome = dynamic(() => import('@/components/organization-pages/student/page'), { loading })
const OrganizationCampusPage = dynamic(() => import('@/components/campus/OrganizationCampusPage'), { loading })
const TeamPage = dynamic(() => import('@/components/organization-pages/teacher/teams/page'), { loading })
const StudentTeamPage = dynamic(() => import('@/components/organization-pages/student/team/page'), { loading })
const TeacherHomeworkPage = dynamic(() => import('@/components/organization-pages/teacher/homeworks/page'), { loading })
const StudentHomeworkPage = dynamic(() => import('@/components/organization-pages/student/homeworks/page'), { loading })
const TeacherContestsPage = dynamic(() => import('@/components/organization-pages/teacher/contests/page'), { loading })
const StudentContestsPage = dynamic(() => import('@/components/organization-pages/student/contests/page'), { loading })
const TeacherProblemsPage = dynamic(() => import('@/components/organization-pages/teacher/problems/page'), { loading })
const TeacherProblemListsPage = dynamic(() => import('@/components/organization-pages/teacher/problem-lists/page'), { loading })
const StudentProblemListsPage = dynamic(() => import('@/components/organization-pages/student/problem-lists/page'), { loading })
const TeacherRankingsPage = dynamic(() => import('@/components/organization-pages/teacher/rankings/page'), { loading })
const CampusManagementPage = dynamic(() => import('@/components/organization-pages/teacher/management/page'), { loading })
const StudentRankingsPage = dynamic(() => import('@/components/organization-pages/student/rating/page'), { loading })
const TrainingSessionListPage = dynamic(
  () => import('@/features/training-session/TrainingSessionListPage').then(mod => mod.TrainingSessionListPage),
  { loading },
)
const SubmissionList = dynamic(() => import('@/features/submission').then(mod => mod.SubmissionList), { loading })
const BlogDiscovery = dynamic(() => import('@/features/blog').then(mod => mod.BlogDiscovery), { loading })

const studentModules = new Set(['overview', 'campus', 'teams', 'homeworks', 'contests', 'training-sessions', 'problem-lists', 'rankings', 'submissions', 'knowledge'])
const knownModules = new Set([...studentModules, 'management', 'problems'])
const legacyModules = new Set(['carits', 'contributions', 'students', 'teachers', 'wallet'])

export default function OrgPage() {
  const { module, organizationId } = useParams<{ module: string; organizationId: string }>()
  const router = useRouter()
  const { user, status } = useAuth()
  const contextMatches = String(user?.organizationId) === String(organizationId) && Boolean(user?.organizationRole)
  const workspaceRole = contextMatches ? user?.organizationRole || null : null
  const terms = getOrganizationTerms(user?.organizationType)
  const student = workspaceRole === 'student'
  const studentModuleAllowed = !student || studentModules.has(module)

  useEffect(() => {
    const legacyTarget: Record<string, string> = {
      carits: '/org/' + organizationId + '/management?tab=wallet',
      contributions: '/org/' + organizationId + '/rankings?tab=contribution',
      students: '/org/' + organizationId + '/management?tab=students',
      teachers: '/org/' + organizationId + '/management?tab=teachers',
      wallet: '/org/' + organizationId + '/management?tab=wallet',
    }
    if (legacyTarget[module]) router.replace(legacyTarget[module])
  }, [module, organizationId, router])

  if (legacyModules.has(module)) return <ContextualRecovery status="404" title="页面正在迁移" description="正在为你打开新的位置，请稍候。" />
  if (status === 'degraded') return <ContextualRecovery status="error" title={terms.organization + '工作区暂时无法加载'} description="服务暂时不可用，请刷新后重试。" />
  if (!contextMatches) return <ContextualRecovery status="403" title={'无法打开该' + terms.organization} description={'当前账号尚未加入该' + terms.organization + '。'} />
  if (!knownModules.has(module)) return <ContextualRecovery status="404" title={'这里没有这个' + terms.organization + '页面'} description="链接可能已经失效，或功能位置发生了变化。" />
  if (!studentModuleAllowed) return <ContextualRecovery status="403" title="无法访问该页面" description={'你当前以' + terms.learner + '身份进入该' + terms.organization + '，此功能仅' + terms.coach + '或' + terms.organization + '负责人可以使用。'} />
  if (module === 'overview') return student ? <StudentHome /> : <TeacherHome />
  if (module === 'campus') return <OrganizationCampusPage />
  if (module === 'management' && !student) return <CampusManagementPage />
  if (module === 'teams') return student ? <StudentTeamPage /> : <TeamPage />
  if (module === 'homeworks') return student ? <StudentHomeworkPage /> : <TeacherHomeworkPage />
  if (module === 'contests') return student ? <StudentContestsPage /> : <TeacherContestsPage />
  if (module === 'training-sessions') return <TrainingSessionListPage organizationId={organizationId} />
  if (module === 'problems' && !student) return <TeacherProblemsPage />
  if (module === 'problem-lists') return student ? <StudentProblemListsPage /> : <TeacherProblemListsPage />
  if (module === 'rankings') return student ? <StudentRankingsPage /> : <TeacherRankingsPage />
  if (module === 'submissions') return <SubmissionList viewRole={student ? 'student' : 'teacher'} />
  if (module === 'knowledge') return <BlogDiscovery workspaceBasePath={`/org/${organizationId}/knowledge`} embedded />
  return <ContextualRecovery status="404" title={'这里没有这个' + terms.organization + '页面'} description="链接可能已经失效，或功能位置发生了变化。" />
}
