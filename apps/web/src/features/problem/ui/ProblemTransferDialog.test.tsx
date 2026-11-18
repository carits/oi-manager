// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '@/lib/apiClient'
import { ProblemTransferDialog } from './ProblemTransferDialog'

const api = vi.hoisted(() => ({ previewTransfer: vi.fn(), createTransfer: vi.fn(), recoverTransfer: vi.fn() }))
vi.mock('../api/problemTransferApi', () => api)
vi.mock('@/features/auth', () => ({ useAuth: () => ({ sessionKey: 'test-user' }) }))
vi.mock('@/features/organization-account', () => ({ getMyOrganizations: vi.fn() }))

const manifestHash = 'a'.repeat(64)
const created = vi.fn()
let host: HTMLDivElement
let root: Root
async function render() {
  await act(async () =>
    root.render(
      <ProblemTransferDialog
        sourceId={23}
        sourceScope="organization"
        number="P1001"
        title="加法"
        onClose={() => {}}
        onCreated={created}
      />,
    ),
  )
}
function button(label: string) {
  const found = Array.from(host.querySelectorAll('button')).find((el) => el.textContent === label)
  if (!found) throw new Error('未找到按钮 ' + label)
  return found
}
async function click(label: string) {
  await act(async () => button(label).click())
}

beforeEach(() => {
  Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', { value: true, configurable: true })
  vi.resetAllMocks()
  sessionStorage.clear()
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
  api.previewTransfer.mockResolvedValue({
    ok: true,
    data: {
      allowed: true,
      blockers: [],
      sourceTitle: '加法',
      space: { targetBytes: 2048, stagingBytes: 1024 },
      manifestHash,
    },
  })
})
afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
})

describe('单题转移', () => {
  it('预检阻断时保留说明且不能提交', async () => {
    api.previewTransfer.mockResolvedValue({
      ok: true,
      data: { allowed: false, blockers: ['资产未获授权'], space: null, manifestHash },
    })
    await render()
    await click('检查转移条件')
    expect(host.textContent).toContain('资产未获授权')
    expect(button('提交申请').disabled).toBe(true)
    expect(api.createTransfer).not.toHaveBeenCalled()
  })

  it('未知写入结果可重新打开并认领之前的回执', async () => {
    api.createTransfer.mockResolvedValue({
      ok: false,
      error: { kind: 'network', status: 0, userMessage: '连接中断' },
    })
    api.recoverTransfer.mockResolvedValue({ id: 'original-task' })
    await render()
    await click('检查转移条件')
    expect(host.textContent).toContain('预计目标占用 2 KiB，临时空间 1 KiB')
    await click('提交申请')
    const original = api.createTransfer.mock.calls[0][0]
    expect(original).toMatchObject({ sourceProblemId: 23, targetScope: 'personal', manifestHash, mode: 'COPY' })
    await act(async () => root.render(null))
    await render()
    await click('核对原操作')
    expect(api.recoverTransfer).toHaveBeenCalledWith(original.clientRequestId)
    expect(api.createTransfer).toHaveBeenCalledTimes(1)
    expect(created).toHaveBeenCalledOnce()
    expect(sessionStorage.length).toBe(0)
  })

  it('原写入未到达时只用原请求 ID 和原清单重试', async () => {
    api.createTransfer
      .mockResolvedValueOnce({ ok: false, error: { kind: 'network', status: 0, userMessage: '连接中断' } })
      .mockResolvedValueOnce({ ok: true, data: {} })
    api.recoverTransfer.mockRejectedValue(new ApiError({ kind: 'http', status: 404 }))
    await render()
    await click('检查转移条件')
    await click('提交申请')
    await click('核对原操作')
    expect(api.createTransfer.mock.calls[1][0]).toEqual(api.createTransfer.mock.calls[0][0])
    expect(created).toHaveBeenCalledOnce()
  })

  it('MOVE 只允许完整资产并要求输入题号', async () => {
    await render()
    const select = host.querySelector('select')!
    await act(async () => {
      select.value = 'MOVE'
      select.dispatchEvent(new Event('change', { bubbles: true }))
    })
    await click('检查转移条件')
    expect(api.previewTransfer).toHaveBeenCalledWith(
      expect.objectContaining({ mode: 'MOVE', profile: 'AUTHORING_FULL' }),
    )
    expect(button('提交申请').disabled).toBe(true)
    expect(host.textContent).toContain('输入题号 P1001')
  })
})
