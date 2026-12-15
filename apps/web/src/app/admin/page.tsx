'use client'

import Link from 'next/link'
import { ArrowRight, Link2, School, ServerCog, ShieldCheck, UserPlus, Users } from 'lucide-react'
import { useAuth } from '@/features/auth'
import { useResource } from '@/hooks/useResource'
import { AsyncRegion } from '@/components/ui/AsyncRegion'
import { PageFrame } from '@/components/ui/PageFrame'
import { PageHeader } from '@/components/ui/PageHeader'
import styles from '@/components/Dashboard.module.css'

interface GlobalStats { totalSchools: number; totalTeachers: number; totalStudents: number; activeUsers: number; disabledUsers: number; recentRegistrations: number }

export default function AdminPage() {
  const { sessionKey } = useAuth()
  const stats = useResource<GlobalStats>('/api/stats/global', { sessionKey, isEmpty: () => false, dedupingInterval: 30000 })

  return (
    <PageFrame>
      <PageHeader title="平台治理概览" />
      <AsyncRegion state={stats.state} onRetry={stats.retry} skeletonRows={3}>
        {data => <div className={styles.metricGrid}>
          <div className={styles.metric}><p className={styles.metricLabel}>学校</p><p className={styles.metricValue}>{data.totalSchools}</p></div>
          <div className={styles.metric}><p className={styles.metricLabel}>教师</p><p className={styles.metricValue}>{data.totalTeachers}</p></div>
          <div className={styles.metric}><p className={styles.metricLabel}>学生</p><p className={styles.metricValue}>{data.totalStudents}</p></div>
          <div className={styles.metric}><p className={styles.metricLabel}>已禁用账号</p><p className={styles.metricValue}>{data.disabledUsers}</p></div>
        </div>}
      </AsyncRegion>
      <div className={styles.dashboardGrid}>
        <section className={styles.section}>
          <div className={styles.sectionHeader}><h2 className={styles.sectionTitle}>治理入口</h2></div>
          <div className={styles.actionList}>
            <Link prefetch={false} className={styles.actionLink} href="/admin/schools"><span className={styles.actionIcon}><School size={18} /></span><span className={styles.actionText}><span className={styles.actionTitle}>学校管理</span></span><ArrowRight size={16} /></Link>
            <Link prefetch={false} className={styles.actionLink} href="/admin/users"><span className={styles.actionIcon}><Users size={18} /></span><span className={styles.actionText}><span className={styles.actionTitle}>账号管理</span></span><ArrowRight size={16} /></Link>
            <Link prefetch={false} className={styles.actionLink} href="/admin/users/new-platform-admin"><span className={styles.actionIcon}><UserPlus size={18} /></span><span className={styles.actionText}><span className={styles.actionTitle}>新增平台管理员</span></span><ArrowRight size={16} /></Link>
          </div>
        </section>
        <section className={styles.section}>
          <div className={styles.sectionHeader}><h2 className={styles.sectionTitle}>安全与连接</h2></div>
          <div className={styles.actionList}>
            <Link prefetch={false} className={styles.actionLink} href="/account/security"><span className={styles.actionIcon}><ShieldCheck size={18} /></span><span className={styles.actionText}><span className={styles.actionTitle}>账号安全</span></span><ArrowRight size={16} /></Link>
            <Link prefetch={false} className={styles.actionLink} href="/account/platform-bindings"><span className={styles.actionIcon}><Link2 size={18} /></span><span className={styles.actionText}><span className={styles.actionTitle}>平台绑定</span></span><ArrowRight size={16} /></Link>
            <Link prefetch={false} className={styles.actionLink} href="/admin/ops-reporting"><span className={styles.actionIcon}><ServerCog size={18} /></span><span className={styles.actionText}><span className={styles.actionTitle}>运维上报</span></span><ArrowRight size={16} /></Link>
          </div>
        </section>
      </div>
    </PageFrame>
  )
}
