import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ChatContracts } from '@oi-manager/contracts'
import { platformClient } from '@/lib/apiClient'
import { getPlatformChatStorage, updatePlatformChatStorage } from './chatApi'

vi.mock('@/lib/apiClient', () => ({
  accountClient: { queryContract: vi.fn(), mutateContract: vi.fn() },
  platformClient: { queryContract: vi.fn(), mutateContract: vi.fn() },
}))
beforeEach(() => vi.clearAllMocks())
describe('平台聊天容量 API', () => {
  it('读取使用平台 Contract 和可取消请求，不继承组织上下文', async () => {
    const signal = new AbortController().signal
    await getPlatformChatStorage(signal)
    expect(platformClient.queryContract).toHaveBeenCalledExactlyOnceWith(ChatContracts.getStorageAdmin, '/api/platform/chat-storage', { signal })
  })
  it('更新完整传递字节限制和版本，由共享 Contract 决定 PATCH', async () => {
    const body = { globalLimitBytes: 100 * 1024 * 1024, perUserLimitBytes: 10 * 1024 * 1024, revision: 7 }
    await updatePlatformChatStorage(body)
    expect(ChatContracts.updateStorageAdmin.method).toBe('PATCH')
    expect(platformClient.mutateContract).toHaveBeenCalledExactlyOnceWith(ChatContracts.updateStorageAdmin, '/api/platform/chat-storage', body)
  })
})
