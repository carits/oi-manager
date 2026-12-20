'use client'

import { ContextualRecovery } from '@/components/navigation/ContextualRecovery'

export default function NotFound() {
  return <ContextualRecovery status="404" title="这里没有这个页面" description="链接可能已失效，请返回上一页或首页。" />
}
