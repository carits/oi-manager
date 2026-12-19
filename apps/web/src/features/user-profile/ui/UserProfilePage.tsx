'use client'

import { useAuth } from '@/features/auth'
import { isGlobalAdministrator } from '@/lib/capabilities'
import { publicErrorMessage } from '@/lib/humanErrors'
import { useCallback, useEffect, useState } from 'react'
import { useParams, useRouter, useSearchParams } from 'next/navigation'
import { ArrowLeft, School } from 'lucide-react'
import type { PersonalProfileOverview, ProfileUserType, PublicUserProfile } from '@oi-manager/contracts'
import { getAssetUrl } from '@/lib/assets'
import { Badge } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import { JudgeResultBadge } from '@/components/ui/JudgeResultBadge'
import { LoadError } from '@/components/ui/LoadError'
import { PageFrame } from '@/components/ui/PageFrame'
import { PageHeader } from '@/components/ui/PageHeader'
import { PageLoadingFrame } from '@/components/ui/PageLoadingFrame'
import { ojPlatformDisplayName } from '@/lib/oj-platforms'
import { getPersonalProfileOverview, getPublicUserProfile } from '../api/userProfileApi'
import { profileActivityDays, ratingTrackLabel } from '../model/personalHome'
import styles from './UserProfilePage.module.css'

function formatDate(value: string) {
  return new Date(value).toLocaleDateString('zh-CN', { year: 'numeric', month: 'numeric', day: 'numeric' })
}

function shortDate(value: string) {
  return new Date(value).toLocaleDateString('zh-CN', { month: 'numeric', day: 'numeric' })
}

function activityLevel(count: number): '0' | '1' | '2' | '3' {
  if (count <= 0) return '0'
  if (count <= 2) return '1'
  if (count <= 5) return '2'
  return '3'
}

function RatingHistoryChart({ item }: { item: PersonalProfileOverview['ratings'][number] }) {
  const points = [...item.history].reverse()
  if (points.length < 2) return null
  const values = points.map(point => point.ratingAfter)
  const min = Math.min(...values)
  const max = Math.max(...values)
  const range = Math.max(max - min, 1)
  const polyline = points.map((point, index) => {
    const x = 10 + (index / (points.length - 1)) * 580
    const y = 148 - ((point.ratingAfter - min) / range) * 128
    return `${x},${y}`
  }).join(' ')
  return (
    <figure className={styles.ratingChart}>
      <div className={styles.ratingChartHeader}>
        <strong>{ratingTrackLabel(item.track)} · {item.scope === 'GLOBAL' ? '全局' : item.organizationName || '组织'}</strong>
        <span>{min}–{max}</span>
      </div>
      <div className={styles.chartBody}>
        <div className={styles.chartAxis} aria-hidden="true"><span>{max}</span><span>{min}</span></div>
        <svg viewBox="0 0 600 165" role="img" aria-label={ratingTrackLabel(item.track) + ' Rating 历史变化'} preserveAspectRatio="none">
          <line x1="0" y1="148" x2="600" y2="148" className={styles.chartBase} />
          <polyline points={polyline} fill="none" stroke="currentColor" strokeWidth="2" vectorEffect="non-scaling-stroke" />
        </svg>
      </div>
      <figcaption className={styles.chartCaption}>
        <span>{shortDate(points[0].at)}</span>
        <span>{shortDate(points[points.length - 1].at)}</span>
      </figcaption>
    </figure>
  )
}

