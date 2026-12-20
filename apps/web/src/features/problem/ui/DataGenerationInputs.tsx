'use client'

import { JudgeProgramProtocolConfigSchema } from '@oi-manager/contracts'
import { Plus, Trash2 } from 'lucide-react'
import { Input, Select, Textarea } from '@/components/ui/FormControls'
import { Button } from '@/components/ui/Button'
import { createClientUUID } from '@/lib/uuid'
import styles from './ProblemJudgeAssetsPanel.module.css'

export type GenerationInputRow = { key: string; name: string; seed: string; seedEnabled: boolean; args: string; argsEnabled: boolean; inputData: string; profile: string; params: Record<string, string | number | boolean> }
export function newGenerationInput(index: number): GenerationInputRow { return { key: createClientUUID(), name: `case-${index}`, seed: '', seedEnabled: false, args: '', argsEnabled: false, inputData: '', profile: '', params: {} } }

export function DataGenerationInputs({ mode, protocol, protocolConfig, rows, onChange }: { mode: 'input' | 'generator'; protocol?: string; protocolConfig?: unknown; rows: GenerationInputRow[]; onChange: (rows: GenerationInputRow[]) => void }) {
  const parsed = JudgeProgramProtocolConfigSchema.safeParse(protocolConfig)
  const config = parsed.success ? parsed.data : null
  const structured = protocol === 'oj.generator/v1'
  const update = (key: string, patch: Partial<GenerationInputRow>) => onChange(rows.map(row => row.key === key ? { ...row, ...patch } : row))
  return <div className={styles.preview}>
    {structured && !config && <p role="alert">无法读取生成程序的参数配置，请检查生成程序。</p>}
    {rows.map((row, index) => <fieldset key={row.key} className={styles.generationInput}><legend>测试点 {index + 1}</legend><div className={styles.formRow}><label>名称<Input value={row.name} maxLength={80} onChange={event => update(row.key, { name: event.target.value })} /></label>
      {mode === 'generator' && !structured && (row.seedEnabled
        ? <label>种子（可选）<Input value={row.seed} placeholder="留空则由系统生成" onChange={event => update(row.key, { seed: event.target.value })} /></label>
        : <Button className={styles.generationOptionalButton} variant="outline" onClick={() => update(row.key, { seedEnabled: true })}>添加种子</Button>)}
      {mode === 'generator' && structured && config && <label>数据类型<Select value={row.profile || config.profiles[0]?.id || ''} onChange={event => update(row.key, { profile: event.target.value, params: {} })}>{config.profiles.map(profile => <option key={profile.id} value={profile.id}>{profile.label}</option>)}</Select></label>}
      <Button variant="text" iconOnly aria-label={`删除测试点 ${index + 1}`} onClick={() => onChange(rows.filter(item => item.key !== row.key))}><Trash2 size={16} /></Button>
    </div>
    {mode === 'input' ? <label>输入数据<Textarea rows={5} value={row.inputData} onChange={event => update(row.key, { inputData: event.target.value })} /></label> : structured && config ? <div className={styles.formRow}>{Object.entries(config.parameterSchema).map(([key, rule]) => {
      const profile = config.profiles.find(item => item.id === (row.profile || config.profiles[0]?.id))
      const value = row.params[key] ?? profile?.params[key] ?? rule.default ?? (rule.type === 'boolean' ? false : '')
      const setValue = (next: string | number | boolean) => update(row.key, { params: { ...row.params, [key]: next } })
      return <label key={key}>{key}{rule.enum ? <Select value={String(value)} onChange={event => { const selected = rule.enum!.find(item => String(item) === event.target.value); if (selected !== undefined) setValue(selected) }}>{rule.enum.map(item => <option key={String(item)} value={String(item)}>{String(item)}</option>)}</Select> : rule.type === 'boolean' ? <Input type="checkbox" checked={value === true} onChange={event => setValue(event.target.checked)} /> : <Input type={rule.type === 'string' ? 'text' : 'number'} min={rule.minimum} max={rule.maximum} step={rule.type === 'integer' ? 1 : 'any'} value={String(value)} onChange={event => setValue(rule.type === 'string' || event.target.value === '' ? event.target.value : Number(event.target.value))} />}</label>
    })}</div> : (row.argsEnabled
      ? <label>程序参数（可选）<Input value={row.args} placeholder="不需要时留空" onChange={event => update(row.key, { args: event.target.value })} /></label>
      : <Button className={styles.generationOptionalButton} variant="outline" onClick={() => update(row.key, { argsEnabled: true })}>添加程序参数</Button>)}
    </fieldset>)}
    <Button variant="outline" icon={<Plus size={16} />} disabled={rows.length >= 50} onClick={() => onChange([...rows, newGenerationInput(rows.length + 1)])}>添加测试点</Button>
  </div>
}

export function generationCases(rows: GenerationInputRow[], mode: 'input' | 'generator', protocol?: string, protocolConfig?: unknown) {
  const parsed = JudgeProgramProtocolConfigSchema.safeParse(protocolConfig)
  return rows.map(row => {
    if (mode === 'input') return { name: row.name.trim(), inputData: row.inputData, args: [] }
    if (protocol === 'oj.generator/v1' && parsed.success) return { name: row.name.trim(), args: [], profile: row.profile || parsed.data.profiles[0]?.id, params: row.params }
    return { name: row.name.trim(), seed: row.seed || undefined, args: row.args.trim() ? row.args.trim().split(/\s+/) : [] }
  })
}
