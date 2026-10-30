import { ActivityMaterialContracts, type ActivityMaterial } from '@oi-manager/contracts'
import apiClient, { ApiError } from '@/lib/apiClient'

export type ActivityMaterialScope = { kind: 'contest' | 'training' | 'assignment'; id: string | number }

function materialsPath(scope: ActivityMaterialScope) {
  const resource = scope.kind === 'contest' ? 'contests' : scope.kind === 'training' ? 'training-sessions' : 'assignments'
  return `/api/${resource}/${encodeURIComponent(scope.id)}/materials`
}

export function listActivityMaterials(scope: ActivityMaterialScope, signal?: AbortSignal) {
  return apiClient.queryContract(ActivityMaterialContracts.list, materialsPath(scope), { signal })
}

export async function uploadActivityMaterial(
  scope: ActivityMaterialScope,
  file: File,
  description: string,
  requestKey: string,
  signal?: AbortSignal,
): Promise<ActivityMaterial> {
  const fields = ActivityMaterialContracts.upload.body.parse({ description: description || undefined, requestKey })
  const form = new FormData()
  form.append('file', file)
  if (fields.description) form.append('description', fields.description)
  form.append('requestKey', fields.requestKey)
  const response = await apiClient.mutate<unknown>(materialsPath(scope), 'POST', form, { signal, timeout: 60000 })
  if (!response.ok) throw response.error
  const parsed = ActivityMaterialContracts.upload.data.safeParse(response.data)
  if (!parsed.success) throw new ApiError({
    kind: 'invalid_response', status: response.status,
    userMessage: '服务返回的数据暂时无法处理，请重试。',
    requestId: response.requestId, data: parsed.error.issues, retryable: false,
  })
  return parsed.data
}

export function updateActivityMaterial(scope: ActivityMaterialScope, id: number, description: string | null, signal?: AbortSignal) {
  return apiClient.mutateContract(ActivityMaterialContracts.update, `${materialsPath(scope)}/${id}`, { description }, { signal })
}

export function withdrawActivityMaterial(scope: ActivityMaterialScope, id: number, signal?: AbortSignal) {
  return apiClient.mutateContract(ActivityMaterialContracts.withdraw, `${materialsPath(scope)}/${id}`, undefined, { signal })
}

export function downloadActivityFile(url: string, signal?: AbortSignal) {
  return apiClient.download(url, { signal, timeout: 60000 })
}
