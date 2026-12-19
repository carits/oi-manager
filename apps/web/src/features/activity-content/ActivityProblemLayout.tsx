import type { ReactNode } from 'react'
import styles from './ActivityContent.module.css'

export function ActivityProblemLayout({
  navigation,
  content,
  actions,
}: {
  navigation?: ReactNode
  content: ReactNode
  actions: ReactNode
}) {
  return <div className={navigation ? styles.problemLayout : `${styles.problemLayout} ${styles.problemLayoutSingle}`}>
    {navigation && <nav className={styles.problemNavigation} aria-label="题目列表">{navigation}</nav>}
    <section className={styles.problemContent} aria-label="题目内容">{content}</section>
    <aside className={styles.problemActions} aria-label="题目操作">{actions}</aside>
  </div>
}
