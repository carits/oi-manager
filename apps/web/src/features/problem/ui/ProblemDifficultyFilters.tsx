'use client'

import { formatProblemDifficulty, ProblemDifficultyLevels } from '@oi-manager/contracts'
import { FormField } from '@/components/ui/FormField'
import { Select } from '@/components/ui/FormControls'

export const difficultyFilterKeys = ['difficulty', 'difficultyMin', 'difficultyMax', 'difficultyPending'] as const
const levelCode = (value: string | null) => ProblemDifficultyLevels.find(item => item.code === value)?.code

export function ProblemDifficultyFilters({ query, onChange }: {
  query: string
  onChange: (changes: Record<string, string | null>) => void
}) {
  const params = new URLSearchParams(query)
  const exact = levelCode(params.get('difficulty'))
  const min = levelCode(params.get('difficultyMin'))
  const max = levelCode(params.get('difficultyMax'))
  const pending = params.get('difficultyPending') === 'true'
  // 旧链接仍按原区间查询，只在收起时回显，重新选择后改为单档。
  const range = !pending && !exact && min !== max
  const selected = pending ? 'pending' : range ? 'range' : exact ?? min ?? 'all'

  return <FormField label="难度">
    <Select value={selected} onChange={event => {
      const value = event.target.value
      onChange({
        difficulty: levelCode(value) ?? null,
        difficultyMin: null,
        difficultyMax: null,
        difficultyPending: value === 'pending' ? 'true' : null,
        page: null,
      })
    }}>
      <option value="all">全部难度</option>
      {range && <option value="range" hidden disabled>{min ?? 'D0'} 至 {max ?? 'D14'}</option>}
      {ProblemDifficultyLevels.map(({ code }) => <option key={code} value={code}>{formatProblemDifficulty(code)}</option>)}
      <option value="pending">待评定</option>
    </Select>
  </FormField>
}
