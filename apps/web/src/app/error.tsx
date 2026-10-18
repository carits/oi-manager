'use client'

import { useEffect } from 'react'
import { ContextualRecovery } from '@/components/navigation/ContextualRecovery'
import { reportClientError } from '@/features/telemetry'

export default function RouteError({
  error,
}: {
  error: Error & { digest?: string }
}) {
  useEffect(() => {
    console.error('Route render failed', error)
    void reportClientError({
      type: 'error',
      message: 'Route render failed',
      stack: error.stack?.slice(0, 8000),
      route: window.location.pathname.slice(0, 500),
      source: 'react_route_boundary',
    }).catch(() => {
      // 上报失败不能阻止故障页面提供恢复操作。
    })
  }, [error])

  return <ContextualRecovery status="error" title="页面暂时无法显示" description="你可以重新加载当前页面，或返回当前工作区继续操作。" requestId={error.digest} onRetry={() => window.location.reload()} />
}
