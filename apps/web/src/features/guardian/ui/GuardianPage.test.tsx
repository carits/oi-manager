// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { SWRConfig } from 'swr'
import { afterEach, expect, it, vi } from 'vitest'
import { GuardianPage } from './GuardianPage'

const api = vi.hoisted(() => ({
  listGuardianLinks: vi.fn(), getGuardianOverview: vi.fn(), requestGuardianLink: vi.fn(),
  decideGuardianLink: vi.fn(), searchOrganizations: vi.fn(), child: '',
}))
vi.mock('../api/guardianApi', () => api)
vi.mock('@/features/organization-account', () => api)
vi.mock('@/features/auth', () => ({ useAuth: () => ({ sessionKey: 'guardian' }) }))
vi.mock('@/hooks/useUrlQuery', () => ({
  useUrlQuery: () => ({ searchParams: new URLSearchParams({ child: api.child }) }),
}))

Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', { value: true, configurable: true })
const host = document.createElement('div')
let root: ReturnType<typeof createRoot>
afterEach(async () => { await act(async () => root.unmount()); host.remove() })

it('只读取已确认的关系，切换后不显示其他孩子的数据', async () => {
  root = createRoot(document.body.appendChild(host))
  const items = ['pending', 'revoked', 'active', 'active'].map((status, id) => ({
    id: id + 1, status, learner: { displayName: '孩子' + id }, organizationName: '组织',
  }))
  api.listGuardianLinks.mockResolvedValue({ items })
  api.getGuardianOverview.mockResolvedValueOnce({
    assignments: [{ id: 1, title: '甲的作业' }], training: { activeSessions: 1, completedStages: 0 },
  }).mockReturnValueOnce(new Promise(() => {}))
  const config = { provider: () => new Map() }
  const select = async (id: number) => {
    api.child = String(id)
    await act(async () => root.render(<SWRConfig value={config}><GuardianPage /></SWRConfig>))
  }
  await select(1)
  await select(2)
  expect(api.getGuardianOverview).not.toHaveBeenCalled()
  expect(host.querySelector('details')?.open).toBe(false)
  await select(3)
  expect(host.textContent).toContain('甲的作业')
  await select(4)
  expect(host.textContent).not.toContain('甲的作业')
  expect(api.getGuardianOverview.mock.calls).toEqual([[3], [4]])
})

it('首次申请必须选中查找结果，修改名称时清空原选择', async () => {
  root = createRoot(document.body.appendChild(host))
  api.listGuardianLinks.mockResolvedValue({ items: [] })
  api.searchOrganizations.mockResolvedValue({ items: [{ id: 17, name: '甲校' }], total: 1 })
  api.requestGuardianLink.mockResolvedValue({ ok: true })
  await act(async () => root.render(<SWRConfig value={{ provider: () => new Map() }}><GuardianPage /></SWRConfig>))
  expect(host.querySelector('details')?.open).toBe(true)
  const input = async (field: string, value: string) => {
    const control = host.querySelector<HTMLInputElement>(field)!
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(control, value)
      control.dispatchEvent(new Event('input', { bubbles: true }))
    })
  }
  const submit = [...host.querySelectorAll('button')].find(item => item.textContent === '提交申请')!
  await input('input[type=text]', 'alice')
  const choose = async () => {
    await input('input[type=search]', '甲校')
    await act(async () => host.querySelector<HTMLButtonElement>('button[type=submit]')!.click())
    const select = host.querySelector('select')!
    await act(async () => {
      select.value = '17'
      select.dispatchEvent(new Event('change', { bubbles: true }))
    })
  }
  await choose()
  expect(submit.disabled).toBe(false)
  await input('input[type=search]', '乙校')
  expect(submit.disabled).toBe(true)
  await choose()
  await act(async () => submit.click())
  expect(api.requestGuardianLink).toHaveBeenCalledWith({
    organizationId: 17, learnerUsername: 'alice', verificationMethod: 'guardian_request',
  })
})
