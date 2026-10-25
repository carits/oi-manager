'use client'
import type { TagAdminTag } from '@oi-manager/contracts'
import { useAuth } from '@/features/auth'
import { useFeatureResource } from '@/hooks/data/useFeatureResource'
import { DetailDialog } from '@/components/ui/Dialogs'
import { SkeletonRegion } from '@/components/ui/AsyncRegion'
import { Button } from '@/components/ui/Button'
import { problemTagsAdminApi as api } from '../api/problemTagsAdminApi'
import { record, relationLabel, snapshotSummary } from '../model/presentation'
import { Summary } from './HistoryView'
import styles from './Admin.module.css'

function RelationName({ id }: { id: number }) {
  const { sessionKey } = useAuth()
  const resource = useFeatureResource(`tag-admin-relation-name:${id}`, sessionKey, () => api.tag(id), { keepPreviousData: false })
  if (resource.error) return <span role="alert">关联标签暂不可读取<Button variant="text" onClick={() => void resource.retry()}>重试</Button></span>
  return <span>{resource.data?.name || '正在读取关联标签'}</span>
}
function KnowledgeRelations({ id }: { id: number }) {
  const { sessionKey } = useAuth()
  const resource = useFeatureResource(`tag-admin-read-prerequisites:${id}`, sessionKey, () => api.prerequisites(id), { keepPreviousData: false })
  return <section className={styles.form} aria-label="前置知识">
    <h3>前置知识</h3>
    {resource.isLoading && <SkeletonRegion rows={2} />}
    {resource.error && <p role="alert" className={styles.error}>{resource.error.userMessage}<Button variant="text" onClick={() => void resource.retry()}>重试</Button></p>}
    {resource.data && (resource.data.items.length ? <Summary items={resource.data.items.map(item => ({ label: relationLabel(item.relationType), text: item.prerequisiteName + (typeof record(item.evidence).statement === 'string' ? '：' + record(item.evidence).statement : '') }))} /> : <p className={styles.muted}>尚未设置前置知识</p>)}
  </section>
}
export function TagDetails({ tag, onClose }: { tag: TagAdminTag, onClose: () => void }) {
  const { sessionKey } = useAuth()
  const resource = useFeatureResource(`tag-admin-detail:${tag.id}`, sessionKey, () => api.tag(tag.id), { keepPreviousData: false, dedupingInterval: 0 })
  const current = resource.data
  return <DetailDialog isOpen title={current?.name || tag.name} onClose={onClose}>
    <div className={styles.form}>
      {resource.isLoading && <SkeletonRegion rows={5} />}
      {resource.error && <p role="alert" className={styles.error}>{resource.error.userMessage}<Button variant="text" onClick={() => void resource.retry()}>重试</Button></p>}
      {current && <>
        <Summary items={snapshotSummary(current)} />
        <dl className={styles.summary}>
          {current.parentId && <><dt>目录父标签</dt><dd><RelationName id={current.parentId} /></dd></>}
          {current.mergedIntoId && <><dt>合并目标</dt><dd><RelationName id={current.mergedIntoId} /></dd></>}
        </dl>
        {current.dimension === 'K' && <KnowledgeRelations id={current.id} />}
      </>}
    </div>
  </DetailDialog>
}
