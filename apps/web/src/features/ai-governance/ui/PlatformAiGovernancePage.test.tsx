// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import { PlatformAiGovernancePage } from './PlatformAiGovernancePage'

const api = vi.hoisted(() => ({
  getAiTokenUsage: vi.fn(), getEvaluationBudget: vi.fn(), adjustAiTokenPool: vi.fn(),
}))
vi.mock('../api/aiGovernanceApi', () => api)
vi.mock('@/components/ui/Toast', () => ({ useToast: () => ({ error: vi.fn(), success: vi.fn() }) }))

it('核对扣减和余额，禁止超额，重试沿用相同的调整请求', async () => {
  Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', { value: true, configurable: true })
  const host = document.createElement('div')
  const root = createRoot(host)
  api.getAiTokenUsage.mockResolvedValue({ pool: { availableTokens: '100' }, entries: [] })
  api.getEvaluationBudget.mockResolvedValue(null)
  api.adjustAiTokenPool.mockResolvedValueOnce({ ok: false, error: {} }).mockResolvedValueOnce({ ok: true })
  try {
    await act(async () => root.render(<PlatformAiGovernancePage />))
    const input = async (type: string, value: string) => {
      const field = host.querySelector<HTMLInputElement>(`input[type=${type}]`)!
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, value)
        field.dispatchEvent(new Event('input', { bubbles: true }))
      })
    }
    const submit = host.querySelector('button')!
    await input('text', '账务核对')
    await input('number', '105')
    expect(host.textContent).toContain('100 变为 205')
    const direction = host.querySelector('select')!
    await act(async () => {
      direction.value = 'decrease'
      direction.dispatchEvent(new Event('change', { bubbles: true }))
    })
    expect(submit.disabled).toBe(true)
    await input('number', '-5')
    expect(submit.disabled).toBe(true)
    await input('number', '25')
    expect(submit.textContent).toBe('确认扣减')
    expect(host.textContent).toContain('100 变为 75 Token')
    expect(host.textContent).toContain('账务核对')
    await act(async () => submit.click())
    await act(async () => submit.click())
    expect(api.adjustAiTokenPool.mock.calls[0][0]).toMatchObject({ amount: -25, reason: '账务核对' })
    expect(api.adjustAiTokenPool.mock.calls[1]).toEqual(api.adjustAiTokenPool.mock.calls[0])
    expect(submit.disabled).toBe(true)
  } finally {
    await act(async () => root.unmount())
  }
})
