'use client'

import { ParticipantContestList } from '@/features/contest'

export default function PersonalContestsPage() {
  return <ParticipantContestList endpoint="/api/me/contests" basePath="/personal/contests" />
}
