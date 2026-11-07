'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import type { EndpointData, ProblemTagContracts } from '@oi-manager/contracts'
import { Button } from '@/components/ui/Button'
import { Checkbox, Input } from '@/components/ui/FormControls'
import { useAuth } from '@/features/auth'
import { listProblemTagDictionary } from '../api/problemTagsApi'
import { tagDimensionLabel } from '../model/problemTagPresentation'
import styles from './ProblemTagFilters.module.css'

type DictionaryTag = EndpointData<typeof ProblemTagContracts.listTags>['items'][number]
const dimensions = ['K', 'S', 'T', 'P', 'Q', 'L'] as const
export const tagFilterKeys = dimensions.map(dimension => 'tag' + dimension)

export function ProblemTagFilters({ query, onChange }: { query: string; onChange: (changes: Record<string, string | null>) => void }) {
  const { sessionKey } = useAuth()
  const [open, setOpen] = useState(false)
  const [tags, setTags] = useState<DictionaryTag[] | null>(null)
  const [error, setError] = useState(false)
  const [search, setSearch] = useState('')
  const generation = useRef(0)
  const invalidateGeneration = useCallback(() => { generation.current++ }, [])
  const params = new URLSearchParams(query)
  const hasLearningContext = Boolean(params.get('tagProblemListId') || params.get('tagTrainingRoundId'))
  const selectedCount = tagFilterKeys.reduce((sum, key) => sum + (params.get(key)?.split(',').filter(Boolean).length || 0), 0)
  const load = useCallback(async () => {
    const request = ++generation.current
    setError(false)
    try {
      const all: DictionaryTag[] = []
      let page = 1
      for (;;) {
        const result = await listProblemTagDictionary('', page)
        if (generation.current !== request) return
        all.push(...result.items)
        if (all.length >= result.total || !result.items.length) break
        page++
      }
      setTags(all.filter(tag => tag.status === 'ACTIVE'))
    } catch { if (request === generation.current) setError(true) }
  }, [])
  useEffect(() => { setTags(null); return invalidateGeneration }, [sessionKey, invalidateGeneration])
  useEffect(() => { if (open) void load(); return invalidateGeneration }, [open, load, invalidateGeneration])
  const toggle = (dimension: string, id: number) => {
    const key = 'tag' + dimension
    const ids = new Set((params.get(key) || '').split(',').filter(Boolean))
    if (ids.has(String(id))) ids.delete(String(id)); else ids.add(String(id))
    onChange({ [key]: [...ids].join(',') || null, page: null })
  }
  return <details className={styles.filters} onToggle={event => setOpen(event.currentTarget.open)} open={open || undefined}>
    <summary>标签筛选{selectedCount > 0 && ` · ${selectedCount} 项`}</summary>
    <div className={styles.toolbar}>
      <label className={styles.search}>查找标签<Input value={search} onChange={event => setSearch(event.target.value)} placeholder="标签名称或定义" /></label>
      <Checkbox label="包含子标签" checked={params.get('includeDescendants') !== 'false'} onChange={event => onChange({ includeDescendants: event.target.checked ? null : 'false', page: null })} />
      <Button variant="ghost" disabled={!selectedCount} onClick={() => onChange({ ...Object.fromEntries(tagFilterKeys.map(key => [key, null])), page: null })}>清除标签条件</Button>
    </div>
    {error ? <div role="alert"><p>标签筛选暂时无法读取，原有题目仍可浏览。</p><Button variant="ghost" onClick={() => void load()}>重试读取标签</Button></div> : tags === null ? <p role="status">正在读取标签…</p> : <div className={styles.grid}>{dimensions.map(dimension => {
      const selected = (params.get('tag' + dimension) || '').split(',')
      const items = tags.filter(tag => tag.dimension === dimension && (!search || (tag.name + tag.definition).includes(search) || selected.includes(String(tag.id))))
      return <fieldset key={dimension}><legend>{tagDimensionLabel(dimension)}</legend><div className={styles.options}>{items.map(tag => <div key={tag.id} title={[tag.definition, '适用：' + tag.inclusionCriteria, '排除：' + tag.exclusionCriteria].join('\n')}>
        <Checkbox label={tag.name} checked={selected.includes(String(tag.id))} disabled={dimension === 'L' && !hasLearningContext} onChange={() => toggle(dimension, tag.id)} />
        {tag.parentId && <small>上级：{tags.find(parent => parent.id === tag.parentId)?.name || '上级标签'}</small>}
      </div>)}{dimension === 'L' && !hasLearningContext && <p>请从题单或训练阶段选择学习用途</p>}{!items.length && <p>暂无可选标签</p>}</div></fieldset>
    })}</div>}
  </details>
}
