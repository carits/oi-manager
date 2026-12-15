'use client'

import { useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import useSWR from 'swr'
import { ArrowRight, BookOpen, CheckCircle2, Code2, Pencil, Users } from 'lucide-react'
import type { PersonalProfileOverview } from '@oi-manager/contracts'
import { useAuth } from '@/features/auth'
import { UserAvatar } from '@/components/user/UserAvatar'
import { AsyncRegion } from '@/components/ui/AsyncRegion'
import { Button } from '@/components/ui/Button'
import { PageFrame } from '@/components/ui/PageFrame'
import { PageHeader } from '@/components/ui/PageHeader'
import { Tabs } from '@/components/ui/Tabs'
import { JudgeResultBadge } from '@/components/ui/JudgeResultBadge'
import type { ApiError } from '@/lib/apiClient'
import { toResourceState } from '@/lib/resource'
import { ojPlatformDisplayName } from '@/lib/oj-platforms'
import { getPersonalHomeDashboard, getPersonalProfileOverview } from '../api/userProfileApi'
import { lastPracticeHref, profileActivityDays, personalContestState } from '../model/personalHome'
import { getPersonalLearningTasks } from '../api/userProfileApi'
import { personalLearningTask } from '../model/learningTasks'
import { compareDashboardTasks } from '@/lib/dashboardTasks'
import { useUrlQuery } from '@/hooks/useUrlQuery'
import { ProfileGrowth } from './ProfileGrowth'
import styles from './PersonalHomePage.module.css'

function dateTime(value: string) {
  return new Date(value).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })
}

export function ProfileActivity({ overview }: { overview: PersonalProfileOverview }) {
  const days = profileActivityDays(overview.activity, overview.checkedAt)
  const active = days.filter(day => day.count > 0)
  return (
    <section className={styles.panel + ' ' + styles.activityPanel} aria-labelledby="personal-activity-heading">
      <div className={styles.sectionHeading}>
        <div><h2 id="personal-activity-heading">学习活跃</h2><p>最近 12 周 · {active.length} 天有提交</p></div>
        <span className={styles.legend}><i aria-hidden="true" />有学习活动</span>
      </div>
      <div className={styles.activityGrid} role="img" aria-label={'最近 12 周有 ' + active.length + ' 天提交活动'}>
        {days.map(day => <span key={day.date} data-active={day.count > 0} title={day.date + '：' + (day.count > 0 ? '有学习活动' : '无学习活动')} />)}
      </div>
      <div className={styles.activityCaption}><span>{days[0].date.slice(5).replace('-', '/')}</span><span>今天</span></div>
      <details className={styles.activityDetails}>
        <summary>查看逐日记录</summary>
        {active.length === 0 ? <p className={styles.muted}>暂无提交记录</p> : <ul>{active.map(day => <li key={day.date}>{day.date} · {day.count} 次提交</li>)}</ul>}
      </details>
    </section>
  )
}

