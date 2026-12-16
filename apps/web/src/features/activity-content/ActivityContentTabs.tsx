'use client'

import { Tabs } from '@/components/ui/Tabs'
import { ACTIVITY_CONTENT_TABS, type ActivityContentTab } from './model'

export function ActivityContentTabs({
  value,
  onChange,
  rankingVisible = true,
  submissionsVisible = true,
  problemListVisible = false,
  materialsLabel = '比赛资料',
  label = '活动内容',
  extraItems = [],
}: {
  value: ActivityContentTab | string
  onChange: (value: ActivityContentTab) => void
  rankingVisible?: boolean
  submissionsVisible?: boolean
  problemListVisible?: boolean
  materialsLabel?: '比赛资料' | '训练资料' | '作业资料'
  label?: string
  extraItems?: ReadonlyArray<{ value: string; label: string }>
}) {
  const items = ACTIVITY_CONTENT_TABS.filter(item =>
    (rankingVisible || item.value !== 'ranking')
    && (submissionsVisible || item.value !== 'submissions')
    && (problemListVisible || item.value !== 'problemList'),
  )
  return <Tabs label={label} value={value} onChange={next => onChange(next as ActivityContentTab)} items={[
    ...extraItems,
    ...items.map(item => item.value === 'attachments' ? { ...item, label: materialsLabel } : item),
  ]} />
}
