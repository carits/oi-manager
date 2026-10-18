'use client'
import { useEffect } from 'react'
import { Button } from '@/components/ui/Button'
import { reportClientError } from '@/features/telemetry'
import unifiedStyles from './global-error.unified.module.css'

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string }
  reset: () => void
}) {
  useEffect(() => {
    console.error('Application shell failed', error)
    void reportClientError({
      type: 'error',
      message: 'Application shell failed',
      stack: error.stack?.slice(0, 8000),
      route: window.location.pathname.slice(0, 500),
      source: 'react_global_boundary',
    }).catch(() => {
      // 应用外壳异常时，上报失败也不能再次触发错误边界。
    })
  }, [error])

  return (
    <html lang="zh-CN">
      <body>
        <main className={unifiedStyles.u1}>
          <h1 className={unifiedStyles.u2}>服务暂时不可用</h1>
          <p className={unifiedStyles.u3}>应用外壳遇到了异常，请重试。你的登录状态不会因此被清除。</p>
          {error.digest && <details className={unifiedStyles.u4}><summary>诊断信息</summary><code>请求编号：{error.digest}</code></details>}
          <Button variant="ghost"
            type="button"
            onClick={reset}
            className={unifiedStyles.u5}
          >
            重试
          </Button>
        </main>
      </body>
    </html>
  )
}
