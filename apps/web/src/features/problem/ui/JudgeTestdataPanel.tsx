'use client'

import { useEffect, useMemo, useRef, useState, type ChangeEvent, type RefObject } from 'react'
import { Download, FileText, Trash2 } from 'lucide-react'
import { inspectTestdataPairs } from '@oi-manager/contracts'
import { Button } from '@/components/ui/Button'
import { Input } from '@/components/ui/FormControls'
import { ConfirmDialog } from '@/components/ui/Dialogs'
import { useUnsavedChanges } from '@/components/navigation/UnsavedChangesProvider'
import { useToast } from '@/components/ui/Toast'
import { createClientUUID } from '@/lib/uuid'
import { TableBody, TableCell, TableHead, TableHeaderCell, TableRoot, TableRow } from '@/components/ui/TablePrimitives'
import { formatJudgeAssetSize, type TestCasePair, type TestdataFile } from '../model/judgeSettingsTypes'
import { applyProblemTestdataSelection } from '../api/problemFilesApi'
import { getProblemTestSetWriter, getProblemTestSetWriterByRequest, listProblemTestSetSlots } from '../api/problemJudgeSettingsApi'
import { downloadTestdataGuide, downloadTestdataTemplate } from './testdataTemplate'
import styles from './JudgeSettingsTab.unified.module.css'

type Props = {
  problemId: string
  stagedFiles: File[]
  stagedPairs: TestCasePair[]
  testdataFiles: TestdataFile[]
  testdataPairs: TestCasePair[]
  uploading: boolean
  uploadBlocked?: boolean
  deletingFile: string | null
  downloadingFile: string | null
  downloadingAll: boolean
  fileInputRef: RefObject<HTMLInputElement>
  sampleFileInputRef: RefObject<HTMLInputElement>
  onUpload: (event: ChangeEvent<HTMLInputElement>, kind?: 'official' | 'sample') => void
  onSampleUpload: (event: ChangeEvent<HTMLInputElement>) => void
  onDownloadAll: () => void
  onDownload: (file: TestdataFile) => void
  onDelete: (id: string, filename: string) => void
  onRefresh?: () => Promise<void>
  configurationRevision?: number
  filesLoaded?: boolean
}

