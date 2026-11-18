// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import { ProblemTransferGrants } from './ProblemTransferGrants'

vi.mock('@/features/auth', () => ({ useAuth: () => ({ sessionKey: 'owner', user: { userId: 42 } }) }))
vi.mock('@/hooks/useResource', () => ({
  useResource: () => ({
    data: { items: [], canRequest: true, canReview: false, canGrantOnward: false, assetRevision: 3 },
    retry: vi.fn(), isLoading: false,
  }),
}))

it('迁移许可在申请界面明确归档来源题，并锁定完整资产', async () => {
  Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', { value: true, configurable: true })
  const host = document.body.appendChild(document.createElement('div'))
  const root = createRoot(host)
  try {
    await act(async () => root.render(<ProblemTransferGrants problemId={7} onClose={() => {}} />))
    const request = [...document.querySelectorAll('button')].find(b => b.textContent === '申请导出授权')!
    await act(async () => request.click())
    function byLabel(text: string) {
      return [...document.querySelectorAll('label')].find(l => l.firstChild?.textContent === text)?.querySelector('select')!
    }
    const mode = byLabel('授权用途'), profile = byLabel('资产范围')
    expect(mode.value).toBe('COPY')
    expect(mode.textContent).toContain('迁移，归档来源题')
    await act(async () => {
      mode.value = 'MOVE'
      mode.dispatchEvent(new Event('change', { bubbles: true }))
    })
    expect(profile.value).toBe('AUTHORING_FULL')
    expect(profile.disabled).toBe(true)
  } finally {
    await act(async () => root.unmount())
    host.remove()
  }
})
