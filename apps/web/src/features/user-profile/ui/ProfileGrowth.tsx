'use client'

import { useState } from 'react'
import type { PersonalProfileOverview } from '@oi-manager/contracts'
import { Select } from '@/components/ui/FormControls'
import { FormField } from '@/components/ui/FormField'
import { ratingTrackLabel } from '../model/personalHome'
import styles from './PersonalHomePage.module.css'

function ratingKey(item: PersonalProfileOverview['ratings'][number]) {
  return item.scope + '-' + (item.organizationId ?? 'global') + '-' + item.track
}
function ratingName(item: PersonalProfileOverview['ratings'][number]) {
  return ratingTrackLabel(item.track) + ' · ' + (item.scope === 'GLOBAL' ? '全局' : item.organizationName || '组织')
}
function shortDate(value: string) {
  return new Date(value).toLocaleDateString('zh-CN', { month: 'numeric', day: 'numeric' })
}

export function ProfileGrowth({ overview }: { overview: PersonalProfileOverview }) {
  const [selection, setSelection] = useState('')
  const selected = overview.ratings.find(item => ratingKey(item) === selection) || overview.ratings[0]
  const history = selected ? [...selected.history].reverse() : []
  const min = Math.min(...history.map(point => point.ratingAfter))
  const max = Math.max(...history.map(point => point.ratingAfter))
  const range = Math.max(1, max - min)
  const points = history.map((point, index) => (10 + index * 580 / Math.max(1, history.length - 1)) + ',' + (150 - (point.ratingAfter - min) / range * 130)).join(' ')
  const difficulties = overview.practice.difficultyDistribution
  const maxDifficulty = Math.max(1, ...difficulties.map(item => item.problemCount))
  const progressItems = [
    ['已通过题目', overview.practice.passedProblemCount],
    ['尝试题目', overview.practice.attemptedProblemCount],
    ['累计提交', overview.practice.submissionCount],
  ] as const
  return (
    <div className={styles.growth}>
      <section className={styles.panel} aria-labelledby="personal-learning-progress-heading">
        <div className={styles.sectionHeading}><div><h2 id="personal-learning-progress-heading">学习进展</h2><p>只根据已有练习记录展示，不把提交次数推断成掌握程度。</p></div></div>
        <dl className={styles.progressMetrics}>{progressItems.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value ?? '—'}</dd></div>)}</dl>
        {difficulties.length === 0 ? <p className={styles.muted}>完成带有难度信息的练习后，这里会补充难度分布。</p> : <p className={styles.muted}>已记录 {difficulties.reduce((sum, item) => sum + item.problemCount, 0)} 道题的难度信息；难度记录不等同于知识点掌握。</p>}
        <h3 className={styles.subheading}>练习过的知识点</h3>
        {overview.practice.knowledgeEvidence.length ? <ul className={styles.knowledgeList}>{overview.practice.knowledgeEvidence.map(item => <li key={item.name}><span>{item.name}</span><strong>{item.problemCount} 题有练习证据</strong></li>)}</ul> : <p className={styles.muted}>暂无已审核的知识点练习证据。</p>}
      </section>
      <section className={styles.panel} aria-labelledby="personal-rating-heading">
        <div className={styles.sectionHeading}>
          <div><h2 id="personal-rating-heading">Rating 与成长</h2><p>各赛道和范围独立记录，不合并为一个分数。</p></div>
          {overview.ratings.length > 1 && <div className={styles.trackPicker}><FormField label="赛道与范围">
            <Select value={selected ? ratingKey(selected) : ''} onChange={event => setSelection(event.target.value)}>
              {overview.ratings.map(item => <option key={ratingKey(item)} value={ratingKey(item)}>{ratingName(item)}</option>)}
            </Select>
          </FormField></div>}
        </div>
        {!selected ? <p className={styles.muted}>参加计分比赛后，这里会显示对应赛道的 Rating 和变化。</p> : <>
          <p className={styles.meta}>{ratingName(selected)}{selected.provisional ? ' · 暂定等级' : ''}</p>
          <dl className={styles.ratingMetrics}>
            <div><dt>当前 Rating</dt><dd>{selected.rating ?? '暂无记录'}</dd></div>
            <div><dt>历史最高</dt><dd>{selected.peakRating ?? '暂无记录'}</dd></div>
            <div><dt>计分比赛</dt><dd>{selected.ratedContestCount}<small> 场</small></dd></div>
          </dl>
          <h3 className={styles.subheading}>Rating 历史</h3>
          {history.length < 2 ? <p className={styles.muted}>至少两次计分记录后显示趋势，现有记录保留在下方。</p> : <figure className={styles.chart}>
            <div className={styles.chartBody}>
              <div className={styles.chartAxis} aria-hidden="true"><span>{max}</span><span>{min}</span></div>
              <svg viewBox="0 0 600 170" preserveAspectRatio="none" role="img" aria-label={ratingName(selected) + '，从 ' + history[0].ratingAfter + ' 变为 ' + history.at(-1)!.ratingAfter + '；逐场数值见下方记录'}>
                <line x1="0" y1="150" x2="600" y2="150" className={styles.chartBase} />
                <polyline points={points} fill="none" stroke="currentColor" strokeWidth="2" vectorEffect="non-scaling-stroke" />
              </svg>
            </div>
            <figcaption><span>{shortDate(history[0].at)}</span><span>{shortDate(history.at(-1)!.at)}</span></figcaption>
          </figure>}
          {selected.history.length > 0 && <ul className={styles.rows}>{selected.history.slice(0, 5).map(point => <li key={point.contestId + '-' + point.at} className={styles.ratingHistoryRow}>
            <span><strong>{point.contestTitle}</strong><time className={styles.meta} dateTime={point.at}>{shortDate(point.at)}</time></span>
            <span className={styles.historyScore}>{point.ratingBefore} → {point.ratingAfter}<small>{point.appliedDelta > 0 ? '+' : ''}{point.appliedDelta}</small></span>
          </li>)}</ul>}
        </>}
      </section>
      <div className={styles.growthColumns}>
        <section className={styles.panel} aria-labelledby="personal-difficulty-heading">
          <div className={styles.sectionHeading}><div><h2 id="personal-difficulty-heading">练习难度分布</h2><p>按已有题目难度记录统计。</p></div></div>
          {difficulties.length === 0 ? <p className={styles.muted}>暂无已记录难度的练习。</p> : <ul className={styles.difficultyList}>{difficulties.map(item => <li key={item.difficulty}>
            <span>{item.difficulty}</span><meter min={0} max={maxDifficulty} value={item.problemCount} aria-label={item.difficulty + '，' + item.problemCount + ' 题'} /><strong>{item.problemCount} 题</strong>
          </li>)}</ul>}
        </section>
        <section className={styles.panel} aria-labelledby="personal-rated-contests-heading">
          <div className={styles.sectionHeading}><h2 id="personal-rated-contests-heading">近期计分比赛</h2></div>
          {overview.recentContests.length === 0 ? <p className={styles.muted}>暂无公开计分比赛记录。</p> : <ul className={styles.rows}>{overview.recentContests.slice(0, 5).map(item => <li key={item.id + '-' + item.track} className={styles.ratingHistoryRow}>
            <span><strong>{item.title}</strong><span className={styles.meta}>{item.track ? ratingTrackLabel(item.track) : '未计分'}{item.endedAt ? ' · ' + shortDate(item.endedAt) : ''}</span></span>
            <span className={styles.historyScore}>{item.ratingDelta == null ? '未计分' : (item.ratingDelta > 0 ? '+' : '') + item.ratingDelta}</span>
          </li>)}</ul>}
        </section>
      </div>
    </div>
  )
}
