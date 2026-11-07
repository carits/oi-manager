'use client'

import { useCallback, useEffect, useState } from 'react'
import { createTeam as createTeamRequest, listMyTeamInvitations, respondToTeamInvitation, TeamListPage, type Invitation, type TeamItem } from '@/features/team'
import { useAuth } from '@/features/auth'
import { useTeams, type Team } from '@/features/team'
import { useToast } from '@/components/ui/Toast'
import { useUrlQuery } from '@/hooks/useUrlQuery'

type TeamTab = 'mine' | 'all'
type InvitationPayload = Omit<Invitation, 'type'>

export default function PersonalTeamsPage() {
  const { sessionKey } = useAuth()
  const { searchParams, updateQuery } = useUrlQuery()
  const toast = useToast()
  const pageValue = Number(searchParams.get('page'))
  const pageSizeValue = Number(searchParams.get('pageSize'))
  const page = Number.isSafeInteger(pageValue) && pageValue > 0 ? pageValue : 1
  const pageSize = Number.isSafeInteger(pageSizeValue) && pageSizeValue > 0 ? pageSizeValue : 12
  const activeTab: TeamTab = searchParams.get('tab') === 'all' ? 'all' : 'mine'
  const [invitations, setInvitations] = useState<Invitation[]>([])
  const [loadingInvitations, setLoadingInvitations] = useState(true)
  const [processingInvitation, setProcessingInvitation] = useState<string | null>(null)
  const [createModalOpen, setCreateModalOpen] = useState(false)
  const [creating, setCreating] = useState(false)

  const resource = useTeams({
    page,
    pageSize,
    view: activeTab === 'mine' ? 'mine' : 'all',
  }, sessionKey)

  const teams: TeamItem[] = (resource.data?.data || []).map((team: Team) => ({
    id: String(team.id),
    name: team.name,
    avatar: team.avatar,
    description: team.description,
    isPublic: team.isPublic,
    school: null,
    owner: team.owner ? { ...team.owner, id: String(team.owner.id) } : null,
    _count: team._count,
  }))

  const fetchInvitations = useCallback(async () => {
    if (!sessionKey) return
    setLoadingInvitations(true)
    try {
      const [memberResult, adminResult] = await Promise.all([
        listMyTeamInvitations('all'),
        listMyTeamInvitations('admin'),
      ])
      const members = memberResult.map(item => ({ ...item, teamId: String(item.teamId), schoolName: '', type: 'member' as const }))
      const admins = adminResult.map(item => ({ ...item, teamId: String(item.teamId), schoolName: '', type: 'admin' as const }))
      setInvitations([...admins, ...members])
    } finally {
      setLoadingInvitations(false)
    }
  }, [sessionKey])

  useEffect(() => { void fetchInvitations() }, [fetchInvitations])

  const processInvitation = async (id: string, type: 'admin' | 'member', action: 'accept' | 'reject') => {
    setProcessingInvitation(id)
    try {
      const result = await respondToTeamInvitation(id, action, type === 'admin' ? 'admin' : 'all')
      if (!result.ok) return toast.error(result.error.userMessage || '操作失败')
      setInvitations(current => current.filter(invitation => invitation.id !== id))
      if (action === 'accept') await resource.refetch()
    } finally {
      setProcessingInvitation(null)
    }
  }

  const createTeam = async (form: { name: string; description: string; isPublic: boolean; teamId: string }) => {
    setCreating(true)
    try {
      const result = await createTeamRequest({
        id: form.teamId,
        name: form.name,
        description: form.description,
        isPublic: form.isPublic,
      })
      if (!result.ok) {
        toast.error(result.error.userMessage || '创建失败')
        return false
      }
      toast.success('团队创建成功')
      await resource.refetch()
      return true
    } finally {
      setCreating(false)
    }
  }

  const changeTab = (tab: TeamTab) => {
    updateQuery({ tab: tab === 'all' ? 'all' : null, page: null })
  }

  return (
    <TeamListPage
      basePath="/personal/teams"
      teams={teams}
      loading={resource.loading}
      error={resource.error}
      onRetry={resource.refetch}
      page={page}
      pageSize={pageSize}
      total={resource.data?.total || 0}
      totalPages={resource.data?.totalPages || 1}
      onPageChange={value => updateQuery({ page: value > 1 ? String(value) : null })}
      onPageSizeChange={size => updateQuery({ pageSize: size === 12 ? null : String(size), page: null })}
      activeTab={activeTab}
      onTabChange={changeTab}
      invitations={invitations}
      loadingInvitations={loadingInvitations}
      processingInvitation={processingInvitation}
      onAcceptInvitation={(id, type) => void processInvitation(id, type, 'accept')}
      onRejectInvitation={(id, type) => void processInvitation(id, type, 'reject')}
      showCreateButton
      onCreateTeam={createTeam}
      createModalOpen={createModalOpen}
      onOpenCreateModal={() => setCreateModalOpen(true)}
      onCloseCreateModal={() => setCreateModalOpen(false)}
      creating={creating}
    />
  )
}
