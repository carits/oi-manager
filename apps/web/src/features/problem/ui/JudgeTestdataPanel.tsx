'use client'

import { useEffect, useMemo, useRef, useState, type ChangeEvent, type RefObject } from 'react'
import { Download } from 'lucide-react'
import { inspectTestdataPairs } from '@oi-manager/contracts'
import { Button } from '@/components/ui/Button'
import { Input } from '@/components/ui/FormControls'
import { ConfirmDialog } from '@/components/ui/Dialogs'
import { useUnsavedChanges } from '@/components/navigation/UnsavedChangesProvider'
import { useToast } from '@/components/ui/Toast'
import { filenameFromContentDisposition, saveBlobDownload } from '@/lib/download'
import { createClientUUID } from '@/lib/uuid'
import { TableBody, TableCell, TableHead, TableHeaderCell, TableRoot, TableRow } from '@/components/ui/TablePrimitives'
import type { TestCasePair, TestdataFile } from '../model/judgeSettingsTypes'
import { applyProblemTestdataSelection, downloadProblemTestdataBatch } from '../api/problemFilesApi'
import { getProblemTestSetWriter, getProblemTestSetWriterByRequest, listProblemTestSetSlots } from '../api/problemJudgeSettingsApi'
import styles from './JudgeSettingsTab.unified.module.css'

type Props = {
  problemId: string
  stagedFiles: File[]
  testdataFiles: TestdataFile[]
  testdataPairs: TestCasePair[]
  uploading: boolean
  uploadBlocked?: boolean
  downloadingFile: string | null
  downloadingAll: boolean
  fileInputRef: RefObject<HTMLInputElement>
  sampleFileInputRef: RefObject<HTMLInputElement>
  onUpload: (event: ChangeEvent<HTMLInputElement>, kind?: 'official' | 'sample') => void
  onSampleUpload: (event: ChangeEvent<HTMLInputElement>) => void
  onDownloadAll: () => void
  onDownload: (file: TestdataFile) => void
  onRefresh?: () => Promise<void>
  configurationRevision?: number
  filesLoaded?: boolean
}

