'use client'

import { PageFrame } from './PageFrame'
import { SkeletonRegion } from './AsyncRegion'

export function RouteLoadingFallback() {
  return (
    <PageFrame>
      <SkeletonRegion rows={6} label="页面内容正在加载" />
    </PageFrame>
  )
}
