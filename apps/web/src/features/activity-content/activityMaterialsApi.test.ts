import { afterEach, describe, expect, it, vi } from 'vitest'
import { ActivityMaterialContracts } from '@oi-manager/contracts'
import {
  listActivityMaterials, uploadActivityMaterial, updateActivityMaterial,
  withdrawActivityMaterial, downloadActivityFile,
} from './api/activityMaterialsApi'

const item = {
  id: 7, fileName: '比赛说明.pdf', fileSize: 2048, mimeType: 'application/pdf',
  description: '赛前阅读', uploadedAt: '2026-10-27T01:00:00.000Z', downloadUrl: '/api/contests/12/materials/7/download',
}
const key = '5b14edac-a15b-484d-9c42-8dbcbadba735'
function response(data: unknown) {
  return new Response(JSON.stringify({ success: true, data }), { status: 200, headers: { 'Content-Type': 'application/json' } })
}
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals() })

describe('整场资料契约客户端', () => {
  it.each(['contest', 'training'] as const)('%s 列表运行共享 schema，非法成功响应不冒充空列表', async kind => {
    const resource = kind === 'contest' ? 'contests' : 'training-sessions'
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(response({ items: [item], canManage: true, available: true }))
    const schema = vi.spyOn(ActivityMaterialContracts.list.data, 'safeParse')
    expect(await listActivityMaterials({ kind, id: 12 })).toMatchObject({ items: [item] })
    expect(fetchMock.mock.calls[0][0]).toBe(`/api/${resource}/12/materials`)
    expect(schema).toHaveBeenCalled()
    fetchMock.mockResolvedValueOnce(response({ items: [{ ...item, id: 'internal-id' }], canManage: true, available: true }))
    await expect(listActivityMaterials({ kind, id: 12 })).rejects.toMatchObject({ kind: 'invalid_response' })
  })
  it('上传使用 multipart、UUID 和共享请求及响应 schema', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(response(item))
    const file = new File(['test'], '比赛说明.pdf', { type: 'application/pdf' })
    expect(await uploadActivityMaterial({ kind: 'contest', id: 12 }, file, '  说明  ', key)).toEqual(item)
    const options = fetchMock.mock.calls[0][1]!
    const form = options.body as FormData
    expect(options.method).toBe('POST')
    expect(options.headers).not.toHaveProperty('Content-Type')
    expect(form.get('requestKey')).toBe(key)
    expect(form.get('description')).toBe('说明')
    expect((form.get('file') as File).name).toBe(file.name)
    fetchMock.mockResolvedValueOnce(response({ ...item, fileSize: '2048' }))
    await expect(uploadActivityMaterial({ kind: 'contest', id: 12 }, file, '', key)).rejects.toMatchObject({ kind: 'invalid_response' })
    fetchMock.mockClear()
    await expect(uploadActivityMaterial({ kind: 'contest', id: 12 }, file, '', 'not-uuid')).rejects.toThrow()
    expect(fetchMock).not.toHaveBeenCalled()
  })
  it('编辑与撤下校验共享契约，撤下没有请求体', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(response({ ...item, description: null }))
    expect(await updateActivityMaterial({ kind: 'training', id: 12 }, 7, null)).toMatchObject({ ok: true, data: { description: null } })
    expect(fetchMock.mock.calls[0][1]).toMatchObject({ method: 'PATCH', body: JSON.stringify({ description: null }) })
    fetchMock.mockResolvedValueOnce(response({ id: 7 }))
    expect(await withdrawActivityMaterial({ kind: 'training', id: 12 }, 7)).toMatchObject({ ok: true, data: { id: 7 } })
    expect(fetchMock.mock.calls[1][1]).toMatchObject({ method: 'DELETE', body: undefined })
    fetchMock.mockResolvedValueOnce(response({ id: '7' }))
    expect(await withdrawActivityMaterial({ kind: 'training', id: 12 }, 7)).toMatchObject({ ok: false, error: { kind: 'invalid_response' } })
  })
  it('下载走带 Cookie 与组织作用域的客户端，不暴露原始错误', async () => {
    vi.stubGlobal('window', { location: { pathname: '/org/25/contests/12' }, dispatchEvent: vi.fn() })
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response('file'))
    expect((await downloadActivityFile(item.downloadUrl)).blob.size).toBe(4)
    expect(fetchMock.mock.calls[0][1]).toMatchObject({ credentials: 'include', headers: { 'X-OI-Organization-ID': '25' } })
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ success: false, message: 'SQL INTERNAL_ERROR' }), { status: 403 }))
    await expect(downloadActivityFile(item.downloadUrl)).rejects.toMatchObject({ status: 403 })
  })
})
