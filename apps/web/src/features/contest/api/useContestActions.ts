import { useState, useCallback, useRef } from 'react'
import { useRouter } from 'next/navigation'
import apiClient from '@/lib/apiClient'
import { createClientUUID } from '@/lib/uuid'
import { saveBlobDownload } from '@/lib/download'
import { useToast } from '@/components/ui/Toast'
import type { ContestInfo, ContestProblem, Attachment } from '../model/types'
import { listHref } from '@/features/workspace'

export function useContestActions(
  contestId: string,
  contest: ContestInfo | null,
  basePath: string,
  teamId: string | null | undefined,
  selectedProblemId: string | null,
  problems: ContestProblem[],
  activeTab: string,
) {
  const router = useRouter()
  const toast = useToast()

  // Submit modal state
  const [showSubmitModal, setShowSubmitModal] = useState(false)
  const [submitLanguage, setSubmitLanguage] = useState('cpp')
  const [submitCode, setSubmitCode] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const submitKeyRef = useRef<string | null>(null)

  // Edit/delete state
  const [showEditModal, setShowEditModal] = useState(false)
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false)
  const [deleting, setDeleting] = useState(false)

  const handleSubmitCode = useCallback(async () => {
    if (!selectedProblemId || !submitCode.trim()) {
      toast.error('请输入代码')
      return
    }
    setSubmitting(true)
    try {
      submitKeyRef.current ||= createClientUUID()
      const result = await apiClient.mutate<{ submissionId?: number }>(
        `/api/contests/${contestId}/submit`,
        'POST',
        {
          contestProblemId: selectedProblemId,
          language: submitLanguage,
          code: submitCode,
          submitMethod: 'local',
        },
        { headers: { 'Idempotency-Key': submitKeyRef.current } },
      )
      if (result.ok) {
        submitKeyRef.current = null
        toast.success('提交成功，评测详情已打开')
        setShowSubmitModal(false)
        // 打开提交详情
        if (result.data?.submissionId) {
          return result.data.submissionId
        }
      } else {
        if (result.error.status > 0 && result.error.status < 500) {
          submitKeyRef.current = null
        }
        toast.error(result.error.userMessage || '提交失败')
      }
      return null
    } catch {
      toast.error('提交失败')
      return null
    } finally {
      setSubmitting(false)
    }
  }, [selectedProblemId, submitCode, submitLanguage, contestId, toast])

  const handleDelete = useCallback(async () => {
    if (!contest) return false
    setDeleting(true)
    try {
      const res = await apiClient.delete(`/api/contests/${contest.id}`)
      if (res.success) {
        toast.success('训练已删除')
        const listKind = contest.type === 'homework' ? 'homework' : contest.type === 'contest' ? 'contest' : 'contest'
        const currentPath = window.location.pathname
        const organizationId = currentPath.match(/^\/org\/([^/]+)/)?.[1]
        const workspace = currentPath.startsWith('/personal/')
          ? 'personal' as const
          : currentPath.startsWith('/platform-admin/') || currentPath.startsWith('/admin/')
            ? 'platform' as const
            : 'organization' as const
        const platformBasePath = currentPath.startsWith('/admin/') ? '/admin' as const : '/platform-admin' as const
        router.push(teamId ? `${basePath}/${teamId}?tab=${listKind === 'contest' ? 'contest' : listKind}` : listHref(listKind, { workspace, organizationId, platformBasePath, accountRole: 'user', organizationRole: 'teacher' }))
        return true
      } else {
        console.error('Contest deletion response:', res); toast.error('删除失败')
        return false
      }
    } catch {
      toast.error('删除失败')
      return false
    } finally {
      setDeleting(false)
    }
  }, [contest, basePath, teamId, router, toast])

  const handleDownloadAttachment = useCallback(async (attachment: Attachment) => {
    try {
      const result = await apiClient.download(attachment.fileUrl)
      saveBlobDownload(result.blob, attachment.fileName)
    } catch {
      toast.error('下载失败')
    }
  }, [toast])

  return {
    // Submit
    showSubmitModal, setShowSubmitModal,
    submitLanguage, setSubmitLanguage,
    submitCode, setSubmitCode,
    submitting,
    handleSubmitCode,
    // Edit/delete
    showEditModal, setShowEditModal,
    showDeleteConfirm, setShowDeleteConfirm,
    deleting,
    handleDelete,
    // Download
    handleDownloadAttachment,
  }
}
