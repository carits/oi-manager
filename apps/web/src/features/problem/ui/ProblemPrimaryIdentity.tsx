import { ojPlatformDisplayName } from '@/lib/oj-platforms'
import styles from './ProblemForm.unified.module.css'

export type ProblemPrimaryIdentityValue = { platform: string; problemId: string }

export function ProblemPrimaryIdentity({ current }: { current: ProblemPrimaryIdentityValue }) {
  return (
    <section className={styles.metaSection} aria-label="题目主身份">
      <div className={styles.metaSectionHeader}>
        <h3 className={styles.metaSectionTitle}>题目身份</h3>
      </div>
      <div className={styles.identityRow}>
        <strong className={styles.identityValue}>
          {ojPlatformDisplayName(current.platform)} · {current.problemId}
        </strong>
        <p className={styles.fieldHint}>
          {current.platform === 'carits'
            ? 'Carits 题号从 1000 起自动递增分配，创建后不可修改。'
            : '来源平台和原题号不可修改。'}
        </p>
      </div>
    </section>
  )
}
