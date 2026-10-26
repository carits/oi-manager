// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ActivityMaterial, ActivityMaterialList } from '@oi-manager/contracts'
import { ActivityMaterialsPanel } from './ActivityMaterialsPanel'
import * as api from './api/activityMaterialsApi'

const dirty = vi.hoisted(() => vi.fn())
vi.mock('./api/activityMaterialsApi', () => ({
  listActivityMaterials: vi.fn(), uploadActivityMaterial: vi.fn(), updateActivityMaterial: vi.fn(),
  withdrawActivityMaterial: vi.fn(), downloadActivityFile: vi.fn(),
}))
vi.mock('@/components/navigation/UnsavedChangesProvider', () => ({ useUnsavedChanges: () => ({ setDirty: dirty }) }))
vi.mock('@/lib/download', () => ({ saveBlobDownload: vi.fn() }))

const item: ActivityMaterial = {
  id: 7, fileName: '整场说明.pdf', fileSize: 2048, mimeType: 'application/pdf', description: '赛前阅读',
  uploadedAt: '2026-10-27T01:00:00.000Z', downloadUrl: '/api/contests/12/materials/7/download',
}
const list = (items: ActivityMaterial[] = [], canManage = true): ActivityMaterialList => ({ items, canManage, available: true })
let root: Root
let host: HTMLDivElement
const flush = async () => { await Promise.resolve(); await Promise.resolve() }
async function render(scopeKey = 'account:org', kind: 'contest' | 'training' = 'contest') {
  await act(async () => { root.render(<ActivityMaterialsPanel kind={kind} id={12} scopeKey={scopeKey} />); await flush() })
}
function button(name: string) {
  const found = [...host.querySelectorAll('button')].find(node => (node.getAttribute('aria-label') || node.textContent)?.trim() === name)
  if (!found) throw new Error(`未找到按钮：${name}`)
  return found
}
async function click(name: string) { await act(async () => { button(name).click(); await flush() }) }
async function describeFile(value: string) {
  const input = host.querySelector('textarea')!
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}
async function selectFile() {
  const input = host.querySelector('input[type=file]')!
  await act(async () => {
    Object.defineProperty(input, 'files', { configurable: true, value: [new File(['sample'], '新资料.pdf', { type: 'application/pdf' })] })
    input.dispatchEvent(new Event('change', { bubbles: true }))
  })
}
beforeEach(() => {
  vi.clearAllMocks()
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => setTimeout(callback, 0))
  vi.stubGlobal('cancelAnimationFrame', clearTimeout)
  host = document.createElement('div'); document.body.append(host); root = createRoot(host)
  vi.mocked(api.listActivityMaterials).mockResolvedValue(list())
})
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals() })

