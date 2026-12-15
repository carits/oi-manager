'use client'

import { useParams, usePathname } from 'next/navigation'
import { useAuth } from '@/features/auth'
import { Empty } from '@/components/ui/Empty'
import { PageFrame } from '@/components/ui/PageFrame'
import { PageHeader } from '@/components/ui/PageHeader'
import { SegmentedControl } from '@/components/ui/SegmentedControl'
import { MetricRankingWorkspace, useRankingMetric } from '@/features/ranking'
import { isPersonalPath } from '@/lib/workspacePath'
import styles from '@/features/ranking/RankingPage.module.css'
import { getOrganizationTerms } from '@/lib/organizationTerms'

export default function StudentRatingPage() {
  const { user } = useAuth()
  const pathname = usePathname()
  const params = useParams<{ organizationId?: string }>()
  const isPersonalMode = isPersonalPath(pathname)
  const terms = getOrganizationTerms(user?.organizationType)
  const { activeTab, setTab } = useRankingMetric()

  return (
    <PageFrame>
      <div className={styles.content}>
        <PageHeader title={isPersonalMode ? '个人排行榜' : `${terms.organization}排行榜`} description={isPersonalMode ? '仅展示个人空间的公开用户名资料。' : undefined} />
        <SegmentedControl label="排名指标" value={activeTab} onChange={setTab} items={[{ value: 'rating', label: 'Rating' }, { value: 'solved', label: '做题量' }, { value: 'contribution', label: '贡献' }]} />
        {isPersonalMode ? <MetricRankingWorkspace key={activeTab} scope="personal" metric={activeTab} /> : params.organizationId ? <MetricRankingWorkspace key={activeTab} scope="campus" metric={activeTab} /> : <Empty title={`未找到当前${terms.organization}`} description={`请从身份选择页重新进入${terms.organization}。`} />}
      </div>
    </PageFrame>
  )
}
