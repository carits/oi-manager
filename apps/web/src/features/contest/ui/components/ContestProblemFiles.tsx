'use client'

import { useEffect, useState } from 'react'
import { ActivityProblemFiles } from '@/features/activity-content'
import { LoadError } from '@/components/ui/LoadError'
import { SkeletonRegion } from '@/components/ui/AsyncRegion'
import { useToast } from '@/components/ui/Toast'
import { publicErrorMessage } from '@/lib/humanErrors'
import { saveBlobDownload } from '@/lib/download'
import { downloadContestAttachment, getContestProblemAttachments } from '../../api/contestApi'
import type { Attachment } from '../../model/types'

export function ContestProblemFiles(props: { contestId: string; problemId: string; scopeKey: string }) {
  return <ProblemFiles key={`${props.contestId}:${props.problemId}:${props.scopeKey}`} {...props} />
}

function ProblemFiles({ contestId, problemId }: { contestId: string; problemId: string }) {
  const [files, setFiles] = useState<Attachment[]>()
  const [error, setError] = useState('')
  const [revision, setRevision] = useState(0)
  const toast = useToast()
  useEffect(() => {
    const controller = new AbortController()
    setFiles(undefined)
    setError('')
    void getContestProblemAttachments(contestId, problemId, controller.signal).then(items => {
      if (!controller.signal.aborted) setFiles(items)
    }).catch(reason => {
      if (!controller.signal.aborted) setError(publicErrorMessage(reason, '配套文件加载失败'))
    })
    return () => controller.abort()
  }, [contestId, problemId, revision])
  async function download(file: Attachment) {
    try {
      const result = await downloadContestAttachment(file.fileUrl)
      saveBlobDownload(result.blob, file.fileName)
    } catch (reason) {
      toast.error(publicErrorMessage(reason, '配套文件下载失败'))
    }
  }
  if (error) return <LoadError compact message={error} onRetry={() => setRevision(value => value + 1)} />
  if (!files) return <SkeletonRegion rows={2} label="配套文件正在加载" />
  return <ActivityProblemFiles files={files} onDownload={file => void download(file)} />
}