describe('整场资料交互', () => {
  it.each(['contest', 'training'] as const)('%s 区分不可用、空资料和下载权限', async kind => {
    vi.mocked(api.listActivityMaterials).mockResolvedValueOnce({ items: [], canManage: false, available: false })
    await render('before', kind)
    expect(host.textContent).toContain(kind === 'contest' ? '比赛开始后可查看资料' : '训练开始后可查看资料')
    expect(host.querySelector('button')).toBeNull()
    vi.mocked(api.listActivityMaterials).mockResolvedValueOnce(list([], false))
    await render('empty', kind)
    expect(host.textContent).toContain(kind === 'contest' ? '暂无比赛资料' : '暂无训练资料')
    vi.mocked(api.listActivityMaterials).mockResolvedValueOnce(list([item], false))
    await render('reader', kind)
    expect(host.textContent).toContain('整场说明.pdf')
    expect(host.querySelectorAll('button')).toHaveLength(1)
    expect(host.textContent).not.toContain('上传资料')
    vi.mocked(api.downloadActivityFile).mockResolvedValueOnce({ blob: new Blob(['file']) })
    await click('下载 整场说明.pdf')
    expect(api.downloadActivityFile).toHaveBeenCalledWith(item.downloadUrl, expect.any(AbortSignal))
  })
  it('按上传时间倒序显示、保留真实大小说明和时间，不显示内部标识', async () => {
    vi.mocked(api.listActivityMaterials).mockResolvedValueOnce(list([item, { ...item, id: 9, fileName: '最新资料.zip', uploadedAt: '2026-10-27T02:00:00.000Z' }]))
    await render()
    expect(host.textContent!.indexOf('最新资料.zip')).toBeLessThan(host.textContent!.indexOf(item.fileName))
    expect(host.textContent).toContain('2.0 KB')
    expect(host.textContent).toContain('赛前阅读')
    expect(host.querySelectorAll('time')).toHaveLength(2)
    expect(host.textContent).not.toContain(item.downloadUrl)
  })
  it('失败保留文件和说明，同内容重试复用 UUID；取消后不残留可见资料', async () => {
    await render()
    await click('上传资料'); await selectFile(); await describeFile('保留这段说明')
    vi.mocked(api.uploadActivityMaterial).mockRejectedValueOnce(new Error('INTERNAL_ERROR'))
    await click('上传')
    expect(host.querySelector('textarea')!.value).toBe('保留这段说明')
    expect(host.textContent).toContain('资料保存失败')
    expect(host.textContent).not.toContain('INTERNAL_ERROR')
    expect(api.uploadActivityMaterial).toHaveBeenCalledTimes(1)
    const requestKey = vi.mocked(api.uploadActivityMaterial).mock.calls[0][3]
    expect(requestKey).toMatch(/^[0-9a-f-]{36}$/i)
    vi.mocked(api.uploadActivityMaterial).mockRejectedValueOnce(new Error('INTERNAL_ERROR'))
    await click('上传')
    expect(vi.mocked(api.uploadActivityMaterial).mock.calls[1][3]).toBe(requestKey)
    await click('取消'); await click('放弃修改')
    expect(host.querySelector('[role=dialog]')).toBeNull()
    expect(host.textContent).toContain('暂无比赛资料')
    await click('上传资料')
    expect(host.querySelector('textarea')!.value).toBe('')
    expect(host.querySelector<HTMLInputElement>('input[type=file]')!.value).toBe('')
  })
  it('上传成功才显示资料，编辑失败保留输入，确认后才撤下', async () => {
    await render(); await click('上传资料'); await selectFile(); await describeFile('上传说明')
    vi.mocked(api.uploadActivityMaterial).mockResolvedValueOnce(item)
    await click('上传')
    expect(host.querySelector('[role=dialog]')).toBeNull()
    expect(host.textContent).toContain(item.fileName)
    await click('编辑说明 整场说明.pdf'); await describeFile('新说明')
    vi.mocked(api.updateActivityMaterial).mockResolvedValueOnce({ ok: false, error: new Error('INTERNAL_ERROR') } as never)
    await click('保存')
    expect(host.querySelector('textarea')!.value).toBe('新说明')
    vi.mocked(api.updateActivityMaterial).mockResolvedValueOnce({ ok: true, status: 200, data: { ...item, description: '新说明' } })
    await click('保存')
    expect(host.textContent).toContain('新说明')
    await click('撤下 整场说明.pdf')
    expect(api.withdrawActivityMaterial).not.toHaveBeenCalled()
    await click('取消')
    expect(host.textContent).toContain(item.fileName)
    await click('撤下 整场说明.pdf')
    vi.mocked(api.withdrawActivityMaterial).mockResolvedValueOnce({ ok: true, status: 200, data: { id: 7 } })
    await click('撤下')
    expect(host.textContent).toContain('暂无比赛资料')
  })
  it('加载错误独立重试，不显示为空；切换作用域取消旧请求并拒绝迟到响应', async () => {
    vi.mocked(api.listActivityMaterials).mockRejectedValueOnce(new Error('INTERNAL_ERROR'))
    await render()
    expect(host.textContent).toContain('比赛资料加载失败')
    expect(host.textContent).not.toContain('暂无比赛资料')
    await click('重试')
    expect(host.textContent).toContain('暂无比赛资料')
    let resolveOld!: (value: ActivityMaterialList) => void
    vi.mocked(api.listActivityMaterials).mockImplementationOnce(() => new Promise(resolve => { resolveOld = resolve }))
    await render('old')
    const signal = vi.mocked(api.listActivityMaterials).mock.calls.at(-1)![1]!
    vi.mocked(api.listActivityMaterials).mockResolvedValueOnce(list([], false))
    await render('new')
    expect(signal.aborted).toBe(true)
    await act(async () => { resolveOld(list([item])); await flush() })
    expect(host.textContent).not.toContain(item.fileName)
    expect(host.textContent).not.toContain('上传资料')
  })
  it('切换作用域时取消在途上传，旧写回不污染新范围', async () => {
    await render(); await click('上传资料'); await selectFile()
    let resolveUpload!: (value: ActivityMaterial) => void
    vi.mocked(api.uploadActivityMaterial).mockImplementationOnce(() => new Promise(resolve => { resolveUpload = resolve }))
    await click('上传')
    const signal = vi.mocked(api.uploadActivityMaterial).mock.calls[0][4]!
    await render('new-org')
    expect(signal.aborted).toBe(true)
    await act(async () => { resolveUpload(item); await flush() })
    expect(host.textContent).not.toContain(item.fileName)
    expect(host.querySelector('[role=dialog]')).toBeNull()
  })
})
