'use client'

import { useAuth } from '@/features/auth'
import { isGlobalAdministrator } from '@/lib/capabilities'
import { publicErrorMessage } from '@/lib/humanErrors'
import { useCallback, useEffect, useState } from 'react'
import { useParams, useRouter } from 'next/navigation'
import { ArrowLeft, School } from 'lucide-react'
import type { PersonalProfileOverview, ProfileUserType, PublicUserProfile } from '@oi-manager/contracts'
import { getAssetUrl } from '@/lib/assets'
import { Badge } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { JudgeResultBadge } from '@/components/ui/JudgeResultBadge'
import { LoadError } from '@/components/ui/LoadError'
import { PageFrame } from '@/components/ui/PageFrame'
import { PageHeader } from '@/components/ui/PageHeader'
import { PageLoadingFrame } from '@/components/ui/PageLoadingFrame'
import { ojPlatformDisplayName } from '@/lib/oj-platforms'
import { getPersonalProfileOverview, getPublicUserProfile } from '../api/userProfileApi'
import styles from './UserProfilePage.module.css'

function formatDate(value: string) {
  return new Date(value).toLocaleDateString('zh-CN', { year: 'numeric', month: 'numeric', day: 'numeric' })
}

function ratingLabel(track: string) {
  return track === 'OI' ? 'OI' : track === 'IOI' ? 'IOI' : 'ACM'
}

function activityCells(activity: PersonalProfileOverview['activity']) {
  const counts = new Map(activity.map(item => [item.date, item.submissionCount]))
  return Array.from({ length: 84 }, (_, index) => {
    const date = new Date()
    date.setDate(date.getDate() - (83 - index))
    const key = date.toISOString().slice(0, 10)
    return { date: key, count: counts.get(key) || 0 }
  })
}

function RatingHistoryChart({ item }: { item: PersonalProfileOverview['ratings'][number] }) {
  const points = [...item.history].reverse()
  if (points.length < 2) return null
  const values = points.map(point => point.ratingAfter)
  const min = Math.min(...values)
  const max = Math.max(...values)
  const range = Math.max(max - min, 1)
  const polyline = points.map((point, index) => {
    const x = points.length === 1 ? 0 : (index / (points.length - 1)) * 100
    const y = 92 - ((point.ratingAfter - min) / range) * 84
    return x + ',' + y
  }).join(' ')
  return (
    <div className={styles.ratingChart}>
      <div className={styles.ratingChartHeader}><strong>{ratingLabel(item.track)} · {item.scope === 'GLOBAL' ? '全局' : item.organizationName || '组织'}</strong><span>{min}–{max}</span></div>
      <svg viewBox="0 0 100 100" role="img" aria-label={ratingLabel(item.track) + ' Rating 历史变化'} preserveAspectRatio="none">
        <polyline points={polyline} fill="none" stroke="currentColor" strokeWidth="2" vectorEffect="non-scaling-stroke" />
      </svg>
    </div>
  )
}

