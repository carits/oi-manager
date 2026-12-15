'use client'

import PersonalRankingsTab from '@/components/organization-pages/student/rating/PersonalRankingsTab'
import { PersonalRatingDashboard, useRankingMetric } from '@/features/ranking'
import { PageFrame } from '@/components/ui/PageFrame'
import { PageHeader } from '@/components/ui/PageHeader'
import { SegmentedControl } from '@/components/ui/SegmentedControl'
import styles from '@/features/ranking/RankingPage.module.css'

export default function PersonalRankingsPage() {
  const { activeTab, setTab } = useRankingMetric()

  return (
    <PageFrame>
      <div className={styles.content}>
        <PageHeader title="个人排行榜" />
        <SegmentedControl label="排名指标" value={activeTab} onChange={setTab} items={[{ value: 'rating', label: 'Rating' }, { value: 'solved', label: '做题量' }, { value: 'contribution', label: '贡献' }]} />
        {activeTab === 'rating' && <PersonalRatingDashboard />}
        <PersonalRankingsTab key={activeTab} type={activeTab} />
      </div>
    </PageFrame>
  )
}
