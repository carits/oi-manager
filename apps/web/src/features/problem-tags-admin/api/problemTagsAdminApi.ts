import { ProblemTagAdminContracts as C, ProblemTagAdminPaths as P, ProblemTagContracts, type EndpointBody, type EndpointQuery } from '@oi-manager/contracts'
import { platformClient } from '@/lib/apiClient'

function query(values: Record<string, unknown>) {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(values)) if (value !== undefined && value !== '') params.set(key, String(value))
  return params.toString()
}
export const problemTagsAdminApi = {
  taxonomies: () => platformClient.queryContract(C.listTaxonomies, P.base + P.taxonomies),
  createTaxonomy: (body: EndpointBody<typeof C.createTaxonomy>) => platformClient.mutateContract(C.createTaxonomy, P.base + P.taxonomies, body),
  updateTaxonomy: (id: number, body: EndpointBody<typeof C.updateTaxonomy>) => platformClient.mutateContract(C.updateTaxonomy, P.base + P.taxonomy(id), body),
  publishTaxonomy: (id: number, body: EndpointBody<typeof C.publishTaxonomy>) => platformClient.mutateContract(C.publishTaxonomy, P.base + P.publish(id), body),
  archiveTaxonomy: (id: number, body: EndpointBody<typeof C.archiveTaxonomy>) => platformClient.mutateContract(C.archiveTaxonomy, P.base + P.archive(id), body),
  tags: (values: EndpointQuery<typeof C.listTags>) => platformClient.queryContract(C.listTags, P.base + P.tags + '?' + query(values)),
  tag: (id: number) => platformClient.queryContract(C.getTag, P.base + P.tag(id)),
  createTag: (body: EndpointBody<typeof C.createTag>) => platformClient.mutateContract(C.createTag, P.base + P.tags, body),
  updateTag: (id: number, body: EndpointBody<typeof C.updateTag>) => platformClient.mutateContract(C.updateTag, P.base + P.tag(id), body),
  activateTag: (id: number, body: EndpointBody<typeof C.activateTag>) => platformClient.mutateContract(C.activateTag, P.base + P.activate(id), body),
  deprecateTag: (id: number, body: EndpointBody<typeof C.deprecateTag>) => platformClient.mutateContract(C.deprecateTag, P.base + P.deprecate(id), body),
  mergeTag: (id: number, body: EndpointBody<typeof C.mergeTag>) => platformClient.mutateContract(C.mergeTag, P.base + P.merge(id), body),
  prerequisites: (id: number) => platformClient.queryContract(C.getPrerequisites, P.base + P.prerequisites(id)),
  setPrerequisites: (id: number, body: EndpointBody<typeof C.setPrerequisites>) => platformClient.mutateContract(C.setPrerequisites, P.base + P.prerequisites(id), body),
  history: (values: EndpointQuery<typeof C.history>) => platformClient.queryContract(C.history, P.base + P.history + '?' + query(values)),
  reviewQueue: (page: number) => platformClient.queryContract(ProblemTagContracts.reviewQueue, '/api/problem-tags/review-queue?' + query({ page, pageSize: 20 })),
}
