'use client'

import dynamic from 'next/dynamic'
import { PageLoadingFrame } from '@/components/ui/PageLoadingFrame'

const JudgeMonitor = dynamic(
  () => import('@/features/submission').then(module => module.JudgeMonitor),
  { loading: () => <PageLoadingFrame title="评测机" rows={5} /> },
)

export default function PlatformAdminJudgesPage() {
  return <JudgeMonitor />
}
