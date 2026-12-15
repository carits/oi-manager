// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import { WalletPage } from './WalletPage'

const api = vi.hoisted(() => ({
  user: { userId: 1, organizationType: 'school' },
  getOrganizationCaritsTransactions: vi.fn(), getPersonalCaritsTransactions: vi.fn(), getEvaluationCreditOverview: vi.fn(),
}))
vi.mock('@/features/auth', () => ({ useAuth: () => api }))
vi.mock('@/features/carits', () => api)
vi.mock('@/features/evaluation-credits', () => api)
vi.mock('@/components/ui/Toast', () => ({ useToast: () => ({}) }))

it('按照组织类型显示资产与贡献说明，切换后不沿用个人余额', async () => {
  Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', { value: true, configurable: true })
  const host = document.createElement('div')
  const root = createRoot(host)
  api.getPersonalCaritsTransactions.mockResolvedValue({ balance: '200' })
  api.getEvaluationCreditOverview.mockResolvedValue(null)
  api.getOrganizationCaritsTransactions.mockReturnValue(new Promise(() => {}))
  try {
    await act(async () => root.render(<WalletPage scope="personal" />))
    expect(host.textContent).toContain('200 C')
    for (const [id, type, label] of [['1', 'school', '学校'], ['2', 'training_institution', '培训机构'], ['3', 'coach_studio', '教练工作室']]) {
      api.user.organizationType = type
      await act(async () => root.render(<WalletPage scope="organization" organizationId={id} />))
      expect(host.textContent).toContain(label + '资产')
      expect(host.textContent).toContain(label + '贡献归属已记录')
      expect(host.textContent).not.toContain('200 C')
      expect(api.getOrganizationCaritsTransactions).toHaveBeenLastCalledWith(id)
    }
    expect(api.getEvaluationCreditOverview).toHaveBeenCalledTimes(1)
  } finally {
    await act(async () => root.unmount())
  }
})
