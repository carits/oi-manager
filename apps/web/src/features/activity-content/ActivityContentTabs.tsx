'use client'

import { Tabs } from '@/components/ui/Tabs'
import { ACTIVITY_CONTENT_TABS, type ActivityContentTab } from './model'

export function ActivityContentTabs({
  value,
  onChange,
  rankingVisible = true,
  problemListVisible = false,
  label = '活动内容',
}: {
  value: ActivityContentTab
  onChange: (value: ActivityContentTab) => void
  rankingVisible?: boolean
  problemListVisible?: boolean
  label?: string
}) {
  const items = ACTIVITY_CONTENT_TABS.filter(item =>
    (rankingVisible || item.value !== 'ranking') && (problemListVisible || item.value !== 'problemList'),
  )
  return <Tabs label={label} value={value} onChange={onChange} items={[...items]} />
}