export function UserProfilePage({ userType }: { userType: ProfileUserType }) {
  const router = useRouter()
  const params = useParams()
  const searchParams = useSearchParams()
  const id = params.id as string
  const rawOrganizationId = searchParams.get('organizationId')
  const organizationId = rawOrganizationId && /^[1-9]\d*$/.test(rawOrganizationId) ? rawOrganizationId : null
  const { user } = useAuth()
  const ownHome = !organizationId && userType === 'user' && String(user?.userId) === id && !isGlobalAdministrator(user?.accountRole)
  const [profile, setProfile] = useState<PublicUserProfile | null>(null)
  const [overview, setOverview] = useState<PersonalProfileOverview | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const effectiveUserType = profile?.userType ?? userType
  const roleLabel = effectiveUserType === 'student' ? '学生' : effectiveUserType === 'teacher' ? '教师' : '用户'

  const fetchProfile = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const [profileData, overviewData] = await Promise.all([
        getPublicUserProfile(id, userType, organizationId),
        getPersonalProfileOverview(id),
      ])
      setProfile(profileData)
      setOverview(overviewData)
    } catch (cause) {
      setError(publicErrorMessage(cause, '用户资料读取失败'))
    } finally {
      setLoading(false)
    }
  }, [id, organizationId, userType])

  useEffect(() => {
    if (ownHome) {
      router.replace('/personal')
      return
    }
    void fetchProfile()
  }, [fetchProfile, ownHome, router])

  if (ownHome) return <div className={styles.shell}><PageLoadingFrame title="个人主页" rows={4} /></div>
  if (loading) return <div className={styles.shell}><PageLoadingFrame title={roleLabel + '资料'} rows={7} /></div>

  const activityDays = overview ? profileActivityDays(overview.activity, overview.checkedAt) : []
  const activeDayCount = activityDays.filter(day => day.count > 0).length
  const difficulties = overview?.practice.difficultyDistribution ?? []
  const maxDifficulty = Math.max(1, ...difficulties.map(item => item.problemCount))
  const ratingCharts = overview ? overview.ratings.filter(item => item.history.length >= 2) : []
  const recentRatingChanges = overview
    ? overview.ratings
      .flatMap(item => item.history.map(point => ({ track: item.track, point })))
      .sort((left, right) => new Date(right.point.at).getTime() - new Date(left.point.at).getTime())
      .slice(0, 5)
    : []

  return (
    <div className={styles.shell}>
      <PageFrame className={styles.frame}>
        <PageHeader
          title={roleLabel + '资料'}
          breadcrumbs={[{ label: '用户资料' }, { label: profile?.name || profile?.username || roleLabel }]}
          actions={<Button variant="secondary" size="sm" icon={<ArrowLeft size={15} />} onClick={() => router.back()}>返回</Button>}
        />
        {error || !profile ? (
          <LoadError message={error || '用户资料不存在'} onRetry={fetchProfile} onBack={() => router.back()} />
        ) : (
          <>
            <section className={styles.hero} aria-label="用户基本信息">
              <div className={styles.identity}>
                {profile.avatar ? (
                  <img className={styles.avatar} src={getAssetUrl(profile.avatar)} alt={(profile.name || profile.username) + '的头像'} />
                ) : (
                  <div className={styles.initial} aria-hidden="true">{(profile.name || profile.username)?.charAt(0)?.toUpperCase() || '?'}</div>
                )}
                <div className={styles.identityMain}>
                  <div className={styles.nameRow}>
                    <h2 className={styles.name}>{profile.name || profile.username}</h2>
                    <Badge variant={effectiveUserType === 'student' ? 'success' : effectiveUserType === 'teacher' ? 'info' : 'neutral'}>{roleLabel}</Badge>
                  </div>
                  {(profile.name || profile.school) && (
                    <div className={styles.metaLine}>
                      {profile.name && <span className={styles.username}>{profile.username}</span>}
                      {profile.school && (
                        <span className={styles.school}>
                          <School aria-hidden="true" size={14} />
                          {profile.school.name}
                        </span>
                      )}
                    </div>
                  )}
                  <p className={profile.bio ? styles.bio : styles.bioEmpty}>
                    {profile.bio || '暂无个人简介'}
                  </p>
                </div>
              </div>
              {overview && (
                <dl className={styles.metrics} aria-label="练习统计">
                  <div><dt>通过题目</dt><dd>{overview.practice.passedProblemCount}</dd></div>
                  <div><dt>尝试题目</dt><dd>{overview.practice.attemptedProblemCount}</dd></div>
                  <div><dt>累计提交</dt><dd>{overview.practice.submissionCount}</dd></div>
                  <div><dt>近 12 周活跃天数</dt><dd>{activeDayCount}</dd></div>
                </dl>
              )}
            </section>

            {overview && (
              <div className={styles.columns}>
                <div className={styles.mainColumn}>
                  <section className={`${styles.panel} ${styles.activityPanel}`} aria-labelledby="profile-activity-heading">
                    <div className={styles.activityHeader}>
                      <div>
                        <h3 id="profile-activity-heading" className={styles.panelTitle}>学习活跃</h3>
                        <p className={styles.panelSub}>最近 12 周 · {activeDayCount} 天有提交</p>
                      </div>
                      <span className={styles.legend}><i aria-hidden="true" />有学习活动</span>
                    </div>
                    <div className={styles.heatmapWrap}>
                      <div className={styles.activityGrid} role="img" aria-label={`最近 12 周有 ${activeDayCount} 天提交活动`}>
                        {activityDays.map(item => (
                          <span
                            key={item.date}
                            className={styles.activityCell}
                            data-level={activityLevel(item.count)}
                            title={`${item.date}：${item.count > 0 ? `${item.count} 次提交` : '无学习活动'}`}
                          />
                        ))}
                      </div>
                      {activityDays.length > 0 && (
                        <div className={styles.activityCaption}>
                          <span>{activityDays[0].date.slice(5).replace('-', '/')}</span>
                          <span>今天</span>
                        </div>
                      )}
                    </div>
                  </section>

                  <section className={styles.panel} aria-labelledby="profile-rating-heading">
                    <div className={styles.panelHeader}>
                      <h3 id="profile-rating-heading" className={styles.panelTitle}>Rating 与成长</h3>
                    </div>
                    {overview.ratings.length === 0 ? (
                      <p className={styles.emptyText}>暂无 Rating 记录</p>
                    ) : (
                      <div className={styles.ratingBody}>
                        <div className={styles.ratingList}>
                          {overview.ratings.map(item => (
                            <div className={styles.ratingRow} key={item.scope + '-' + (item.organizationId || 'global') + '-' + item.track}>
                              <div className={styles.ratingTrack}>
                                <strong>{ratingTrackLabel(item.track)}</strong>
                                <span>{item.scope === 'GLOBAL' ? '全局' : item.organizationName || '组织'}</span>
                              </div>
                              <div className={styles.ratingValue}>
                                {item.rating ?? '—'}
                                {item.provisional && <small>暂定</small>}
                              </div>
                              <div className={styles.ratingMeta}>
                                最高 {item.peakRating ?? '—'} · {item.ratedContestCount} 场
                              </div>
                            </div>
                          ))}
                        </div>
                        {ratingCharts.length > 0 && (
                          <div className={styles.ratingCharts}>
                            {ratingCharts.map(item => (
                              <RatingHistoryChart key={item.scope + '-' + (item.organizationId || 'global') + '-' + item.track} item={item} />
                            ))}
                          </div>
                        )}
                        {recentRatingChanges.length > 0 && (
                          <div className={styles.subBlock}>
                            <h4 className={styles.subHeading}>近期 Rating 变化</h4>
                            <ul className={styles.list}>
                              {recentRatingChanges.map(({ track, point }) => (
                                <li className={styles.listRow} key={track + '-' + point.contestId + '-' + point.at}>
                                  <span className={styles.rowTitle}>{ratingTrackLabel(track)} · {point.contestTitle}</span>
                                  <span className={styles.rowMeta}>{point.ratingBefore} → {point.ratingAfter} · {shortDate(point.at)}</span>
                                </li>
                              ))}
                            </ul>
                          </div>
                        )}
                      </div>
                    )}
                  </section>

                  <section className={styles.panel} aria-labelledby="profile-submissions-heading">
                    <div className={styles.panelHeader}>
                      <h3 id="profile-submissions-heading" className={styles.panelTitle}>最近提交</h3>
                    </div>
                    {overview.recentSubmissions.length === 0 ? (
                      <p className={styles.emptyText}>暂无公开提交记录</p>
                    ) : (
                      <ul className={styles.list}>
                        {overview.recentSubmissions.map(item => (
                          <li className={styles.listRow} key={item.id}>
                            <span className={styles.rowTitle}>{ojPlatformDisplayName(item.platform)} · {item.problemId}</span>
                            <div className={styles.submissionMeta}>
                              <JudgeResultBadge result={item.result} />
                              <time dateTime={item.submittedAt}>{formatDate(item.submittedAt)}</time>
                            </div>
                          </li>
                        ))}
                      </ul>
                    )}
                  </section>
                </div>

                <aside className={styles.sideColumn} aria-label="练习与比赛概况">
                  <section className={styles.panel} aria-labelledby="profile-difficulty-heading">
                    <div className={styles.panelHeader}>
                      <h3 id="profile-difficulty-heading" className={styles.panelTitle}>练习难度分布</h3>
                    </div>
                    {difficulties.length === 0 ? (
                      <p className={styles.emptyText}>暂无已记录难度的练习</p>
                    ) : (
                      <ul className={styles.difficultyList}>
                        {difficulties.map(item => (
                          <li key={item.difficulty}>
                            <span>{item.difficulty}</span>
                            <meter min={0} max={maxDifficulty} value={item.problemCount} aria-label={`${item.difficulty}，${item.problemCount} 题`} />
                            <strong>{item.problemCount} 题</strong>
                          </li>
                        ))}
                      </ul>
                    )}
                  </section>

                  <section className={styles.panel} aria-labelledby="profile-contests-heading">
                    <div className={styles.panelHeader}>
                      <h3 id="profile-contests-heading" className={styles.panelTitle}>近期比赛</h3>
                    </div>
                    {overview.recentContests.length === 0 ? (
                      <p className={styles.emptyText}>暂无公开比赛记录</p>
                    ) : (
                      <ul className={styles.list}>
                        {overview.recentContests.map(item => (
                          <li className={styles.contestRow} key={item.id + '-' + (item.track || 'unknown')}>
                            <strong className={styles.rowTitle}>{item.title}</strong>
                            <span className={styles.rowMeta}>
                              {item.ratingDelta == null ? '未计分' : (item.ratingDelta > 0 ? '+' : '') + item.ratingDelta} · {item.endedAt ? formatDate(item.endedAt) : '进行中'}
                            </span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </section>
                </aside>
              </div>
            )}
          </>
        )}
      </PageFrame>
    </div>
  )
}
