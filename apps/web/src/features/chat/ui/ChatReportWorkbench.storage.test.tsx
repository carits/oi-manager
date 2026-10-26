import { Children, isValidElement, type ReactElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ChatStorageAdmin } from '@oi-manager/contracts'
import { Button } from '@/components/ui/Button'
import { ConfirmDialog } from '@/components/ui/Dialogs'
import { Input } from '@/components/ui/FormControls'
import { getPlatformChatStorage, updatePlatformChatStorage } from '../api/chatApi'
import { ChatStorageAdminSection } from './ChatReportWorkbench'

const hooks = vi.hoisted(() => ({
  active: false, cursor: 0, slots: [] as unknown[], effects: [] as Array<() => void | (() => void)>,
  success: vi.fn(), error: vi.fn(),
}))

// Node 环境仅驱动此区块的 Hook 和事件，不启动应用或访问数据库。
vi.mock('react', async importOriginal => {
  const react = await importOriginal<typeof import('react')>()
  return {
    ...react,
    useState: <T,>(initial: T | (() => T)) => {
      if (!hooks.active) return react.useState(initial)
      const index = hooks.cursor++
      if (!(index in hooks.slots)) hooks.slots[index] = typeof initial === 'function' ? (initial as () => T)() : initial
      return [hooks.slots[index], (next: T | ((value: T) => T)) => {
        hooks.slots[index] = typeof next === 'function' ? (next as (value: T) => T)(hooks.slots[index] as T) : next
      }]
    },
    useRef: <T,>(initial: T) => {
      if (!hooks.active) return react.useRef(initial)
      const index = hooks.cursor++
      if (!(index in hooks.slots)) hooks.slots[index] = { current: initial }
      return hooks.slots[index]
    },
    useCallback: <T,>(callback: T, deps: unknown[]) => hooks.active ? callback : react.useCallback(callback as () => unknown, deps),
    useEffect: (effect: () => void | (() => void), deps: unknown[]) => {
      if (!hooks.active) return react.useEffect(effect, deps)
      if (!hooks.effects.length) hooks.effects.push(effect)
    },
  }
})
vi.mock('../api/chatApi', () => ({
  getPlatformChatStorage: vi.fn(), updatePlatformChatStorage: vi.fn(),
  getPlatformChatReport: vi.fn(), listPlatformChatReports: vi.fn(), reviewPlatformChatReport: vi.fn(),
}))
vi.mock('@/components/ui/Toast', () => ({ useToast: () => ({ success: hooks.success, error: hooks.error }) }))

type Props = {
  children?: ReactNode; value?: string; disabled?: boolean; isOpen?: boolean; loading?: boolean; message?: ReactNode; error?: string
  onChange?: (event: { target: { value: string } }) => void
  onSubmit?: (event: { preventDefault: () => void }) => void
  onConfirm?: () => void; onClose?: () => void; onClick?: () => void
}
const mb = 1024 * 1024
const snapshot = (revision = 7): ChatStorageAdmin => ({
  policy: { globalLimitBytes: 100 * mb, perUserLimitBytes: 10 * mb, revision },
  usageBytes: 12 * mb, lastCleanup: null,
})
const settle = async () => { await Promise.resolve(); await Promise.resolve() }
function render() {
  hooks.cursor = 0
  hooks.active = true
  try { return ChatStorageAdminSection() } finally { hooks.active = false }
}
function elements(node: ReactNode = render()): ReactElement<Props>[] {
  const result: ReactElement<Props>[] = []
  Children.forEach(node, child => {
    if (!isValidElement<Props>(child)) return
    result.push(child, ...elements(child.props.children ?? null))
  })
  return result
}
const inputs = () => elements().filter(element => element.type === Input)
const dialog = () => elements().find(element => element.type === ConfirmDialog)!.props
const html = () => renderToStaticMarkup(render()).replace(/<!-- -->/g, '')
const edit = (global: string, perUser: string) => {
  inputs()[0].props.onChange!({ target: { value: global } })
  inputs()[1].props.onChange!({ target: { value: perUser } })
}
const submit = () => elements().find(element => element.type === 'form')!.props.onSubmit!({ preventDefault: vi.fn() })
async function mount() {
  render()
  const cleanup = hooks.effects[0]()
  await settle()
  return cleanup
}
function click(text: string) {
  elements().find(element => element.type === Button && element.props.children === text)!.props.onClick!()
}
beforeEach(() => {
  vi.clearAllMocks()
  hooks.slots = []; hooks.effects = []; hooks.active = false; hooks.cursor = 0
  vi.mocked(getPlatformChatStorage).mockResolvedValue(snapshot())
  vi.mocked(updatePlatformChatStorage).mockResolvedValue({ ok: true, status: 200, data: snapshot(8) })
})

