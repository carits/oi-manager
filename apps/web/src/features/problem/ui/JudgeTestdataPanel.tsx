'use client'

import { Fragment, useEffect, useMemo, useRef, useState, type ChangeEvent, type Dispatch, type RefObject, type SetStateAction } from 'react'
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
  const [adjustMode, setAdjustMode] = useState(false)
  const [selectedSampleFileIds, setSelectedSampleFileIds] = useState<string[]>([])
  const [selectedEvalFileIds, setSelectedEvalFileIds] = useState<string[]>([])
  const [batchDownloading, setBatchDownloading] = useState<'samples' | 'evaluation' | null>(null)
  const sampleShiftRef = useRef(false)
  const sampleLastIndexRef = useRef<number | null>(null)
  const evalShiftRef = useRef(false)
  const evalLastIndexRef = useRef<number | null>(null)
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
  const stagedByName = useMemo(() => new Map(stagedFiles.map(file => [file.name, file])), [stagedFiles])
  const pairKey = (pair: TestCasePair) => JSON.stringify([pair.input, pair.output])
  const dirty = adjustMode && JSON.stringify(selected) !== baseline.current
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
      setAdjustMode(false)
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
    setAdjustMode(false)
    try { await onRefresh?.(); initialized.current = false; setReload(value => value + 1) }
    catch { setLoadError(true); toast.error('读取失败，当前选择仍保留') }
  }

  const cancelAdjust = () => {
    try { setSelected(JSON.parse(baseline.current) as string[]) } catch { setSelected([]) }
    setAdjustMode(false)
  }

  const downloadFileIdsBatch = async (fileIds: string[], scope: 'samples' | 'evaluation') => {
    if (!problemId || batchDownloading) return
    const uniqueIds = [...new Set(fileIds.filter(Boolean))]
    if (!uniqueIds.length) { toast.error('所选测试数据暂不可下载，请重新读取'); return }
    setBatchDownloading(scope)
    try {
      const result = await downloadProblemTestdataBatch(problemId, uniqueIds, scope)
      const fallback = `${problemId}-testdata-${scope}.zip`
      saveBlobDownload(result.blob, filenameFromContentDisposition(result.contentDisposition, fallback))
    } catch { toast.error('批量下载失败') }
    finally { setBatchDownloading(null) }
  }

  const sampleOrderedFileIds = useMemo(
    () => samplePairs.flatMap(pair => [byName.get(pair.input)?.id, byName.get(pair.output)?.id]).filter((id): id is string => Boolean(id)),
    [samplePairs, byName],
  )
  const sampleFileIdSet = useMemo(() => new Set(sampleOrderedFileIds), [sampleOrderedFileIds])
  const activeSampleFileIds = useMemo(() => selectedSampleFileIds.filter(id => sampleFileIdSet.has(id)), [selectedSampleFileIds, sampleFileIdSet])
  const allSamplesSelected = sampleOrderedFileIds.length > 0 && activeSampleFileIds.length === sampleOrderedFileIds.length

  const evalOrderedFileIds = useMemo(
    () => evaluationPairs.flatMap(pair => [byName.get(pair.input)?.id, byName.get(pair.output)?.id]).filter((id): id is string => Boolean(id)),
    [evaluationPairs, byName],
  )
  const evalFileIdSet = useMemo(() => new Set(evalOrderedFileIds), [evalOrderedFileIds])
  const activeEvalFileIds = useMemo(() => selectedEvalFileIds.filter(id => evalFileIdSet.has(id)), [selectedEvalFileIds, evalFileIdSet])
  const allEvalFilesSelected = evalOrderedFileIds.length > 0 && activeEvalFileIds.length === evalOrderedFileIds.length

  const toggleFileSelection = (
    orderedIds: string[],
    fileId: string,
    checked: boolean,
    shiftRef: { current: boolean },
    lastIndexRef: { current: number | null },
    setIds: Dispatch<SetStateAction<string[]>>,
  ) => {
    const currentIndex = orderedIds.indexOf(fileId)
    const rangeIds =
      shiftRef.current && lastIndexRef.current != null && currentIndex >= 0 && lastIndexRef.current !== currentIndex
        ? orderedIds.slice(Math.min(lastIndexRef.current, currentIndex), Math.max(lastIndexRef.current, currentIndex) + 1)
        : [fileId]
    shiftRef.current = false
    if (currentIndex >= 0) lastIndexRef.current = currentIndex
    setIds(current => {
      const next = new Set(current)
      for (const id of rangeIds) {
        if (checked) next.add(id)
        else next.delete(id)
      }
      return [...next]
    })
  }

  const toggleGroupFiles = (
    groupFileIds: string[],
    activeIds: string[],
    setIds: Dispatch<SetStateAction<string[]>>,
  ) => {
    if (!groupFileIds.length) return
    const allChecked = groupFileIds.every(id => activeIds.includes(id))
    setIds(current => {
      const next = new Set(current)
      for (const id of groupFileIds) {
        if (allChecked) next.delete(id)
        else next.add(id)
      }
      return [...next]
    })
  }

  const evalPairKeys = useMemo(() => evaluationPairs.map(pairKey), [evaluationPairs])
  const allEvalPairsSelected = evalPairKeys.length > 0 && evalPairKeys.every(key => selected.includes(key))
  const toggleAllEvalPairs = (checked: boolean) => {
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

  const fmtSize = (size?: number) => size == null ? '—' : size < 1024 ? `${size} B` : size < 1024 * 1024 ? `${(size / 1024).toFixed(1)} KB` : `${(size / (1024 * 1024)).toFixed(1)} MB`

  const renderGroupFileRows = (
    list: TestCasePair[],
    kind: 'samples' | 'evaluation',
    groupAdjustMode: boolean,
  ) => {
    const orderedIds = kind === 'samples' ? sampleOrderedFileIds : evalOrderedFileIds
    const activeIds = kind === 'samples' ? activeSampleFileIds : activeEvalFileIds
    const setIds = kind === 'samples' ? setSelectedSampleFileIds : setSelectedEvalFileIds
    const shiftRef = kind === 'samples' ? sampleShiftRef : evalShiftRef
    const lastIndexRef = kind === 'samples' ? sampleLastIndexRef : evalLastIndexRef

    return list.map((pair, index) => {
      const input = byName.get(pair.input)
      const output = byName.get(pair.output)
      const inputSize = input?.size ?? stagedByName.get(pair.input)?.size
      const outputSize = output?.size ?? stagedByName.get(pair.output)?.size
      const inputAuthor = input?.contributor?.username || pair.contributor?.username || ''
      const outputAuthor = output?.contributor?.username || pair.contributor?.username || ''
      const groupFileIds = [input?.id, output?.id].filter((id): id is string => Boolean(id))
      const groupAllChecked = groupFileIds.length > 0 && groupFileIds.every(id => activeIds.includes(id))
      const key = pairKey(pair)
      const groupLabel = kind === 'samples' ? `样例 ${index + 1}` : `#${index + 1}`
      const stripeClass = index % 2 === 1 ? styles.pairGroupAlt : ''
      const isLastGroup = index === list.length - 1

      const uses = (input?.usedIn || []).filter(value => output?.usedIn?.includes(value))
      const protectedPoint = Boolean(input?.isProtected || output?.isProtected)
      const adjustLocked = protectedPoint && uses.includes(slot.current)

      const renderFileCell = (filename: string, file: TestdataFile | undefined, role: 'input' | 'output') => (
        <div className={styles.fileRowCell}>
          <span className={styles.roleBadge} data-role={role}>{role === 'input' ? '输入' : '输出'}</span>
          {file ? (
            <button
              type="button"
              className={styles.fileDownloadLink}
              disabled={downloadingFile === file.id}
              aria-label={`下载 ${filename}`}
              title={`点击下载 ${filename}`}
              onClick={() => onDownload(file)}
            >
              <span className={styles.fileNameText}>{filename}</span>
              <Download size={13} className={styles.fileDownloadIcon} aria-hidden="true" />
            </button>
          ) : (
            <span className={styles.fileNameText}>{filename}</span>
          )}
        </div>
      )

      const renderAuthorCell = (authorName: string) => (
        authorName
          ? <span className={styles.authorName} title={authorName}>{authorName}</span>
          : <span className={styles.contributorEmpty}>—</span>
      )

      return <Fragment key={key}>
        <TableRow className={`${styles.pairInputRow} ${stripeClass}`.trim()}>
          {groupAdjustMode ? (
            <TableCell rowSpan={2} className={`${styles.colSelect} ${styles.groupSpanCell} ${isLastGroup ? styles.lastGroupCell : ''}`.trim()}>
              <Input
                type="checkbox"
                aria-label={`启用测试点 ${groupLabel}`}
                title={adjustLocked ? '该测试点受保护，不可取消' : undefined}
                checked={selected.includes(key)}
                disabled={!ready || adjustLocked}
                onChange={event => setSelected(current => event.target.checked ? [...new Set([...current, key])] : current.filter(item => item !== key))}
              />
            </TableCell>
          ) : (
            <TableCell className={styles.colSelect}>
              {input ? (
                <Input
                  type="checkbox"
                  aria-label={`选择 ${pair.input}`}
                  checked={activeIds.includes(input.id)}
                  onClick={event => { shiftRef.current = event.shiftKey }}
                  onChange={event => toggleFileSelection(orderedIds, input.id, event.target.checked, shiftRef, lastIndexRef, setIds)}
                />
              ) : null}
            </TableCell>
          )}
          <TableCell rowSpan={2} className={`${styles.colGroup} ${styles.groupSpanCell} ${isLastGroup ? styles.lastGroupCell : ''}`.trim()}>
            {!groupAdjustMode && groupFileIds.length > 0 ? (
              <button
                type="button"
                className={styles.groupToggleBtn}
                data-selected={groupAllChecked}
                title={groupAllChecked ? `取消勾选 ${groupLabel}` : `勾选整组 ${groupLabel}`}
                onClick={() => toggleGroupFiles(groupFileIds, activeIds, setIds)}
              >
                {groupLabel}
              </button>
            ) : (
              <span>{groupLabel}</span>
            )}
          </TableCell>
          <TableCell className={styles.colFile}>{renderFileCell(pair.input, input, 'input')}</TableCell>
          <TableCell className={styles.colSize}>{fmtSize(inputSize)}</TableCell>
          <TableCell className={styles.colAuthor}>{renderAuthorCell(inputAuthor)}</TableCell>
        </TableRow>
        <TableRow className={`${styles.pairOutputRow} ${stripeClass} ${isLastGroup ? styles.lastGroupRow : ''}`.trim()}>
          {!groupAdjustMode && (
            <TableCell className={styles.colSelect}>
              {output ? (
                <Input
                  type="checkbox"
                  aria-label={`选择 ${pair.output}`}
                  checked={activeIds.includes(output.id)}
                  onClick={event => { shiftRef.current = event.shiftKey }}
                  onChange={event => toggleFileSelection(orderedIds, output.id, event.target.checked, shiftRef, lastIndexRef, setIds)}
                />
              ) : null}
            </TableCell>
          )}
          <TableCell className={styles.colFile}>{renderFileCell(pair.output, output, 'output')}</TableCell>
          <TableCell className={styles.colSize}>{fmtSize(outputSize)}</TableCell>
          <TableCell className={styles.colAuthor}>{renderAuthorCell(outputAuthor)}</TableCell>
        </TableRow>
      </Fragment>
    })
  }

  return <section aria-label="测试点与样例">
    {/* The ordinary flow always targets the current formal dataset.  The
        training enhancement slot remains available to the training-specific
        maintenance UI, but is intentionally not exposed as a storage choice
        here. */}
    <div className={styles.u51}>
      <div>评测数据 {evaluationPairs.length} 组 · 样例 {samplePairs.length} 组</div>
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
            <span className={styles.countBadge}>{samplePairs.length} 组</span>
            {problemId && sampleOrderedFileIds.length > 0 && (
              <Button
                variant="outline"
                size="sm"
                icon={<Download size={14} />}
                disabled={batchDownloading !== null}
                onClick={() => void downloadFileIdsBatch(activeSampleFileIds.length ? activeSampleFileIds : sampleOrderedFileIds, 'samples')}
              >
                {batchDownloading === 'samples' ? '打包中…' : activeSampleFileIds.length ? `批量下载 (${activeSampleFileIds.length})` : '批量下载'}
              </Button>
            )}
          </div>
        </div>
        {samplePairs.length ? <TableRoot className={styles.testdataTable}>
          <TableHead>
            <TableRow>
              <TableHeaderCell className={styles.colSelect}>
                <Input type="checkbox" aria-label="全选样例文件" checked={allSamplesSelected} disabled={!sampleOrderedFileIds.length} onChange={event => setSelectedSampleFileIds(event.target.checked ? sampleOrderedFileIds : [])} />
              </TableHeaderCell>
              <TableHeaderCell className={styles.colGroup}>样例</TableHeaderCell>
              <TableHeaderCell className={styles.colFile}>文件名</TableHeaderCell>
              <TableHeaderCell className={styles.colSize}>大小</TableHeaderCell>
              <TableHeaderCell className={styles.colAuthor}>作者</TableHeaderCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {renderGroupFileRows(samplePairs, 'samples', false)}
          </TableBody>
        </TableRoot> : <p className={styles.sampleEmpty}>还没有样例。上传同名的 `.in` 和 `.out/.ans` 文件后，会在这里显示为样例 1、样例 2……</p>}
      </div>

      <div className={styles.evaluationPanel} aria-label="评测数据">
        <div className={styles.samplePanelHeader}>
          <div>
            <strong>评测数据</strong>
            <span>{adjustMode ? '勾选需要保留的正式测试点，确认更新后生效，历史结果不会重判' : '点击文件名可直接下载，勾选或按住 Shift 连选后可批量下载'}</span>
          </div>
          <div className={styles.u53}>
            <span className={styles.countBadge}>{evaluationPairs.length} 组</span>
            {!adjustMode && problemId && evalOrderedFileIds.length > 0 && (
              <Button
                variant="outline"
                size="sm"
                icon={<Download size={14} />}
                disabled={batchDownloading !== null}
                onClick={() => void downloadFileIdsBatch(activeEvalFileIds.length ? activeEvalFileIds : evalOrderedFileIds, 'evaluation')}
              >
                {batchDownloading === 'evaluation' ? '打包中…' : activeEvalFileIds.length ? `批量下载 (${activeEvalFileIds.length})` : '批量下载'}
              </Button>
            )}
            {!adjustMode && problemId && ready && evaluationPairs.length > 0 && (
              <Button variant="ghost" size="sm" onClick={() => setAdjustMode(true)}>调整测试点</Button>
            )}
            {adjustMode && (
              <>
                <Button variant="outline" size="sm" disabled={applying} onClick={cancelAdjust}>取消</Button>
                <Button variant="primary" size="sm" disabled={!ready || !filesLoaded || !dirty || applying || operation?.status === 'queued' || operation?.status === 'unknown'} onClick={() => setConfirmOpen(true)}>确认更新</Button>
              </>
            )}
          </div>
        </div>
        {evaluationPairs.length ? <TableRoot className={styles.testdataTable}>
          <TableHead>
            <TableRow>
              <TableHeaderCell className={styles.colSelect}>
                {adjustMode ? (
                  <Input type="checkbox" aria-label="全选正式评测点" checked={allEvalPairsSelected} disabled={!ready} onChange={event => toggleAllEvalPairs(event.target.checked)} />
                ) : (
                  <Input type="checkbox" aria-label="全选评测文件" checked={allEvalFilesSelected} disabled={!evalOrderedFileIds.length} onChange={event => setSelectedEvalFileIds(event.target.checked ? evalOrderedFileIds : [])} />
                )}
              </TableHeaderCell>
              <TableHeaderCell className={styles.colGroup}>测试点</TableHeaderCell>
              <TableHeaderCell className={styles.colFile}>文件名</TableHeaderCell>
              <TableHeaderCell className={styles.colSize}>大小</TableHeaderCell>
              <TableHeaderCell className={styles.colAuthor}>作者</TableHeaderCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {renderGroupFileRows(evaluationPairs, 'evaluation', adjustMode)}
          </TableBody>
        </TableRoot> : <p className={styles.sampleEmpty}>暂无完整评测数据</p>}
      </div>
    </div>
    <ConfirmDialog isOpen={confirmReload} onClose={() => setConfirmReload(false)} onConfirm={() => { setConfirmReload(false); void reloadData() }} title="放弃尚未应用的选择？" message="重新读取会使用当前数据安排，未应用的选择将被放弃。" confirmText="重新读取" danger />
    <ConfirmDialog isOpen={confirmOpen} onClose={() => setConfirmOpen(false)} onConfirm={apply} loading={applying} title="应用测试点安排？" message={`将 ${selected.length} 组测试点用于${slot.current === 'EVOLVING' ? '演进' : '正式'}评测数据。历史结果不会重判；数据正在使用时将排队等待。`} confirmText="确认应用" />
  </section>
}
