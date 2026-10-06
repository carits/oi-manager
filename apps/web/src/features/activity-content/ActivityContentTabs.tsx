'use client'

import { Tabs } from '@/components/ui/Tabs'
import { ACTIVITY_CONTENT_TABS, type ActivityContentTab } from './model'

export function ActivityContentTabs({
  value,
  onChange,
  rankingVisible = true,
  label = '活动内容',
}: {
  value: ActivityContentTab
  onChange: (value: ActivityContentTab) => void
  rankingVisible?: boolean
  label?: string
}) {
  const items = rankingVisible
    ? ACTIVITY_CONTENT_TABS
    : ACTIVITY_CONTENT_TABS.filter(item => item.value !== 'ranking')
  return <Tabs label={label} value={value} onChange={onChange} items={[...items]} />
}
