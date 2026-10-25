'use client'
import { Fragment } from 'react'
import type { EndpointData, ProblemTagAdminContracts } from '@oi-manager/contracts'
import { actionLabel, snapshotSummary, taxonomySnapshotSummary } from '../model/presentation'
import styles from './Admin.module.css'

type History = EndpointData<typeof ProblemTagAdminContracts.history>
export function Summary({ items }: { items: Array<{ label: string, text: string }> }) {
  return <dl className={styles.summary}>{items.map((item, index) => <Fragment key={`${item.label}:${index}`}><dt>{item.label}</dt><dd>{item.text}</dd></Fragment>)}</dl>
}
export function HistoryView({ data }: { data: History }) {
  return <div className={styles.form}>
    <section className={styles.band} aria-label="字典标签变更">
      <h2>字典标签变更</h2>
      {!data.items.length && <p className={styles.muted}>暂无字典标签变更记录</p>}
      <ol className={styles.history}>{data.items.map(item => <li key={item.id}>
        <div className={styles.header}><strong>{item.tagName} · {actionLabel(item.action)}</strong><time>{new Date(item.createdAt).toLocaleString('zh-CN')}</time></div>
        <p className={styles.muted}>操作人：{item.evaluatorName}</p>
        {item.reason && <p className={styles.longText}>{item.reason}</p>}
        <details><summary>查看变更前后</summary><div className={styles.twoColumns}>
          <div><h3>变更前</h3><Summary items={snapshotSummary(item.beforeSnapshot)} /></div>
          <div><h3>变更后</h3><Summary items={snapshotSummary(item.afterSnapshot)} /></div>
        </div></details>
      </li>)}</ol>
    </section>
    <section className={styles.band} aria-label="体系变更">
      <h2>体系变更</h2>
      {!data.taxonomyChanges.length && <p className={styles.muted}>暂无体系变更记录</p>}
      <ol className={styles.history}>{data.taxonomyChanges.map((item, index) => <li key={index}>
        <div className={styles.header}><strong>{actionLabel(item.action)}</strong><time>{new Date(item.createdAt).toLocaleString('zh-CN')}</time></div>
        <p className={styles.muted}>操作人：{item.actorName}</p><p className={styles.longText}>{item.reason}</p>
        <details><summary>查看体系变更前后</summary><div className={styles.twoColumns}>
          <div><h3>变更前</h3><Summary items={taxonomySnapshotSummary(item.before)} /></div>
          <div><h3>变更后</h3><Summary items={taxonomySnapshotSummary(item.after)} /></div>
        </div></details>
      </li>)}</ol>
    </section>
  </div>
}
