import { useUrlQuery } from '@/hooks/useUrlQuery'
import type { RankingMetric } from '../api/rankingApi'

export function useRankingMetric() {
  const { searchParams, updateQuery } = useUrlQuery()
  const tab = searchParams.get('tab')
  const activeTab: RankingMetric = tab === 'solved' || tab === 'contribution' ? tab : 'rating'

  const setTab = (next: RankingMetric) => {
    if (next === activeTab) return
    updateQuery({
      tab: next === 'rating' ? null : next,
      page: null,
      ...(next !== 'rating' && { track: null }),
      ...(next === 'contribution' && { grade: null, includeGraduated: null }),
    })
  }

  return { activeTab, setTab }
}
