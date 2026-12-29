'use client'

import { formatProblemDifficulty, ProblemDifficultyLevels } from '@oi-manager/contracts'
import { FormField } from '@/components/ui/FormField'
import { Select } from '@/components/ui/FormControls'
import styles from './ProblemDifficultyFilters.module.css'

export const difficultyFilterKeys = ['difficultyMin', 'difficultyMax', 'difficultyPending'] as const
const canonical = (value: string | null) => ProblemDifficultyLevels.some(item => item.code === value) ? value || '' : ''

export function ProblemDifficultyFilters({ query, onChange, compact = false }: {
  query: string
  onChange: (changes: Record<string, string | null>) => void
  compact?: boolean
}) {
  const params = new URLSearchParams(query)
  const min = canonical(params.get('difficultyMin'))
  const max = canonical(params.get('difficultyMax'))
  const pending = params.get('difficultyPending') === 'true'
  const mode = pending ? 'pending' : min && min === max ? 'single' : min || max ? 'range' : 'all'
  const options = ProblemDifficultyLevels.map(item => <option key={item.code} value={item.code}>{formatProblemDifficulty(item.code)}</option>)
  return <div className={compact ? styles.compact : styles.filters} role="group" aria-label="难度筛选">
    <FormField label={compact ? '难度' : '难度范围'}><Select value={mode} onChange={event => {
      const next = event.target.value
      onChange({ difficultyPending: next === 'pending' ? 'true' : null, difficultyMin: next === 'single' ? min || 'D0' : next === 'range' ? 'D0' : null, difficultyMax: next === 'single' ? min || 'D0' : next === 'range' ? 'D14' : null, page: null })
    }}><option value="all">全部难度</option><option value="single">单档难度</option><option value="range">难度区间</option><option value="pending">待评定</option></Select></FormField>
    {(mode === 'single' || mode === 'range') && <div className={styles.bounds}>
      {mode === 'single' ? <FormField label="难度等级"><Select value={min} onChange={event => onChange({ difficultyMin: event.target.value, difficultyMax: event.target.value, difficultyPending: null, page: null })}>{options}</Select></FormField> : <>
        <FormField label="最低难度"><Select value={min} onChange={event => { const value = event.target.value; onChange({ difficultyMin: value || null, difficultyMax: max && value && Number(value.slice(1)) > Number(max.slice(1)) ? value : max || null, page: null }) }}><option value="">不限</option>{options}</Select></FormField>
        <FormField label="最高难度"><Select value={max} onChange={event => { const value = event.target.value; onChange({ difficultyMax: value || null, difficultyMin: min && value && Number(value.slice(1)) < Number(min.slice(1)) ? value : min || null, page: null }) }}><option value="">不限</option>{options}</Select></FormField>
      </>}
    </div>}
  </div>
}