export function UserProfilePage({ userType }: { userType: ProfileUserType }) {
  const router = useRouter()
  const params = useParams()
  const id = params.id as string
  const { user } = useAuth()
  const ownHome = userType === 'user' && String(user?.userId) === id && !isGlobalAdministrator(user?.accountRole)
  const roleLabel = userType === 'student' ? '学生' : userType === 'teacher' ? '教师' : '用户'
  const [profile, setProfile] = useState<PublicUserProfile | null>(null)
  const [overview, setOverview] = useState<PersonalProfileOverview | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const fetchProfile = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const [profileData, overviewData] = await Promise.all([
        getPublicUserProfile(id, userType),
        getPersonalProfileOverview(id),
      ])
      setProfile(profileData)
      setOverview(overviewData)
    } catch (cause) {
      setError(publicErrorMessage(cause, '用户资料读取失败'))
    } finally {
      setLoading(false)
    }
  }, [id, userType])

  useEffect(() => {
    if (ownHome) {
      router.replace('/personal')
      return
    }
    void fetchProfile()
  }, [fetchProfile, ownHome, router])

  if (ownHome) return <PageLoadingFrame title="个人主页" rows={4} />
  if (loading) return <PageLoadingFrame title={roleLabel + '资料'} rows={7} />

  return (
    <PageFrame width="reading">
      <PageHeader
        title={roleLabel + '资料'}
        breadcrumbs={[{ label: '用户资料' }, { label: (profile?.name || profile?.username || roleLabel) }]}
        actions={<Button variant="ghost" icon={<ArrowLeft size={16} />} onClick={() => router.back()}>返回</Button>}
      />
      {error || !profile ? (
        <LoadError message={error || '用户资料不存在'} onRetry={fetchProfile} onBack={() => router.back()} />
      ) : (
        <>
          <Card padding="none" className={styles.profileCard}>
            <div className={styles.identity}>
              {profile.avatar ? (
                <img className={styles.avatar} src={getAssetUrl(profile.avatar)} alt={(profile.name || profile.username) + '的头像'} />
              ) : (
                <div className={styles.initial} aria-hidden="true">{(profile.name || profile.username)?.charAt(0)?.toUpperCase() || '?'}</div>
              )}
              <div>
                <h2 className={styles.name}>{profile.name || '@' + profile.username}</h2>
                {profile.name && <p className={styles.username}>@{profile.username}</p>}
                <Badge variant={userType === 'student' ? 'success' : userType === 'teacher' ? 'info' : 'neutral'}>{roleLabel}</Badge>
              </div>
            </div>
            <div className={styles.details}>
              {profile.school && <div className={styles.school}><School aria-hidden="true" size={17} />{profile.school.name}</div>}
              <section>
                <h3 className={styles.sectionTitle}>个人简介</h3>
                <p className={styles.bio}>{profile.bio || '暂无个人简介'}</p>
              </section>
            </div>
          </Card>
          {overview && (
            <>
              <section className={styles.metrics} aria-label="个人概览">
                <div className={styles.metric}><strong>{overview.practice.passedProblemCount}</strong><span>通过题目</span></div>
                <div className={styles.metric}><strong>{overview.practice.attemptedProblemCount}</strong><span>尝试题目</span></div>
                <div className={styles.metric}><strong>{overview.practice.submissionCount}</strong><span>提交次数</span></div>
                <div className={styles.metric}><strong>{overview.recentContests.length}</strong><span>近期计分比赛</span></div>
              </section>
              <div className={styles.overviewGrid}>
                <Card title="Rating 概览">
                  {overview.ratings.length === 0 ? <p className={styles.muted}>暂无 Rating 记录</p> : (
                    <div className={styles.ratingList}>
                      {overview.ratings.map(item => (
                        <div className={styles.ratingRow} key={item.scope + '-' + (item.organizationId || 'global') + '-' + item.track}>
                          <div><strong>{ratingLabel(item.track)}</strong><span>{item.scope === 'GLOBAL' ? '全局' : item.organizationName || '组织'}</span></div>
                          <div className={styles.ratingValue}>{item.rating ?? '暂无记录'}{item.provisional && <small>暂定</small>}</div>
                          <div className={styles.ratingMeta}>最高 {item.peakRating ?? '暂无记录'} · {item.ratedContestCount} 场</div>
                        </div>
                      ))}
                    </div>
                  )}
                </Card>
                <Card title="练习难度">
                  {overview.practice.difficultyDistribution.length === 0 ? <p className={styles.muted}>暂无足够记录</p> : (
                    <div className={styles.difficultyList}>
                      {overview.practice.difficultyDistribution.map(item => <div className={styles.difficultyRow} key={item.difficulty}><span>{item.difficulty}</span><strong>{item.problemCount}</strong></div>)}
                    </div>
                  )}
                </Card>
              </div>
              <Card title="Rating 历史">
                {overview.ratings.every(item => item.history.length < 2) ? <p className={styles.muted}>暂无足够的历史记录</p> : (
                  <div className={styles.ratingCharts}>{overview.ratings.map(item => <RatingHistoryChart key={item.scope + '-' + (item.organizationId || 'global') + '-' + item.track} item={item} />)}</div>
                )}
              </Card>
              <div className={styles.overviewGrid}>
                <Card title="活动热力图" subtitle="最近 12 周的提交活动。">
                  <div className={styles.activityGrid} aria-label="提交活动热力图">
                    {activityCells(overview.activity).map(item => <span key={item.date} className={styles.activityCell} data-level={item.count === 0 ? '0' : '1'} title={item.date + '：' + (item.count ? '有学习活动' : '无学习活动')} aria-label={item.date + '：' + (item.count ? '有学习活动' : '无学习活动')} />)}
                  </div>
                </Card>
                <Card title="近期比赛">
                  {overview.recentContests.length === 0 ? <p className={styles.muted}>暂无公开比赛记录</p> : (
                    <div className={styles.activityList}>
                      {overview.recentContests.map(item => <div className={styles.activityRow} key={item.id + '-' + (item.track || 'unknown')}><span>{item.title}</span><span>{item.ratingDelta == null ? '未计分' : (item.ratingDelta > 0 ? '+' : '') + item.ratingDelta} · {item.endedAt ? formatDate(item.endedAt) : '进行中'}</span></div>)}
                    </div>
                  )}
                </Card>
                <Card title="最近提交">
                  {overview.recentSubmissions.length === 0 ? <p className={styles.muted}>暂无公开提交记录</p> : (
                    <div className={styles.activityList}>
                      {overview.recentSubmissions.map(item => <div className={styles.activityRow} key={item.id}><span>{ojPlatformDisplayName(item.platform)} · {item.problemId}</span><div className={styles.submissionMeta}><JudgeResultBadge result={item.result} /><time dateTime={item.submittedAt}>{formatDate(item.submittedAt)}</time></div></div>)}
                    </div>
                  )}
                </Card>
              </div>
              <Card title="Rating 变化">
                {overview.ratings.every(item => item.history.length === 0) ? <p className={styles.muted}>暂无 Rating 变化记录</p> : (
                  <div className={styles.activityList}>
                    {overview.ratings.flatMap(item => item.history.slice(0, 5).map(point => (
                      <div className={styles.activityRow} key={item.track + '-' + point.contestId + '-' + point.at}>
                        <span>{ratingLabel(item.track)} · {point.contestTitle}</span>
                        <span>{point.ratingBefore} → {point.ratingAfter} · {formatDate(point.at)}</span>
                      </div>
                    )))}
                  </div>
                )}
              </Card>
            </>
          )}
        </>
      )}
    </PageFrame>
  )
}