export function PersonalHomePage() {
  const { user, sessionKey } = useAuth()
  const router = useRouter()
  const { searchParams, updateQuery } = useUrlQuery()
  const tab = searchParams.get('tab') === 'growth' ? 'growth' : 'overview'
  const profile = useSWR<PersonalProfileOverview, ApiError>(
    user ? ['personal-home-profile', user.userId, sessionKey] : null,
    () => getPersonalProfileOverview(String(user!.userId)),
    { revalidateOnFocus: false, dedupingInterval: 30000, shouldRetryOnError: false },
  )
  const dashboard = useSWR<Awaited<ReturnType<typeof getPersonalHomeDashboard>>, ApiError>(
    user ? ['personal-home-dashboard', user.userId, sessionKey] : null,
    getPersonalHomeDashboard,
    { revalidateOnFocus: false, dedupingInterval: 30000, shouldRetryOnError: false },
  )
  const overview = profile.data
  const learning = useSWR<Awaited<ReturnType<typeof getPersonalLearningTasks>>, ApiError>(
    user ? ['personal-home-learning', user.userId, sessionKey] : null, getPersonalLearningTasks,
    { revalidateOnFocus: true, dedupingInterval: 15000, shouldRetryOnError: false },
  )
  const [showAllTasks, setShowAllTasks] = useState(false)
  const activeDays = overview ? profileActivityDays(overview.activity, overview.checkedAt).filter(day => day.count > 0).length : null
  return (
    <PageFrame className={styles.home}>
      <PageHeader title="个人主页"
        actions={<Button icon={<BookOpen size={16} aria-hidden="true" />} onClick={() => router.push('/personal/problems')}>开始练习</Button>} />
      <section className={styles.profile} aria-label="我的个人档案">
        <div className={styles.identity}>
          <UserAvatar size="lg" avatar={overview?.user.avatar ?? user?.avatar} username={user?.username} />
          <div className={styles.identityText}>
            <h2>@{overview?.user.username || user?.username}</h2>
            <p>{overview?.user.bio || '记录每一次练习，看见自己的进步。'}</p>
          </div>
          <Button variant="outline" size="sm" icon={<Pencil size={14} aria-hidden="true" />} onClick={() => router.push('/account/profile')}>编辑资料</Button>
        </div>
        <dl className={styles.metrics} aria-label="个人练习统计">
          {[
            ['通过题目', overview?.practice.passedProblemCount],
            ['尝试题目', overview?.practice.attemptedProblemCount],
            ['累计提交', overview?.practice.submissionCount],
            ['近 12 周活跃天数', activeDays],
          ].map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value ?? '—'}</dd></div>)}
        </dl>
      </section>
      <Tabs items={[{ value: 'overview', label: '学习概览' }, { value: 'growth', label: '成长记录' }]} value={tab} onChange={value => updateQuery({ tab: value === 'growth' ? 'growth' : null })} label="个人主页内容" />
      <div role="tabpanel" aria-label={tab === 'overview' ? '学习概览' : '成长记录'} tabIndex={0} className={styles.tabPanel}>
        {tab === 'overview' ? (
          <div className={styles.columns}>
            <div className={styles.mainColumn}>
              <section className={styles.panel} aria-labelledby="personal-learning-heading">
                <div className={styles.sectionHeading}><h2 id="personal-learning-heading">接下来要做</h2></div>
                <AsyncRegion state={toResourceState(learning, () => false)} onRetry={() => { void learning.mutate() }} skeletonRows={3}>
                  {data => {
                    const tasks = data.items.map(personalLearningTask).sort(compareDashboardTasks)
                    return tasks.length === 0 ? <p className={styles.quietState}><CheckCircle2 size={16} aria-hidden="true" />暂无待处理的学习任务</p> : <>
                      <ul className={styles.rows}>{(showAllTasks ? tasks : tasks.slice(0, 8)).map(item => <li key={item.id}>
                        <Link prefetch={false} className={styles.compactRow} href={item.href}>
                          <strong>{item.title}</strong><span className={styles.meta}>{item.detail}{item.dueAt ? ' · 截止 ' + dateTime(item.dueAt) : ''}</span>
                          <span className={styles.textLink}>{item.actionLabel}<ArrowRight size={14} aria-hidden="true" /></span>
                        </Link>
                      </li>)}</ul>
                      {tasks.length > 8 && <Button variant="outline" size="sm" aria-expanded={showAllTasks} onClick={() => setShowAllTasks(value => !value)}>{showAllTasks ? '收起任务' : '展开更多任务'}</Button>}
                      {data.hasMore && <p className={styles.muted}>待办较多，当前显示前 100 项；其余任务请进入对应组织查看。</p>}
                    </>
                  }}
                </AsyncRegion>
              </section>
              <AsyncRegion state={toResourceState(profile, () => false)} onRetry={() => { void profile.mutate() }} skeletonRows={5}>
                {data => <>
                  <section className={styles.panel} aria-labelledby="personal-submissions-heading">
                    <div className={styles.sectionHeading}><h2 id="personal-submissions-heading">最近提交</h2><span className={styles.headingActions}>{data.recentSubmissions[0] && <Link prefetch={false} className={styles.textLink} href={lastPracticeHref(data.recentSubmissions[0])}>继续上次练习<ArrowRight size={14} aria-hidden="true" /></Link>}<Link prefetch={false} className={styles.textLink} href="/personal/submissions">全部记录<ArrowRight size={14} aria-hidden="true" /></Link></span></div>
                    {data.recentSubmissions.length === 0 ? (
                      <div className={styles.empty}><Code2 size={20} aria-hidden="true" /><p>还没有个人练习记录</p><Link prefetch={false} className={styles.textLink} href="/personal/problems">去题库开始第一题<ArrowRight size={14} aria-hidden="true" /></Link></div>
                    ) : <ul className={styles.rows}>{data.recentSubmissions.slice(0, 5).map(item => (
                      <li key={item.id}><Link prefetch={false} className={styles.submissionRow} href={'/personal/submissions/' + item.id}>
                        <span className={styles.problemName}>{ojPlatformDisplayName(item.platform)} · {item.problemId}</span>
                        <JudgeResultBadge result={item.result} />
                        <time className={styles.meta} dateTime={item.submittedAt}>{dateTime(item.submittedAt)}</time>
                        <ArrowRight className={styles.rowArrow} size={14} aria-hidden="true" />
                      </Link></li>
                    ))}</ul>}
                  </section>
                  <ProfileActivity overview={data} />
                </>}
              </AsyncRegion>
            </div>
            <aside className={styles.sideColumn} aria-label="个人安排与常用入口">
              <AsyncRegion state={toResourceState(dashboard, () => false)} onRetry={() => { void dashboard.mutate() }} skeletonRows={4}>
                {data => <>
                  <section className={styles.panel} aria-labelledby="personal-contests-heading">
                    <div className={styles.sectionHeading}><h2 id="personal-contests-heading">比赛安排</h2><Link prefetch={false} className={styles.textLink} href="/personal/contests">查看全部</Link></div>
                    {data.contests.length === 0 ? <p className={styles.muted}>暂无比赛安排</p> : <ul className={styles.rows}>{data.contests.map(item => (
                      <li key={item.id}><Link prefetch={false} className={styles.compactRow} href={'/personal/contests/' + item.id}>
                        <strong>{item.title}</strong><span className={styles.meta}>{personalContestState(item.startTime, item.endTime)} · {dateTime(item.startTime)}</span>
                      </Link></li>
                    ))}</ul>}
                  </section>
                  <section className={styles.panel} aria-labelledby="personal-invitations-heading">
                    <div className={styles.sectionHeading}><h2 id="personal-invitations-heading">团队邀请</h2><Link prefetch={false} className={styles.textLink} href="/personal/teams">查看团队</Link></div>
                    {data.invitations.length === 0 ? <p className={styles.quietState}><CheckCircle2 size={16} aria-hidden="true" />没有待处理邀请</p> : <ul className={styles.rows}>{data.invitations.map(item => (
                      <li key={item.id}><Link prefetch={false} className={styles.compactRow} href="/personal/teams"><strong>{item.team.name}</strong><span className={styles.textLink}>查看邀请<ArrowRight size={14} aria-hidden="true" /></span></Link></li>
                    ))}</ul>}
                  </section>
                </>}
              </AsyncRegion>
              <nav className={styles.quickLinks} aria-label="个人资源">
                <Link prefetch={false} href="/personal/problem-lists"><BookOpen size={16} aria-hidden="true" /><span>我的题单</span><ArrowRight size={14} aria-hidden="true" /></Link>
                <Link prefetch={false} href="/personal/teams"><Users size={16} aria-hidden="true" /><span>我的团队</span><ArrowRight size={14} aria-hidden="true" /></Link>
                <Link prefetch={false} href="/personal/data-market"><Code2 size={16} aria-hidden="true" /><span>题目数据与授权</span><ArrowRight size={14} aria-hidden="true" /></Link>
              </nav>
            </aside>
          </div>
        ) : <AsyncRegion state={toResourceState(profile, () => false)} onRetry={() => { void profile.mutate() }} skeletonRows={6}>
          {data => <ProfileGrowth overview={data} />}
        </AsyncRegion>}
      </div>
    </PageFrame>
  )
}