export function JudgeTestdataPanel({ problemId, stagedFiles, testdataFiles, testdataPairs, uploading, uploadBlocked = false, deletingFile, downloadingFile, downloadingAll, fileInputRef, sampleFileInputRef, onUpload, onSampleUpload, onDownloadAll, onDownload, onDelete, onRefresh, configurationRevision = 0, filesLoaded = true }: Props) {
  const toast = useToast()
  const [selected, setSelected] = useState<string[]>([])
  const selectedRef = useRef(selected)
  selectedRef.current = selected
  const baseline = useRef('[]')
  const baseFence = useRef<number | null>(null)
  const slot = useRef<'STABLE' | 'EVOLVING'>('STABLE')
  const initialized = useRef(false)
  const [revision, setRevision] = useState(0)
  const [viewSlot, setViewSlot] = useState<'STABLE' | 'EVOLVING'>('STABLE')
  const [availableSlots, setAvailableSlots] = useState<Array<'STABLE' | 'EVOLVING'>>([])
  const [pendingView, setPendingView] = useState<'STABLE' | 'EVOLVING' | null>(null)
  const [reload, setReload] = useState(0)
  const [ready, setReady] = useState(false)
  const [loadError, setLoadError] = useState(false)
  const [applying, setApplying] = useState(false)
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [confirmReload, setConfirmReload] = useState(false)
  const [operation, setOperation] = useState<{ status: string; id?: string; message: string } | null>(null)
  const submittedSelection = useRef<string[]>([])
  const saveRequestId = useRef('')
  const detectedPairs = useMemo(() => inspectTestdataPairs((problemId ? testdataFiles.map(file => file.filename) : stagedFiles.map(file => file.name))), [problemId, testdataFiles, stagedFiles])
  const pairs = useMemo(() => {
    const sourceByKey = new Map(testdataPairs.map(pair => [`${pair.input}\0${pair.output}`, pair.source || 'official']))
    return { ...detectedPairs, pairs: detectedPairs.pairs.map(pair => ({ ...pair, source: sourceByKey.get(`${pair.input}\0${pair.output}`) || 'official' as const })) }
  }, [detectedPairs, testdataPairs])
  const samplePairs = useMemo(() => pairs.pairs.filter(pair => pair.source === 'sample'), [pairs])
  const evaluationPairs = useMemo(() => pairs.pairs.filter(pair => pair.source !== 'sample'), [pairs])
  const byName = useMemo(() => new Map(testdataFiles.map(file => [file.filename, file])), [testdataFiles])
  const pairKey = (pair: TestCasePair) => JSON.stringify([pair.input, pair.output])
  const dirty = JSON.stringify(selected) !== baseline.current
  useUnsavedChanges(`problem-testdata:${problemId}`, dirty, JSON.stringify(selected))

  useEffect(() => {
    let live = true
    if (!problemId) return
    listProblemTestSetSlots(problemId).then(state => {
      if (!live) return
      setAvailableSlots(state.slots.map(item => item.slot))
      const target = state.slots.find(item => item.slot === viewSlot)
      if (target) { if (!initialized.current) { slot.current = target.slot; baseFence.current = target.fencingToken }; setReady(target.mode === 'acm') } else setReady(false)
      setRevision(value => value + 1)
      setLoadError(false)
    }).catch(() => { if (live) { setLoadError(true); setReady(false) } })
    return () => { live = false }
  }, [problemId, configurationRevision, viewSlot, reload])
  useEffect(() => {
    if (!ready || !filesLoaded || initialized.current) return
    const initial = evaluationPairs.filter(pair => byName.get(pair.input)?.usedIn?.includes(slot.current) && byName.get(pair.output)?.usedIn?.includes(slot.current)).map(pairKey)
    setSelected(initial)
    baseline.current = JSON.stringify(initial)
    initialized.current = true
  }, [ready, filesLoaded, evaluationPairs, byName, revision])

  const recordApplied = async (selection: string[]) => {
    try {
      const state = await listProblemTestSetSlots(problemId)
      const currentFence = state.slots.find(item => item.slot === slot.current)?.fencingToken
      if (baseFence.current == null || currentFence !== baseFence.current + 1) { setReady(false); toast.error('本次更新已生效，但数据随后又有变化；当前选择保留，请核对后重新读取'); return }
      baseline.current = JSON.stringify(selection)
      baseFence.current = currentFence
      await onRefresh?.()
      setRevision(value => value + 1)
    } catch { setReady(false); setLoadError(true); toast.error('本次更新已生效，但最新状态读取失败，请重新读取') }
  }
  const apply = async () => {
    if (baseFence.current == null || !ready) return
    const snapshot = [...selected]
    const selectedPairs = snapshot.map(key => JSON.parse(key) as [string, string])
    const resolved = selectedPairs.map(([input, output]) => ({ inputFileId: byName.get(input)?.id, outputFileId: byName.get(output)?.id }))
    if (resolved.some(pair => !pair.inputFileId || !pair.outputFileId)) { toast.error('部分测试文件已不存在，当前选择已保留，请核对文件'); return }
    const requestId = createClientUUID()
    saveRequestId.current = requestId
    submittedSelection.current = snapshot
    setApplying(true)
    try {
      const result = await applyProblemTestdataSelection(problemId, { requestId, slot: slot.current, expectedFencingToken: baseFence.current, pairs: resolved as Array<{ inputFileId: string; outputFileId: string }> })
      if (!result.ok) {
        setOperation({ status: result.error.kind !== 'http' || result.error.status >= 500 ? 'unknown' : 'rejected', message: result.error.kind !== 'http' || result.error.status >= 500 ? '更新结果待确认，选择已保留，请核对更新记录，不要重复应用' : result.error.userMessage || '更新未生效，选择已保留' })
        return
      }
      submittedSelection.current = snapshot
      const writer = result.data
      const status = writer.status === 'SUCCEEDED' ? 'applied' : ['FAILED', 'CANCELLED'].includes(writer.status) ? 'rejected' : 'queued'
      setOperation({ status, id: writer.id, message: status === 'applied' ? '所选测试点已进入评测数据' : status === 'queued' ? '测试数据更新已排队，尚未生效' : '更新未生效，选择已保留' })
      if (status === 'applied') await recordApplied(snapshot)
      setConfirmOpen(false)
    } catch { setOperation({ status: 'unknown', message: '更新结果待确认，选择已保留，请核对更新记录，不要重复应用' }) }
    finally { setApplying(false) }
  }
  const checkOperation = async () => {
    if (!operation?.id && !saveRequestId.current) return
    try {
      const writer = operation?.id ? await getProblemTestSetWriter(problemId, operation.id) : await getProblemTestSetWriterByRequest(problemId, saveRequestId.current)
      if (!writer) { toast.error('尚未找到原更新记录，请稍后再核对'); return }
      if (writer.status === 'SUCCEEDED') { await recordApplied(submittedSelection.current); setOperation({ status: 'applied', id: writer.id, message: '测试数据更新已生效' }) }
      else if (['FAILED', 'CANCELLED'].includes(writer.status)) setOperation({ status: 'rejected', id: writer.id, message: '更新未生效，选择已保留，请核对数据后重试' })
      else setOperation(current => current && { ...current, message: '仍在等待安全更新，尚未生效' })
    } catch { toast.error('暂时无法核对原更新任务') }
  }

  const changeView = (value: 'STABLE' | 'EVOLVING') => {
    if (value === viewSlot) return
    initialized.current = false; setSelected([]); baseline.current = '[]'; setReady(false); setOperation(null); setViewSlot(value)
  }
  const reloadData = async () => {
    setReady(false)
    try { await onRefresh?.(); initialized.current = false; setReload(value => value + 1) }
    catch { setLoadError(true); toast.error('读取失败，当前选择仍保留') }
  }

  return <section aria-label="测试点与文件">
    {availableSlots.length > 1 && <div role="tablist" aria-label="数据用途">{availableSlots.map(value => <Button key={value} role="tab" variant={viewSlot === value ? 'primary' : 'ghost'} aria-selected={viewSlot === value} disabled={applying || operation?.status === 'queued' || operation?.status === 'unknown'} onClick={() => dirty ? setPendingView(value) : changeView(value)}>{value === 'STABLE' ? '正式数据' : '待采用数据'}</Button>)}</div>}
    <div className={styles.u51}>
      <div>评测数据 {evaluationPairs.length} 对 · 样例 {samplePairs.length} 对 · 文件 {problemId ? testdataFiles.length : stagedFiles.length} 个</div>
      <div className={styles.u53}>
        {problemId && testdataFiles.length > 0 && <Button variant="outline" icon={<Download size={16} />} onClick={onDownloadAll} disabled={downloadingAll}>下载数据包</Button>}
        <Button variant="outline" icon={<FileText size={16} />} onClick={() => downloadTestdataTemplate('sample')}>下载样例模板</Button>
        <Button variant="text" icon={<FileText size={16} />} onClick={downloadTestdataGuide}>格式说明</Button>
        <label className={styles.uploadButton} data-disabled={uploading || uploadBlocked}>{uploading ? '上传中…' : uploadBlocked ? '请处理待上传文件' : '上传评测数据'}<Input ref={fileInputRef} type="file" multiple onChange={event => onUpload(event, 'official')} accept=".in,.out,.ans,.txt,.yaml,.yml,.zip" className={styles.u49} disabled={uploading || uploadBlocked} /></label>
        <label className={styles.uploadButton} data-disabled={uploading || uploadBlocked || !problemId} title={!problemId ? '请先保存题目，再上传样例数据' : undefined}>{uploading ? '上传中…' : !problemId ? '保存后上传样例' : '上传样例数据'}<Input ref={sampleFileInputRef} type="file" multiple onChange={onSampleUpload} accept=".in,.out,.ans,.txt,.zip" className={styles.u49} disabled={uploading || uploadBlocked || !problemId} /></label>
        {problemId && <Button variant="outline" disabled={applying || operation?.status === 'queued' || operation?.status === 'unknown'} onClick={() => { if (dirty) setConfirmReload(true); else void reloadData() }}>重新读取</Button>}
        {problemId && <Button variant="primary" disabled={!ready || !filesLoaded || !dirty || applying || operation?.status === 'queued' || operation?.status === 'unknown'} onClick={() => setConfirmOpen(true)}>应用所选测试点</Button>}
      </div>
    </div>
    {loadError && <p role="alert">无法读取当前数据使用情况，不允许应用。<Button variant="outline" onClick={() => { if (dirty) setConfirmReload(true); else void reloadData() }}>重新读取</Button></p>}
    {!ready && !loadError && problemId && <p>请先在评测配置中应用 ACM 通过制，再安排测试点。</p>}
    {operation && <div role="status">{operation.message}{(operation.id || saveRequestId.current) && ['queued', 'unknown'].includes(operation.status) && <Button variant="outline" size="sm" onClick={checkOperation}>查看更新状态</Button>}</div>}
    <details className={styles.templateGuide}>
      <summary>第一次上传？先看这里</summary>
      <div className={styles.templateGuideBody}>
        <p><strong>每个测试点都是一对同名文件：</strong><code>sample-1.in</code> + <code>sample-1.out</code>（答案也可以使用 <code>.ans</code>）。</p>
        <p>样例上传到“样例数据”，会参与评测并展示运行结果，但不计入正式成绩；普通数据上传到“评测数据”，勾选后再应用到当前评测版本。</p>
        <p className={styles.templateWarning}>下载的模板只包含占位文字，上传前请替换为真实输入和对应答案。</p>
        <Button variant="outline" size="sm" icon={<FileText size={16} />} onClick={() => downloadTestdataTemplate('sample')}>下载样例文件模板</Button>
      </div>
    </details>
    {pairs.issues.map(issue => <p role="alert" key={issue.key}>{issue.filenames.join('、')}：{issue.kind === 'ambiguous' ? '存在多个输入或答案，不能自动选择，请处理同名文件' : issue.kind === 'missing_input' ? '缺少输入文件' : '缺少答案文件'}</p>)}
    <div className={styles.u58}>
      <div className={styles.samplePanel} aria-label="样例数据">
        <div className={styles.samplePanelHeader}><div><strong>样例数据</strong><span>会参与评测，仅用于反馈，不计入成绩</span></div><span>{samplePairs.length} 对</span></div>
        {samplePairs.length ? <TableRoot className={styles.u59}><TableHead><TableRow><TableHeaderCell>样例</TableHeaderCell><TableHeaderCell>输入 / 答案</TableHeaderCell><TableHeaderCell>评测规则</TableHeaderCell><TableHeaderCell>操作</TableHeaderCell></TableRow></TableHead><TableBody>
          {samplePairs.map((pair, index) => {
            const input = byName.get(pair.input); const output = byName.get(pair.output)
            return <TableRow key={pairKey(pair)}><TableCell>样例 {index + 1}</TableCell><TableCell>{pair.input}<br />{pair.output}</TableCell><TableCell>参与评测 · 不计分</TableCell><TableCell>{input && <Button variant="text" iconOnly aria-label={`下载 ${pair.input}`} onClick={() => onDownload(input)}><Download size={16} /></Button>}{output && <Button variant="text" iconOnly aria-label={`下载 ${pair.output}`} onClick={() => onDownload(output)}><Download size={16} /></Button>}</TableCell></TableRow>
          })}
        </TableBody></TableRoot> : <p className={styles.sampleEmpty}>还没有样例。上传同名的 `.in` 和 `.out/.ans` 文件后，会在这里显示为样例 1、样例 2……</p>}
      </div>
      <div className={styles.evaluationPanel} aria-label="评测数据">
        <div className={styles.samplePanelHeader}><div><strong>评测数据</strong><span>勾选后应用到当前评测版本</span></div><span>{evaluationPairs.length} 对</span></div>
        <TableRoot className={styles.u59}><TableHead><TableRow><TableHeaderCell>选择</TableHeaderCell><TableHeaderCell>输入 / 答案</TableHeaderCell><TableHeaderCell>来源</TableHeaderCell><TableHeaderCell>使用情况</TableHeaderCell><TableHeaderCell>保护</TableHeaderCell><TableHeaderCell>操作</TableHeaderCell></TableRow></TableHead><TableBody>
      {evaluationPairs.map(pair => {
        const input = byName.get(pair.input)
        const output = byName.get(pair.output)
        const uses = (input?.usedIn || []).filter(value => output?.usedIn?.includes(value))
        const protectedPoint = Boolean(input?.isProtected || output?.isProtected)
        const key = pairKey(pair)
        return <TableRow key={key}><TableCell><Input type="checkbox" aria-label={`选择 ${pair.input}`} checked={selected.includes(key)} disabled={!ready || (protectedPoint && uses.includes(slot.current))} onChange={event => setSelected(current => event.target.checked ? [...current, key] : current.filter(item => item !== key))} /></TableCell><TableCell>{pair.input}<br />{pair.output}</TableCell><TableCell>{input?.source === 'hack' ? '贡献数据' : '上传数据'}</TableCell><TableCell>{uses.length ? uses.map(value => value === 'STABLE' ? '正式数据' : '演进数据').join('、') : '已上传，未加入评测'}{input?.hasPreviousVersionInUse || output?.hasPreviousVersionInUse ? ' · 同名旧文件仍在使用' : ''}</TableCell><TableCell>{protectedPoint ? '保护中' : ''}</TableCell><TableCell>{input && <Button variant="text" iconOnly aria-label={`下载 ${pair.input}`} onClick={() => onDownload(input)}><Download size={16} /></Button>}{output && <Button variant="text" iconOnly aria-label={`下载 ${pair.output}`} onClick={() => onDownload(output)}><Download size={16} /></Button>}</TableCell></TableRow>
      })}
    </TableBody></TableRoot></div>
    {!evaluationPairs.length && <p className={styles.u45}>暂无完整评测数据</p>}
    </div>
    <details><summary>原始文件（{problemId ? testdataFiles.length : stagedFiles.length}）</summary><div className={styles.u58}><TableRoot className={styles.u59}><TableHead><TableRow><TableHeaderCell>文件名</TableHeaderCell><TableHeaderCell>大小</TableHeaderCell><TableHeaderCell>操作</TableHeaderCell></TableRow></TableHead><TableBody>{problemId ? testdataFiles.map(file => <TableRow key={file.id}><TableCell>{file.filename}</TableCell><TableCell>{formatJudgeAssetSize(file.size)}</TableCell><TableCell><Button variant="text" iconOnly aria-label={`下载 ${file.filename}`} disabled={downloadingFile === file.id} onClick={() => onDownload(file)}><Download size={16} /></Button><Button variant="text" iconOnly aria-label={`删除 ${file.filename}`} title={file.usedIn?.length || file.isProtected || file.hasPreviousVersionInUse ? '当前使用或受保护的文件不能删除' : '删除文件'} disabled={deletingFile === file.id || Boolean(file.usedIn?.length || file.isProtected || file.hasPreviousVersionInUse)} onClick={() => onDelete(file.id, file.filename)}><Trash2 size={16} /></Button></TableCell></TableRow>) : stagedFiles.map(file => <TableRow key={file.name}><TableCell>{file.name}</TableCell><TableCell>{formatJudgeAssetSize(file.size)}</TableCell><TableCell><Button variant="text" iconOnly aria-label={`删除 ${file.name}`} onClick={() => onDelete('', file.name)}><Trash2 size={16} /></Button></TableCell></TableRow>)}</TableBody></TableRoot></div></details>
    <ConfirmDialog isOpen={confirmReload} onClose={() => setConfirmReload(false)} onConfirm={() => { setConfirmReload(false); void reloadData() }} title="放弃尚未应用的选择？" message="重新读取会使用当前数据安排，未应用的选择将被放弃。" confirmText="重新读取" danger />
    <ConfirmDialog isOpen={pendingView !== null} onClose={() => setPendingView(null)} onConfirm={() => { if (pendingView) changeView(pendingView); setPendingView(null) }} title="放弃当前测试点选择？" message="切换用途会放弃尚未应用的选择，读取目标数据的当前安排。" confirmText="切换用途" danger />
    <ConfirmDialog isOpen={confirmOpen} onClose={() => setConfirmOpen(false)} onConfirm={apply} loading={applying} title="应用测试点安排？" message={`将 ${selected.length} 个测试点用于${slot.current === 'EVOLVING' ? '演进' : '正式'}评测数据。历史结果不会重判；数据正在使用时将排队等待。`} confirmText="确认应用" />
  </section>
}
