'use client'

import { useEffect, useState } from 'react'
import type { TeamSummary } from '@oi-manager/contracts'
import { listTeams } from '@/features/team/api/teamApi'
import { createProblemListAssignment, preflightProblemListAssignment } from '@/features/problem-selection/api/problemListApi'
import { LoadError } from '@/components/ui/LoadError'
import { Checkbox, Input, Select } from '@/components/ui/FormControls'
import { FormDialog } from '@/components/ui/Dialogs'
import { FormField } from '@/components/ui/FormField'
import { useToast } from '@/components/ui/Toast'
import { publicErrorMessage } from '@/lib/humanErrors'
import type { SectionInfo } from './ProblemListDetailPage'
import unifiedStyles from './ProblemListDetailPage.unified.module.css'

export default function ProblemListAssignmentDialog({ listId, sections, onClose, onCreated }: {
  listId: string
  sections: SectionInfo[]
  onClose: () => void
  onCreated: (assignmentId: string) => void
}) {
  const [teams, setTeams] = useState<TeamSummary[]>([])
  const [teamsLoading, setTeamsLoading] = useState(true)
  const [teamsError, setTeamsError] = useState<string | null>(null)
  const [teamsReload, setTeamsReload] = useState(0)
  const [selectedTeamId, setSelectedTeamId] = useState('')
  const [title, setTitle] = useState('')
  const [startTime, setStartTime] = useState('')
  const [endTime, setEndTime] = useState('')
  const [selectedSections, setSelectedSections] = useState(() => sections.map(section => Number(section.id)))
  const [entryCategories, setEntryCategories] = useState<Record<string, 'REQUIRED' | 'OPTIONAL' | 'CHALLENGE'>>({})
  const selectedEntries = sections.filter(section => selectedSections.includes(Number(section.id))).flatMap(section => section.Entries)
  const [submitting, setSubmitting] = useState(false)
  const [preflightIssues, setPreflightIssues] = useState<string[]>([])
  const toast = useToast()

  useEffect(() => {
    let active = true
    setTeamsLoading(true)
    setTeamsError(null)
    void listTeams({ view: 'managed', pageSize: 100 }).then(result => {
      if (!active) return
      setTeams(result.data)
      setSelectedTeamId(current => result.data.some(team => String(team.id) === current) ? current : String(result.data[0]?.id || ''))
    }).catch(error => {
      if (!active) return
      setTeamsError(publicErrorMessage(error, '团队加载失败，请重试'))
      setTeams([])
      setSelectedTeamId('')
    }).finally(() => { if (active) setTeamsLoading(false) })
    return () => { active = false }
  }, [teamsReload])

  const handleSubmit = async () => {
    if (!selectedTeamId || !startTime || !endTime || !selectedEntries.length) {
      toast.warning('请填写完整信息')
      return
    }
    setSubmitting(true)
    setPreflightIssues([])
    try {
      const selection = { sectionIds: selectedSections, entryCategories: selectedEntries.map(entry => ({ entryId: entry.id, category: entryCategories[entry.id] || 'REQUIRED' as const })) }
      const preflight = await preflightProblemListAssignment(listId, selection)
      if (!preflight.ok) {
        setPreflightIssues([preflight.error.userMessage])
        return
      }
      if (!preflight.data.valid) {
        const issues = (preflight.data?.items || []).filter(item => item.status !== 'ready').map(item => `${item.problemCode} ${item.title}：${item.message}`)
        setPreflightIssues(issues.length ? issues : ['题单中没有可用于创建作业的题目'])
        return
      }
      const res = await createProblemListAssignment(listId, {
        ...selection,
        teamId: Number(selectedTeamId),
        title: title.trim() || undefined,
        startTime,
        endTime,
      })
      if (res.ok) {
        onCreated(String(res.data.assignmentId))
      } else {
        setPreflightIssues([res.error.userMessage])
      }
    } catch (error: unknown) {
      toast.error(publicErrorMessage(error, '创建失败'))
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <FormDialog isOpen={true} onClose={onClose} title="从题单创建作业草稿"
      description="创建后请在作业工作台确认名单、评分与发布规则。"
      size="lg" loading={submitting} onSubmit={() => void handleSubmit()} submitText="创建并配置"
      submitDisabled={!selectedEntries.length || !selectedTeamId || !startTime || !endTime}
      dirty={Boolean(title || startTime || endTime || Object.keys(entryCategories).length || selectedSections.length !== sections.length)}>
      <fieldset className={unifiedStyles.assignmentSelection} disabled={submitting}>
        {preflightIssues.length > 0 && <div role="alert" className={unifiedStyles.assignmentIssues}>发布前检查未通过：{preflightIssues.map(issue => <div key={issue}>{issue}</div>)}</div>}
        <h3>章节与完成要求</h3>
        <p>完成要求仅对本次作业生效，不影响原题单。</p>
        {sections.map(section => <div key={section.id} className={unifiedStyles.assignmentSection}>
          <Checkbox label={section.title} description={`${section.Entries.length} 道题`} checked={selectedSections.includes(Number(section.id))} onChange={event => {
            setPreflightIssues([])
            setSelectedSections(current => event.target.checked ? [...current, Number(section.id)] : current.filter(id => id !== Number(section.id)))
          }} />
          {selectedSections.includes(Number(section.id)) && section.Entries.map(entry => <div className={unifiedStyles.assignmentEntry} key={entry.id}>
            <span>{entry.alias || entry.Problem.problemId} · {entry.Problem.title}</span>
            <FormField label={`${entry.alias || entry.Problem.problemId} 的完成要求`}><Select value={entryCategories[entry.id] || 'REQUIRED'} onChange={event => {
              const category = event.target.value as 'REQUIRED' | 'OPTIONAL' | 'CHALLENGE'
              setEntryCategories(current => ({ ...current, [entry.id]: category })); setPreflightIssues([])
            }}><option value="REQUIRED">必做</option><option value="OPTIONAL">选做</option><option value="CHALLENGE">挑战</option></Select></FormField>
          </div>)}
        </div>)}
        <p role="status">已选 {selectedSections.length} 个章节、{selectedEntries.length} 道题</p>
        {teamsError && <LoadError compact title="团队暂时无法加载" message={teamsError} onRetry={() => setTeamsReload(current => current + 1)} />}
        <FormField label="目标团队" required hint={!teamsLoading && !teamsError && teams.length === 0 ? '暂无可管理的团队，请先创建团队或取得团队管理权限。' : undefined}>
          <Select value={selectedTeamId} disabled={teamsLoading || Boolean(teamsError)} aria-busy={teamsLoading} onChange={e => setSelectedTeamId(e.target.value)} className={unifiedStyles.u64}>
            <option value="">{teamsLoading ? '正在加载团队…' : '请选择团队'}</option>
            {teams.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
          </Select>
        </FormField>
        <FormField label="作业标题" hint="留空则使用题单标题">
          <Input type="text" value={title} onChange={e => setTitle(e.target.value)} />
        </FormField>
        <div className={unifiedStyles.u66}>
          <FormField label="开始时间" required>
            <Input type="datetime-local" value={startTime} onChange={e => setStartTime(e.target.value)} />
          </FormField>
          <FormField label="结束时间" required>
            <Input type="datetime-local" value={endTime} onChange={e => setEndTime(e.target.value)} />
          </FormField>
        </div>
      </fieldset>
    </FormDialog>
  )
}