describe('聊天容量管理区块', () => {
  it('初始保留 100/10 MB 输入，读取前禁用保存且不伪造用量', () => {
    expect(inputs().map(input => input.props.value)).toEqual(['100', '10'])
    expect(inputs().every(input => input.props.disabled)).toBe(true)
    expect(html()).toContain('正在读取聊天容量')
    expect(html()).not.toContain('当前全站使用量')
    submit()
    expect(dialog().isOpen).toBe(false)
    expect(updatePlatformChatStorage).not.toHaveBeenCalled()
  })
  it('读取失败明确报错，重试成功后只展示服务端容量和空清理记录', async () => {
    vi.mocked(getPlatformChatStorage).mockRejectedValueOnce({ status: 503, userMessage: '服务暂时不可用，请稍后重试。', message: '内部错误内容' })
    await mount()
    expect(html()).toContain('role="alert"')
    expect(html()).toContain('重试')
    expect(html()).not.toContain('内部错误内容')
    expect(html()).not.toContain('暂无清理记录')
    expect(html()).not.toContain('当前全站使用量')
    vi.mocked(getPlatformChatStorage).mockResolvedValueOnce({ ...snapshot(), policy: { globalLimitBytes: 75 * mb, perUserLimitBytes: 5 * mb, revision: 9 } })
    click('重试')
    await settle()
    expect(inputs().map(input => input.props.value)).toEqual(['75', '5'])
    expect(html()).toContain('12 MB')
    expect(html()).toContain('暂无清理记录')
    expect(html()).not.toContain('清理消息数量')
    expect(getPlatformChatStorage).toHaveBeenCalledTimes(2)
  })
  it('服务端拒绝权限时不开放输入或写操作', async () => {
    vi.mocked(getPlatformChatStorage).mockRejectedValueOnce({ status: 403, userMessage: '你没有权限完成这项操作。' })
    await mount()
    expect(html()).toContain('你没有权限完成这项操作。')
    expect(inputs().every(input => input.props.disabled)).toBe(true)
    submit()
    expect(dialog().isOpen).toBe(false)
    expect(updatePlatformChatStorage).not.toHaveBeenCalled()
  })
  it.each(['', '0', '0.5', '1025', 'NaN', 'Infinity', '1.0000000000000002'])('拒绝非法全站容量 %s', async value => {
    await mount()
    edit(value, '1')
    submit()
    expect(html()).toContain('全站容量须为 1 至 1024 MB')
    expect(dialog().isOpen).toBe(false)
    expect(updatePlatformChatStorage).not.toHaveBeenCalled()
  })
  it.each(['', '0', '1025', 'Infinity'])('拒绝非法单人容量 %s', async value => {
    await mount()
    edit('100', value)
    submit()
    expect(html()).toContain('单人容量须为 1 至 1024 MB')
    expect(dialog().isOpen).toBe(false)
  })
  it('单人不得超过全站，两端边界允许相等', async () => {
    await mount()
    edit('10', '11')
    submit()
    expect(html()).toContain('单人容量不能超过全站容量')
    expect(dialog().isOpen).toBe(false)
    for (const limit of ['1', '1024']) {
      edit(limit, limit)
      submit()
      expect(dialog().isOpen).toBe(true)
      dialog().onClose!()
    }
  })
  it('保存先确认永久删除，取消不写入且保留输入', async () => {
    await mount()
    edit('3.5', '1.25')
    submit()
    expect(dialog().isOpen).toBe(true)
    expect(dialog().message).toContain('仅在超限时清理至新限额的 90%，永久删除最旧消息且无法恢复')
    expect(dialog().message).toContain('未超限不会删除')
    expect(dialog().message).toContain('3.5 MB')
    expect(updatePlatformChatStorage).not.toHaveBeenCalled()
    dialog().onClose!()
    expect(dialog().isOpen).toBe(false)
    expect(inputs().map(input => input.props.value)).toEqual(['3.5', '1.25'])
  })
  it('确认提交字节和读取时版本，阻止重复提交，成功回显服务端清理摘要', async () => {
    await mount()
    edit('3.5', '1.25')
    submit()
    let complete!: (result: Awaited<ReturnType<typeof updatePlatformChatStorage>>) => void
    vi.mocked(updatePlatformChatStorage).mockReturnValueOnce(new Promise(resolve => { complete = resolve }))
    const confirm = dialog().onConfirm!
    confirm(); confirm()
    expect(updatePlatformChatStorage).toHaveBeenCalledExactlyOnceWith({ globalLimitBytes: 3.5 * mb, perUserLimitBytes: 1.25 * mb, revision: 7 })
    expect(dialog().loading).toBe(true)
    dialog().onClose!()
    expect(dialog().isOpen).toBe(true)
    complete({ ok: true, status: 200, data: {
      policy: { globalLimitBytes: 3.5 * mb, perUserLimitBytes: 1.25 * mb, revision: 8 },
      usageBytes: 3 * mb, lastCleanup: { createdAt: '2026-10-26T01:02:03Z', deletedMessages: 23, freedBytes: 9 * mb },
    } })
    await settle()
    expect(dialog().isOpen).toBe(false)
    expect(html()).toContain('23 条')
    expect(html()).toContain('9 MB')
    expect(html()).toContain('3 MB')
    expect(html()).toContain('2026-10-26T01:02:03Z')
    expect(html()).not.toContain('revision')
    expect(hooks.success).toHaveBeenCalledWith('聊天容量已保存')
  })
  it('409 保留输入并阻止盲目重试，显式重读后以新设置再次确认', async () => {
    await mount()
    edit('50', '5')
    submit()
    vi.mocked(updatePlatformChatStorage).mockResolvedValueOnce({ ok: false, error: { status: 409 } } as Awaited<ReturnType<typeof updatePlatformChatStorage>>)
    dialog().onConfirm!()
    await settle()
    expect(inputs().map(input => input.props.value)).toEqual(['50', '5'])
    expect(html()).toContain('已被其他管理员修改')
    expect(html()).toContain('当前输入已保留')
    submit()
    expect(dialog().isOpen).toBe(false)
    expect(updatePlatformChatStorage).toHaveBeenCalledTimes(1)
    vi.mocked(getPlatformChatStorage).mockResolvedValueOnce({ ...snapshot(12), policy: { globalLimitBytes: 80 * mb, perUserLimitBytes: 8 * mb, revision: 12 } })
    click('重新读取设置')
    await settle()
    expect(inputs().map(input => input.props.value)).toEqual(['80', '8'])
    submit()
    expect(updatePlatformChatStorage).toHaveBeenCalledTimes(1)
    dialog().onConfirm!()
    await settle()
    expect(vi.mocked(updatePlatformChatStorage).mock.calls[1][0]).toEqual({ globalLimitBytes: 80 * mb, perUserLimitBytes: 8 * mb, revision: 12 })
  })
  it('写请求异常不误报成功，保留草稿和独立错误区', async () => {
    await mount()
    edit('40', '4')
    submit()
    vi.mocked(updatePlatformChatStorage).mockRejectedValueOnce({ status: 0, userMessage: '请求超时，请重试。' })
    dialog().onConfirm!()
    await settle()
    expect(html()).toContain('请求超时，请重试。')
    expect(inputs().map(input => input.props.value)).toEqual(['40', '4'])
    expect(html()).toContain('12 MB')
    expect(hooks.success).not.toHaveBeenCalled()
    expect(dialog().isOpen).toBe(false)
  })
  it('卸载取消读取，迟到响应不更新容量或开放保存', async () => {
    let complete!: (data: ChatStorageAdmin) => void
    vi.mocked(getPlatformChatStorage).mockReturnValueOnce(new Promise(resolve => { complete = resolve }))
    const cleanup = await mount()
    const signal = vi.mocked(getPlatformChatStorage).mock.calls[0][0]!
    expect(signal.aborted).toBe(false)
    cleanup!()
    expect(signal.aborted).toBe(true)
    complete(snapshot())
    await settle()
    expect(html()).not.toContain('当前全站使用量')
    expect(inputs().every(input => input.props.disabled)).toBe(true)
  })
})
