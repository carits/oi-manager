// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { MemberTransferPermissionsDialog } from './MemberTransferPermissionsDialog'

const api = vi.hoisted(() => ({
  getMemberTransferPermissions: vi.fn(),
  setMemberTransferPermission: vi.fn(),
}))
vi.mock('../api/organizationAccountApi', () => api)

let host: HTMLDivElement
let root: Root
const individual = { receive: false, moveOut: false, inherited: false }
const readBoxes = () => [...document.querySelectorAll<HTMLInputElement>('input[type=checkbox]')]

beforeEach(() => {
  Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', { value: true, configurable: true })
  vi.resetAllMocks()
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
})
afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
})
async function render() {
  await act(async () => root.render(
    <MemberTransferPermissionsDialog organizationId="12" membershipId="34" name="李老师" onClose={() => {}} />,
  ))
}

it('单项授权只写选中项并以服务端结果更新', async () => {
  api.getMemberTransferPermissions.mockResolvedValue(individual)
  api.setMemberTransferPermission.mockResolvedValue({ ok: true, data: { ...individual, receive: true } })
  await render()
  expect(api.getMemberTransferPermissions).toHaveBeenCalledWith('12', '34')
  expect(readBoxes().map(box => box.checked)).toEqual([false, false])
  await act(async () => readBoxes()[0].click())
  expect(api.setMemberTransferPermission).toHaveBeenCalledWith('12', '34', { capability: 'receive', enabled: true })
  expect(readBoxes().map(box => box.checked)).toEqual([true, false])
  expect(document.body.textContent).toContain('已保存')
})

it('负责人继承两项权限，复选框只读', async () => {
  api.getMemberTransferPermissions.mockResolvedValue({ receive: true, moveOut: true, inherited: true })
  await render()
  expect(readBoxes().map(box => [box.checked, box.disabled])).toEqual([[true, true], [true, true]])
})

it('读取失败后重试并重新载入真实权限', async () => {
  api.getMemberTransferPermissions.mockRejectedValueOnce(new Error()).mockResolvedValueOnce(individual)
  await render()
  expect(readBoxes()).toHaveLength(0)
  expect(document.body.textContent).toContain('权限暂时无法读取')
  const retry = [...document.querySelectorAll('button')].find(button => button.textContent === '重试')
  expect(retry).toBeDefined()
  await act(async () => retry!.click())
  expect(readBoxes()).toHaveLength(2)
  expect(api.setMemberTransferPermission).not.toHaveBeenCalled()
})
