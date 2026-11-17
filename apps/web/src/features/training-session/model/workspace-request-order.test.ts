import { describe, expect, it } from 'vitest'
import { WorkspaceRequestOrder } from './workspace-request-order'

describe('课堂并发刷新顺序', () => {
  it('延迟返回的旧轮询不能覆盖主动刷新，也不能覆盖其错误和加载状态', async () => {
    const order = new WorkspaceRequestOrder('class:a')
    let resolveOld!: (revision: number) => void
    const oldResponse = new Promise<number>(resolve => { resolveOld = resolve })
    const old = order.begin('class:a')
    let displayed = 1
    const pending = oldResponse.then(revision => { if (old.accept(revision)) displayed = revision })
    const fresh = order.begin('class:a')
    if (fresh.accept(3)) displayed = 3
    resolveOld(2)
    await pending
    expect(displayed).toBe(3)
    expect(old.current()).toBe(false)
  })

  it('即使请求更新，也不能让服务端版本倒退；同版本刷新允许更新提交进度', () => {
    const order = new WorkspaceRequestOrder('class:a')
    expect(order.begin('class:a').accept(5)).toBe(true)
    expect(order.begin('class:a').accept(4)).toBe(false)
    expect(order.begin('class:a').accept(5)).toBe(true)
  })

  it('切换课堂、账号和卸载均使在途响应失效', () => {
    const order = new WorkspaceRequestOrder('class:a:user:1')
    const old = order.begin('class:a:user:1')
    order.changeScope('class:a:user:2')
    expect(old.accept(100)).toBe(false)
    const next = order.begin('class:a:user:2')
    expect(next.accept(1)).toBe(true)
    order.invalidate()
    expect(next.current()).toBe(false)
  })
})
