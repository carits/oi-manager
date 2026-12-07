import { OjFetcherContracts, ProblemContracts, type EndpointBody } from '@oi-manager/contracts'
import apiClient from '@/lib/apiClient'
import { createClientUUID } from '@/lib/uuid'

const encoded = (value: string) => encodeURIComponent(value)
const problemPath = (problemId: string) => `/api/problems/${encoded(problemId)}`

export const listProblemAttachments = (problemId: string) =>
  apiClient.queryContract(ProblemContracts.listAttachments, `${problemPath(problemId)}/attachments`)

export const downloadProblemAttachment = (fileUrl: string) =>
  apiClient.download(fileUrl)

export const deleteProblemAttachment = (problemId: string, attachmentId: string) =>
  apiClient.mutateContract(ProblemContracts.deleteAttachment, `${problemPath(problemId)}/attachments/${encoded(attachmentId)}`, {})

export const deleteProblemStatement = (problemId: string, statementId: string) =>
  apiClient.mutateContract(ProblemContracts.deleteStatement, `${problemPath(problemId)}/statements/${encoded(statementId)}`, {})

export const fetchOjProblem = (platform: string, problemId: string) =>
  apiClient.queryContract(OjFetcherContracts.fetchProblem, `/api/oj-fetcher/${encoded(platform)}/${encoded(problemId)}`)

export const downloadOjProblemAttachment = (body: EndpointBody<typeof OjFetcherContracts.downloadAttachment>) =>
  apiClient.mutateContract(OjFetcherContracts.downloadAttachment, '/api/oj-fetcher/download-attachment', body)

// Registered raw transports: multipart bodies are validated by the server's upload boundary.
export const uploadProblemStatementPdf = (problemId: string, type: 'statement' | 'solution', file: File) => {
  const form = new FormData(); form.append('file', file); form.append('type', type)
  return apiClient.postFile<{ id: string; fileUrl: string }>(`${problemPath(problemId)}/statements/pdf`, form)
}

export const uploadProblemAttachment = (problemId: string, file: File) => {
  const form = new FormData(); form.append('file', file); form.append('description', '')
  return apiClient.postFile(`${problemPath(problemId)}/attachments`, form)
}

export type ProblemTestdataUploadFile = { filename?: string; status?: string }

export const uploadProblemTestdata = (problemId: string, files: File[], _replace = false, kind: 'official' | 'sample' = 'official') => {
  const form = new FormData(); for (const file of files) form.append('files', file)
  if (kind === 'sample') form.append('kind', 'sample')
  return apiClient.postFile<{ files?: ProblemTestdataUploadFile[] }>(`/api/problems/${encoded(problemId)}/testdata`, form, { timeout: 120_000 })
}

/**
 * The normal maintenance flow is a single durable data operation.  Keep the
 * multipart compatibility helper above for the advanced graph editor, but
 * route the ordinary import tab through create -> upload -> commit so a
 * successful HTTP upload can never be mistaken for an enabled dataset.
 */
export async function importProblemTestdata(
  problemId: string,
  files: File[],
  kind: 'official' | 'sample' = 'official',
  replace = false,
) {
  const created = await createProblemDataImport(problemId, {
    requestKey: createClientUUID(),
    mode: replace ? 'replace' : 'append',
    source: kind,
  })
  if (!created.ok) return created
  const uploaded = await uploadProblemDataImport(problemId, created.data.operationId, files, kind)
  if (!uploaded.success) {
    return {
      ok: false as const,
      error: {
        kind: uploaded.errorKind || 'http',
        status: uploaded.status,
        userMessage: uploaded.message || '上传结果待确认，请先查看导入状态',
      },
    }
  }
  const committed = await commitProblemDataImport(problemId, created.data.operationId, undefined, replace)
  if (!committed.ok) return committed
  return committed
}

export const getProblemDataStatus = (problemId: string, usage: 'practice' | 'assignment' | 'training' | 'contest' = 'practice', activityId?: number) =>
  apiClient.queryContract(ProblemContracts.getDataStatus, `${problemPath(problemId)}/data-status?usage=${encodeURIComponent(usage)}${activityId === undefined ? '' : `&activityId=${encodeURIComponent(String(activityId))}`}`)

export const createProblemDataImport = (problemId: string, body: EndpointBody<typeof ProblemContracts.createDataImport>) =>
  apiClient.mutateContract(ProblemContracts.createDataImport, `${problemPath(problemId)}/data-imports`, body)

export const uploadProblemDataImport = (problemId: string, operationId: string, files: File[], source: 'official' | 'sample' = 'official') => {
  const form = new FormData()
  for (const file of files) form.append('files', file)
  // The durable import contract is a PUT of one immutable batch.  Keeping the
  // method aligned with the server route makes retries idempotent and avoids
  // silently falling back to the legacy /testdata endpoint.
  return apiClient.putFile(`${problemPath(problemId)}/data-imports/${encodeURIComponent(operationId)}/files/batch`, form, { timeout: 120_000 })
}

export const commitProblemDataImport = (problemId: string, operationId: string, expectedRevision?: string, confirmReplace = false) =>
  apiClient.mutateContract(ProblemContracts.commitDataImport, `${problemPath(problemId)}/data-imports/${encodeURIComponent(operationId)}/commit`, { confirm: true, ...(expectedRevision ? { expectedRevision } : {}), ...(confirmReplace ? { confirmReplace: true as const } : {}) })

export const getProblemDataOperation = (problemId: string, operationId: string) =>
  apiClient.queryContract(ProblemContracts.getDataOperation, `${problemPath(problemId)}/data-operations/${encodeURIComponent(operationId)}`)

export const retryProblemDataOperation = (problemId: string, operationId: string) =>
  apiClient.mutateContract(ProblemContracts.retryDataOperation, `${problemPath(problemId)}/data-operations/${encodeURIComponent(operationId)}/retry`, { confirm: true })

export const createProblemDataExport = (problemId: string, body: EndpointBody<typeof ProblemContracts.createDataExport> = {}) =>
  apiClient.mutateContract(ProblemContracts.createDataExport, `${problemPath(problemId)}/data-exports`, body)

export const applyProblemTestdataSelection = (problemId: string, body: EndpointBody<typeof ProblemContracts.applyTestdataSelection>) =>
  apiClient.mutateContract(ProblemContracts.applyTestdataSelection, `${problemPath(problemId)}/testdata/selection`, body)

export const deleteProblemTestdata = (problemId: string, fileId: string) =>
  apiClient.mutateContract(
    ProblemContracts.deleteTestdata,
    `${problemPath(problemId)}/testdata/${encoded(fileId)}`,
    {},
  )

export const downloadProblemTestdata = (problemId: string, fileId: string, timeout = 60_000) =>
  apiClient.download(`${problemPath(problemId)}/testdata/files/${encoded(fileId)}/download`, { timeout })

export const downloadProblemTestdataBatch = (problemId: string, fileIds: string[], archiveSuffix?: string, timeout = 120_000) => {
  const params = new URLSearchParams({ fileIds: fileIds.join(',') })
  if (archiveSuffix) params.set('name', archiveSuffix)
  return apiClient.download(`${problemPath(problemId)}/testdata/batch-download?${params.toString()}`, { timeout })
}

export const downloadProblemTestdataExport = async (problemId: string) => {
  const created = await createProblemDataExport(problemId)
  if (!created.ok) throw created.error
  return apiClient.download(`${problemPath(problemId)}/data-exports/${encodeURIComponent(created.data.operationId)}/download`, { timeout: 120_000 })
}
