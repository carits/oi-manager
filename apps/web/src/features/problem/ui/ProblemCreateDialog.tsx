'use client'

import { useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { createClientUUID } from '@/lib/uuid'
import { OJ_PLATFORMS } from '@/lib/oj-platforms'
import { FormDialog } from '@/components/ui/Dialogs'
import { Input, Select } from '@/components/ui/FormControls'
import { FormField } from '@/components/ui/FormField'
import { createProblem } from '../api/problemEditorApi'
import { problemManagementHref } from '../model/problemManagementRouting'
import { libraryTargetForWorkspace } from '../model/problemLibraries'
import styles from './ProblemList.module.css'

export function ProblemCreateDialog({ prefix, returnTo, onClose, replace }: {
  prefix: string; returnTo?: string | null; onClose: () => void; replace?: boolean
}) {
  const router = useRouter()
  const [title, setTitle] = useState('')
  const [platform, setPlatform] = useState('carits')
  const [number, setNumber] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const pending = useRef(false)
  const active = useRef(true)
  const requests = useRef(new Map<string, string>())
  useEffect(() => {
    active.current = true
    return () => { active.current = false }
  }, [])
  const automatic = platform === 'carits'
  const valid = Boolean(title.trim() && (automatic || number.trim()))
  async function submit() {
    if (!valid || pending.current) return
    pending.current = true
    setBusy(true)
    setError('')
    try {
      const fields = { title: title.trim(), platform, ...(automatic ? {} : { problemId: number.trim() }) }
      const key = JSON.stringify(fields)
      const draftRequestId = requests.current.get(key) || createClientUUID()
      requests.current.set(key, draftRequestId)
      const scope = libraryTargetForWorkspace(prefix).scope === 'platform' ? 'platform' : 'personal'
      const result = await createProblem({ ...fields, draftRequestId, targetLibrary: { scope }, status: 'draft' })
      if (!active.current) return
      if (result.ok && result.data.id) {
        const href = problemManagementHref(prefix, String(result.data.id), { newDraft: true, returnTo })
        if (replace) router.replace(href)
        else router.push(href)
        return
      }
      setError(result.ok ? '无法确认创建结果，请重试' : result.error.userMessage)
    } catch {
      if (active.current) setError('暂时无法确认创建结果，请重试')
    }
    pending.current = false
    setBusy(false)
  }
  return <FormDialog isOpen title="新建题目" onClose={() => { if (!pending.current) onClose() }}
    onSubmit={submit} submitText="创建题目" loading={busy} submitDisabled={!valid}>
    <div className={styles.createFields}>
      <FormField label="题目名称"><Input autoFocus value={title} disabled={busy} placeholder="请输入题目名称"
        onChange={event => setTitle(event.target.value)} /></FormField>
      <FormField label="来源平台"><Select value={platform} disabled={busy}
        onChange={event => { setPlatform(event.target.value); setNumber('') }}>
        {OJ_PLATFORMS.filter(item => item.value).map(item =>
          <option key={item.value} value={item.value}>{item.value === 'carits' ? 'Carits' : item.label}</option>)}
      </Select></FormField>
      <FormField label="题号"><Input value={automatic ? '自动分配' : number} disabled={automatic || busy}
        placeholder="请输入来源平台题号" onChange={event => setNumber(event.target.value)} /></FormField>
      {error && <p role="alert">{error}</p>}
    </div>
  </FormDialog>
}