export function JudgeTestdataPanel({ problemId, stagedFiles, testdataFiles, testdataPairs, uploading, uploadBlocked = false, downloadingFile, downloadingAll, fileInputRef, sampleFileInputRef, onUpload, onSampleUpload, onDownloadAll, onDownload, onRefresh, configurationRevision = 0, filesLoaded = true }: Props) {
  const toast = useToast()
  const [selected, setSelected] = useState<string[]>([])
  const selectedRef = useRef(selected)
  selectedRef.current = selected
  const baseline = useRef('[]')
  const baseFence = useRef<number | null>(null)
  const slot = useRef<'STABLE' | 'EVOLVING'>('STABLE')
  const initialized = useRef(false)
  const [revision, setRevision] = useState(0)
  const [reload, setReload] = useState(0)
  const [ready, setReady] = useState(false)
  const [loadError, setLoadError] = useState(false)
  const [applying, setApplying] = useState(false)
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [confirmReload, setConfirmReload] = useState(false)
  const [operation, setOperation] = useState<{ status: string; id?: string; message: string } | null>(null)
  const [selectedSampleKeys, setSelectedSampleKeys] = useState<string[]>([])
  const [batchDownloading, setBatchDownloading] = useState<'samples' | 'evaluation' | null>(null)
  const submittedSelection = useRef<string[]>([])
  const saveRequestId = useRef('')
  const detectedPairs = useMemo(() => inspectTestdataPairs((problemId ? testdataFiles.map(file => file.filename) : stagedFiles.map(file => file.name))), [problemId, testdataFiles, stagedFiles])
  const pairs = useMemo(() => {
    const pairByKey = new Map(testdataPairs.map(pair => [`${pair.input}\0${pair.output}`, pair]))
    return {
      ...detectedPairs,
      pairs: detectedPairs.pairs.map(pair => {
        const matched = pairByKey.get(`${pair.input}\0${pair.output}`)
        return { ...pair, source: matched?.source || 'official' as const, contributor: matched?.contributor ?? null }
      }),
    }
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
      // The ordinary import flow always targets the formal dataset.  The
      // optional training-enhancement slot is maintained in the advanced
      // graph workspace and must not silently become a second import target.
      const target = state.slots.find(item => item.slot === 'STABLE')
      if (target) { if (!initialized.current) { slot.current = target.slot; baseFence.current = target.fencingToken }; setReady(target.mode === 'acm') } else setReady(false)
      setRevision(value => value + 1)
      setLoadError(false)
    }).catch(() => { if (live) { setLoadError(true); setReady(false) } })
    return () => { live = false }
  }, [problemId, configurationRevision, reload])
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

  const reloadData = async () => {
    setReady(false)
    try { await onRefresh?.(); initialized.current = false; setReload(value => value + 1) }
    catch { setLoadError(true); toast.error('读取失败，当前选择仍保留') }
  }

  const downloadPairsBatch = async (targetPairs: TestCasePair[], scope: 'samples' | 'evaluation') => {
    if (!problemId || !targetPairs.length || batchDownloading) return
    const fileIds = [...new Set(targetPairs.flatMap(pair => [byName.get(pair.input)?.id, byName.get(pair.output)?.id]).filter((id): id is string => Boolean(id)))]
    if (!fileIds.length) { toast.error('所选测试数据暂不可下载，请重新读取'); return }
    setBatchDownloading(scope)
    try {
      const result = await downloadProblemTestdataBatch(problemId, fileIds, scope)
      const fallback = `${problemId}-testdata-${scope}.zip`
      saveBlobDownload(result.blob, filenameFromContentDisposition(result.contentDisposition, fallback))
    } catch { toast.error('批量下载失败') }
    finally { setBatchDownloading(null) }
  }

  const samplePairKeys = useMemo(() => samplePairs.map(pairKey), [samplePairs])
  const activeSampleKeys = useMemo(() => selectedSampleKeys.filter(key => samplePairKeys.includes(key)), [selectedSampleKeys, samplePairKeys])
  const allSamplesSelected = samplePairKeys.length > 0 && activeSampleKeys.length === samplePairKeys.length
  const toggleAllSamples = (checked: boolean) => setSelectedSampleKeys(checked ? samplePairKeys : [])

  const evalPairKeys = useMemo(() => evaluationPairs.map(pairKey), [evaluationPairs])
  const allEvalSelected = evalPairKeys.length > 0 && evalPairKeys.every(key => selected.includes(key))
  const toggleAllEval = (checked: boolean) => {
    if (checked) {
      setSelected(evalPairKeys)
      return
    }
    const locked = evaluationPairs
      .filter(pair => {
        const input = byName.get(pair.input); const output = byName.get(pair.output)
        const uses = (input?.usedIn || []).filter(value => output?.usedIn?.includes(value))
        return Boolean(input?.isProtected || output?.isProtected) && uses.includes(slot.current)
      })
      .map(pairKey)
    setSelected(locked)
  }

  const fmtSize = (size?: number) => size == null ? '' : size < 1024 ? `${size} B` : size < 1024 * 1024 ? `${(size / 1024).toFixed(1)} KB` : `${(size / (1024 * 1024)).toFixed(1)} MB`

  return <section aria-label="测试点与样例">
    {/* The ordinary flow always targets the current formal dataset.  The
        training enhancement slot remains available to the training-specific
        maintenance UI, but is intentionally not exposed as a storage choice
        here. */}
    <div className={styles.u51}>
      <div>评测数据 {evaluationPairs.length} 对 · 样例 {samplePairs.length} 对</div>
      <div className={styles.u53}>
        {problemId && testdataFiles.length > 0 && <Button variant="outline" icon={<Download size={16} />} onClick={onDownloadAll} disabled={downloadingAll}>下载数据包</Button>}
        <label className={styles.uploadButton} data-disabled={uploading || uploadBlocked}>{uploading ? '上传中…' : uploadBlocked ? '请处理待上传文件' : '上传评测数据'}<Input ref={fileInputRef} type="file" multiple onChange={event => onUpload(event, 'official')} accept=".in,.out,.ans,.txt,.yaml,.yml,.zip" className={styles.u49} disabled={uploading || uploadBlocked} /></label>
        <label className={styles.uploadButton} data-disabled={uploading || uploadBlocked || !problemId} title={!problemId ? '请先保存题目，再上传样例数据' : undefined}>{uploading ? '上传中…' : !problemId ? '保存后上传样例' : '上传样例数据'}<Input ref={sampleFileInputRef} type="file" multiple onChange={onSampleUpload} accept=".in,.out,.ans,.txt,.zip" className={styles.u49} disabled={uploading || uploadBlocked || !problemId} /></label>
        {problemId && <Button variant="outline" disabled={applying || operation?.status === 'queued' || operation?.status === 'unknown'} onClick={() => { if (dirty) setConfirmReload(true); else void reloadData() }}>重新读取</Button>}
      </div>
    </div>
    {loadError && <p role="alert">无法读取当前数据使用情况，不允许应用。<Button variant="outline" onClick={() => { if (dirty) setConfirmReload(true); else void reloadData() }}>重新读取</Button></p>}
    {!ready && !loadError && problemId && <p>请先在评测配置中应用 ACM 通过制，再安排测试点。</p>}
    {operation && <div role="status">{operation.message}{(operation.id || saveRequestId.current) && ['queued', 'unknown'].includes(operation.status) && <Button variant="outline" size="sm" onClick={checkOperation}>查看更新状态</Button>}</div>}
    {pairs.issues.map(issue => <p role="alert" key={issue.key}>{issue.filenames.join('、')}：{issue.kind === 'ambiguous' ? '存在多个输入或输出，无法自动配对' : issue.kind === 'missing_input' ? '缺少输入文件' : '缺少输出文件'}</p>)}
    <div className={styles.testdataStack}>
      <div className={styles.samplePanel} aria-label="样例数据">
        <div className={styles.samplePanelHeader}>
          <div><strong>样例数据</strong><span>会参与评测，仅用于反馈，不计入成绩</span></div>
          <div className={styles.u53}>
            <span className={styles.countBadge}>{samplePairs.length} 对</span>
            {problemId && samplePairs.length > 0 && (
              <Button
                variant="outline"
                size="sm"
                icon={<Download size={14} />}
                disabled={batchDownloading !== null}
                onClick={() => void downloadPairsBatch(activeSampleKeys.length ? samplePairs.filter(pair => activeSampleKeys.includes(pairKey(pair))) : samplePairs, 'samples')}
              >
                {batchDownloading === 'samples' ? '打包中…' : activeSampleKeys.length ? `批量下载 (${activeSampleKeys.length})` : '批量下载'}
              </Button>
            )}
          </div>
        </div>
        {samplePairs.length ? <TableRoot className={styles.testdataTable}>
          <TableHead>
            <TableRow>
              <TableHeaderCell className={styles.colSelect}>
                <Input type="checkbox" aria-label="全选样例数据" checked={allSamplesSelected} onChange={event => toggleAllSamples(event.target.checked)} />
              </TableHeaderCell>
              <TableHeaderCell className={styles.colIndex}>样例</TableHeaderCell>
              <TableHeaderCell>输入 / 输出</TableHeaderCell>
              <TableHeaderCell className={styles.colContributor}>贡献者</TableHeaderCell>
              <TableHeaderCell className={styles.colActions}>操作</TableHeaderCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {samplePairs.map((pair, index) => {
              const input = byName.get(pair.input); const output = byName.get(pair.output)
              const contributorName = pair.contributor?.username || input?.contributor?.username || output?.contributor?.username || ''
              const key = pairKey(pair)
              return <TableRow key={key}>
                <TableCell className={styles.colSelect}>
                  <Input type="checkbox" aria-label={`选择样例 ${index + 1}`} checked={activeSampleKeys.includes(key)} onChange={event => setSelectedSampleKeys(current => event.target.checked ? [...new Set([...current, key])] : current.filter(item => item !== key))} />
                </TableCell>
                <TableCell className={styles.colIndex}>样例 {index + 1}</TableCell>
                <TableCell>
                  <span className={styles.filePair}>
                    <span className={styles.fileChip}>{pair.input}{input && <span className={styles.fileSize}>{fmtSize(input.size)}</span>}</span>
                    <span className={styles.fileArrow} aria-hidden="true">→</span>
                    <span className={styles.fileChip}>{pair.output}{output && <span className={styles.fileSize}>{fmtSize(output.size)}</span>}</span>
                  </span>
                </TableCell>
                <TableCell className={styles.colContributor}>{contributorName ? <span className={styles.contributorTag}>{contributorName}</span> : <span className={styles.contributorEmpty}>—</span>}</TableCell>
                <TableCell className={styles.colActions}>
                  <div className={styles.actionGroup}>
                    {input && <Button variant="ghost" size="sm" icon={<Download size={14} />} aria-label={`下载 ${pair.input}`} disabled={downloadingFile === input.id} onClick={() => onDownload(input)}>输入</Button>}
                    {output && <Button variant="ghost" size="sm" icon={<Download size={14} />} aria-label={`下载 ${pair.output}`} disabled={downloadingFile === output.id} onClick={() => onDownload(output)}>输出</Button>}
                  </div>
                </TableCell>
              </TableRow>
            })}
          </TableBody>
        </TableRoot> : <p className={styles.sampleEmpty}>还没有样例。上传同名的 `.in` 和 `.out/.ans` 文件后，会在这里显示为样例 1、样例 2……</p>}
      </div>

      <div className={styles.evaluationPanel} aria-label="评测数据">
        <div className={styles.samplePanelHeader}>
          <div><strong>评测数据</strong><span>调整后需要明确确认，历史结果不会重判</span></div>
          <div className={styles.u53}>
            <span className={styles.countBadge}>{evaluationPairs.length} 对</span>
            {problemId && evaluationPairs.length > 0 && (
              <Button
                variant="outline"
                size="sm"
                icon={<Download size={14} />}
                disabled={batchDownloading !== null || selected.length === 0}
                onClick={() => void downloadPairsBatch(evaluationPairs.filter(pair => selected.includes(pairKey(pair))), 'evaluation')}
              >
                {batchDownloading === 'evaluation' ? '打包中…' : `批量下载 (${selected.length})`}
              </Button>
            )}
            {problemId && <Button variant="primary" size="sm" disabled={!ready || !filesLoaded || !dirty || applying || operation?.status === 'queued' || operation?.status === 'unknown'} onClick={() => setConfirmOpen(true)}>确认更新</Button>}
          </div>
        </div>
        {evaluationPairs.length ? <TableRoot className={styles.testdataTable}>
          <TableHead>
            <TableRow>
              <TableHeaderCell className={styles.colSelect}>
                <Input type="checkbox" aria-label="全选评测数据" checked={allEvalSelected} disabled={!ready} onChange={event => toggleAllEval(event.target.checked)} />
              </TableHeaderCell>
              <TableHeaderCell className={styles.colIndex}>测试点</TableHeaderCell>
              <TableHeaderCell>输入 / 输出</TableHeaderCell>
              <TableHeaderCell className={styles.colContributor}>贡献者</TableHeaderCell>
              <TableHeaderCell className={styles.colActions}>操作</TableHeaderCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {evaluationPairs.map((pair, index) => {
              const input = byName.get(pair.input)
              const output = byName.get(pair.output)
              const contributorName = pair.contributor?.username || input?.contributor?.username || output?.contributor?.username || ''
              const uses = (input?.usedIn || []).filter(value => output?.usedIn?.includes(value))
              const protectedPoint = Boolean(input?.isProtected || output?.isProtected)
              const key = pairKey(pair)
              return <TableRow key={key}>
                <TableCell className={styles.colSelect}>
                  <Input type="checkbox" aria-label={`选择 ${pair.input}`} title={protectedPoint && uses.includes(slot.current) ? '该测试点受保护，不可取消' : undefined} checked={selected.includes(key)} disabled={!ready || (protectedPoint && uses.includes(slot.current))} onChange={event => setSelected(current => event.target.checked ? [...current, key] : current.filter(item => item !== key))} />
                </TableCell>
                <TableCell className={styles.colIndex}>#{index + 1}</TableCell>
                <TableCell>
                  <span className={styles.filePair}>
                    <span className={styles.fileChip}>{pair.input}{input && <span className={styles.fileSize}>{fmtSize(input.size)}</span>}</span>
                    <span className={styles.fileArrow} aria-hidden="true">→</span>
                    <span className={styles.fileChip}>{pair.output}{output && <span className={styles.fileSize}>{fmtSize(output.size)}</span>}</span>
                  </span>
                </TableCell>
                <TableCell className={styles.colContributor}>{contributorName ? <span className={styles.contributorTag}>{contributorName}</span> : <span className={styles.contributorEmpty}>—</span>}</TableCell>
                <TableCell className={styles.colActions}>
                  <div className={styles.actionGroup}>
                    {input && <Button variant="ghost" size="sm" icon={<Download size={14} />} aria-label={`下载 ${pair.input}`} disabled={downloadingFile === input.id} onClick={() => onDownload(input)}>输入</Button>}
                    {output && <Button variant="ghost" size="sm" icon={<Download size={14} />} aria-label={`下载 ${pair.output}`} disabled={downloadingFile === output.id} onClick={() => onDownload(output)}>输出</Button>}
                  </div>
                </TableCell>
              </TableRow>
            })}
          </TableBody>
        </TableRoot> : <p className={styles.sampleEmpty}>暂无完整评测数据</p>}
      </div>
    </div>
    <ConfirmDialog isOpen={confirmReload} onClose={() => setConfirmReload(false)} onConfirm={() => { setConfirmReload(false); void reloadData() }} title="放弃尚未应用的选择？" message="重新读取会使用当前数据安排，未应用的选择将被放弃。" confirmText="重新读取" danger />
    <ConfirmDialog isOpen={confirmOpen} onClose={() => setConfirmOpen(false)} onConfirm={apply} loading={applying} title="应用测试点安排？" message={`将 ${selected.length} 个测试点用于${slot.current === 'EVOLVING' ? '演进' : '正式'}评测数据。历史结果不会重判；数据正在使用时将排队等待。`} confirmText="确认应用" />
  </section>
}
