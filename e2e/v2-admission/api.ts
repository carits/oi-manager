// 仅替换传输适配器；页面、表格、弹窗、错误映射和未保存保护使用真实组件。
async function request(path: string, body?: unknown) {
  const result = await fetch(`/api/admissions${path}`, body === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
  if (!result.ok) throw { status: result.status, message: '数据库内部错误不应显示' }
  return result.json()
}
export const listPlatformAdmissions = (query: unknown) => request(`?q=${encodeURIComponent(JSON.stringify(query))}`)
export const reviewPlatformAdmission = (id: string, body: unknown) => request(`/${id}/review`, body)
export const qualifyPlatformAdmission = (id: string, expectedRevision: number) => request(`/${id}/qualify`, { expectedRevision })
export const approvePlatformAdmission = (id: string, expectedRevision: number) => request(`/${id}/approve`, { expectedRevision })
export const submitPlatformAdmission = (id: string, expectedRevision: number, requestReason: string) => request(`/${id}/submit`, { expectedRevision, requestReason })
export const withdrawPlatformAdmission = (id: string, expectedRevision: number) => request(`/${id}/withdraw`, { expectedRevision })
