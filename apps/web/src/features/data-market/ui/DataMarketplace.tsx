'use client'

import { publicErrorMessage } from '@/lib/humanErrors'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Database, FileKey2, Plus, RefreshCw, ShieldAlert } from 'lucide-react'
import { createClientUUID } from '@/lib/uuid'
import { useAuth } from '@/features/auth'
import { useUrlQuery } from '@/hooks/useUrlQuery'
import { useToast } from '@/components/ui/Toast'
import { PageFrame } from '@/components/ui/PageFrame'
import { PageHeader } from '@/components/ui/PageHeader'
import { Tabs } from '@/components/ui/Tabs'
import { Pagination } from '@/components/ui/Pagination'
import { prepareDataPurchaseAttempt, completeDataPurchaseAttempt, readDataPurchaseAttempts } from '../model/data-purchase-recovery'
import { Button } from '@/components/ui/Button'
import { Badge } from '@/components/ui/Badge'
import { FormDialog, DetailDialog } from '@/components/ui/Dialogs'
import { Input, Select, Textarea } from '@/components/ui/FormControls'
import { ProblemSlotPicker, LicenseScopePicker } from './DataMarketResourcePickers'
import styles from './DataMarketplace.module.css'
import { buildDataPurchasePayload, canManageDataMarketplace, dataAccessPolicyDescription, type DataLicense } from '../model/data-market'
import { confirmQualityIncident, createDataProduct as createDataProductRequest, createQualityIncident as createQualityIncidentRequest, getEntitlementManifest, listDataEntitlements, listDataProducts, listQualityIncidents, purchaseDataProduct, resolveQualityIncident } from '../api/dataMarketApi'
import type { DataEntitlement as Entitlement, DataProduct as Product, TestSetQualityIncident as Incident } from '@oi-manager/contracts'

type Price = { id: string; licenseType: DataLicense; amountCarits: string }
type Certificate = { overallScore: number; correctnessScore: number; discriminationScore: number; coverageScore: number; confidenceLevel: string; maturityLevel: string }
const licenseLabel = { PERSONAL: '个人', ORGANIZATION: '组织', CONTEST: '比赛' }
const gradeLabel: Record<string, string> = { COMMUNITY: '社区级', VERIFIED: '已验证', COMPETITION_GRADE: '竞赛级' }
const qualityConclusion = (score: number | null) => (score ?? 0) >= 85 ? '质量优秀' : (score ?? 0) >= 70 ? '质量良好' : '基础可用'
const dataSetLabel = (slot: string) => slot === 'STABLE' ? '正式评测数据' : slot === 'EVOLVING' ? '当前评测数据' : '评测数据待确认'
const licenseTypeLabel = (value: string) => licenseLabel[value as keyof typeof licenseLabel] || '授权范围待确认'
const incidentSeverityLabel = (value: string) => ({ INFO: '提示', MINOR: '轻微', MAJOR: '重要', CRITICAL: '严重' }[value] || '程度待确认')
const incidentStatusLabel = (value: string) => ({ OPEN: '待确认', CONFIRMED: '处理中', RESOLVED: '已解决' }[value] || '状态待确认')
const confidenceLabel = (value: string) => ({ HIGH: '高', MEDIUM: '中', LOW: '低' }[value] || '待确认')
const compactDataAccessPolicy = (updatePolicy: string) => updatePolicy === 'CURRENT_SLOT' ? '当前数据访问权（随维护更新）' : dataAccessPolicyDescription(updatePolicy)

function ManifestSummary({ value, updatePolicy }: { value: unknown; updatePolicy?: string }) {
  const manifest = value && typeof value === 'object' ? value as Record<string, unknown> : {}
  const problem = manifest.problem && typeof manifest.problem === 'object' ? manifest.problem as Record<string, unknown> : {}
  const testSet = manifest.testSet && typeof manifest.testSet === 'object' ? manifest.testSet as Record<string, unknown> : {}
  const includes = manifest.includes && typeof manifest.includes === 'object' ? manifest.includes as Record<string, unknown> : {}
  const cases = Array.isArray(manifest.cases) ? manifest.cases as Array<Record<string, unknown>> : []
  return <div className={styles.form}>
    <dl>
      <div><dt>题目</dt><dd>{String(problem.problemId || '')} · {String(problem.title || '题目')}</dd></div>
      <div><dt>授权范围</dt><dd>{licenseTypeLabel(String(manifest.licenseType || ''))}</dd></div>
      <div><dt>评测数据</dt><dd>{dataSetLabel(String(testSet.slot || ''))}</dd></div>
      <div><dt>内容</dt><dd>{includes.testdata ? `${cases.length} 组测试数据` : '不含测试数据'}{includes.checker ? ' · 包含答案校验配置' : ''}</dd></div>
    </dl>
    {updatePolicy && <p className={styles.muted}>{dataAccessPolicyDescription(updatePolicy)}</p>}
    <p className={styles.muted}>本次下载批次保留十五分钟，文件来自同一批数据；过期请重新打开授权清单。授权撤销后立即停止新下载。</p>
    {cases.length > 0 && <details><summary>下载测试数据（{cases.length}）</summary>{cases.map((item, index) => {
      const input = item.input && typeof item.input === 'object' ? item.input as Record<string, unknown> : {}
      const output = item.output && typeof item.output === 'object' ? item.output as Record<string, unknown> : {}
      return <p key={index}>第 {index + 1} 组：<a href={String(input.downloadHref || '#')}>{String(item.inputName || '输入')}</a> · <a href={String(output.downloadHref || '#')}>{String(item.outputName || '答案')}</a></p>
    })}</details>}
  </div>
}

export function DataMarketplace() {
  const { user } = useAuth(), toast = useToast()
  const loadGeneration = useRef(0)
  const activeActor = useRef(user?.userId)
  activeActor.current = user?.userId
  const [productPage, setProductPage] = useState(1), [entitlementPage, setEntitlementPage] = useState(1)
  const [productMeta, setProductMeta] = useState({ total: 0, totalPages: 0 }), [entitlementMeta, setEntitlementMeta] = useState({ total: 0, totalPages: 0 })
  const [productError, setProductError] = useState(false), [entitlementError, setEntitlementError] = useState(false)
  const [pendingCount, setPendingCount] = useState(0)
  const [recoveryBlocked, setRecoveryBlocked] = useState(false)
  const { searchParams, updateQuery } = useUrlQuery()
  const requestedTab = searchParams.get('tab')
  const tab: 'market' | 'owned' | 'manage' = requestedTab === 'owned' || (requestedTab === 'manage' && canManageDataMarketplace(user?.accountRole, user?.organizationRole)) ? requestedTab : 'market'
  const [products, setProducts] = useState<Product[]>([]), [entitlements, setEntitlements] = useState<Entitlement[]>([])
  const [loading, setLoading] = useState(true), [busy, setBusy] = useState(false)
  const [selected, setSelected] = useState<Product | null>(null), [buying, setBuying] = useState<Product | null>(null)
  const [license, setLicense] = useState<Price['licenseType']>('PERSONAL'), [organizationId, setOrganizationId] = useState(''), [contestId, setContestId] = useState('')
  const [manifest, setManifest] = useState<unknown>(null), [manifestTitle, setManifestTitle] = useState(''), [manifestPolicy, setManifestPolicy] = useState('')
  const [publishOpen, setPublishOpen] = useState(false), [publish, setPublish] = useState({ problemId: '', slot: 'STABLE' as 'STABLE' | 'EVOLVING', qualitySnapshotId: '' })
  const [incidentOpen, setIncidentOpen] = useState(false), [incidentProblemId, setIncidentProblemId] = useState('')
  const [incident, setIncident] = useState({ slot: 'STABLE' as 'STABLE' | 'EVOLVING', severity: 'CRITICAL', type: '', description: '' })
  const [incidents, setIncidents] = useState<Incident[]>([])
  const invalidateLoad = useCallback(() => { loadGeneration.current++ }, [])
  const canManage = canManageDataMarketplace(user?.accountRole, user?.organizationRole)
  const load = useCallback(async () => {
    const generation = ++loadGeneration.current
    const actorId = user?.userId
    if (!actorId) return
    setLoading(true)
    try {
      const [productsResult, entitlementsResult] = await Promise.allSettled([
        listDataProducts(productPage),
        listDataEntitlements(entitlementPage),
      ])
      if (generation !== loadGeneration.current || activeActor.current !== actorId) return
      setProductError(productsResult.status === 'rejected')
      setEntitlementError(entitlementsResult.status === 'rejected')
      if (productsResult.status === 'fulfilled') { setProducts(productsResult.value.items); setProductMeta(productsResult.value) }
      if (entitlementsResult.status === 'fulfilled') { setEntitlements(entitlementsResult.value.items); setEntitlementMeta(entitlementsResult.value) }
      const failures = [productsResult, entitlementsResult].filter(result => result.status === 'rejected')
      if (failures.length === 2) toast.error('数据商品和授权均加载失败，请稍后重试')
      else if (productsResult.status === 'rejected') toast.warning('数据商品加载失败，已保留你的授权列表')
      else if (entitlementsResult.status === 'rejected') toast.warning('授权列表加载失败，数据商品仍可浏览')
    } finally {
      if (generation === loadGeneration.current && activeActor.current === actorId) setLoading(false)
    }
  }, [toast, productPage, entitlementPage, user?.userId])
  useEffect(() => { void load(); return invalidateLoad }, [load, invalidateLoad])
  useEffect(() => {
    setProducts([]); setEntitlements([]); setProductPage(1); setEntitlementPage(1); setBuying(null)
    setPendingCount(0); setRecoveryBlocked(false)
    if (!user?.userId) return
    try { setPendingCount(readDataPurchaseAttempts(window.sessionStorage, user.userId).size) }
    catch { setRecoveryBlocked(true) }
  }, [user?.userId])

  const buy = async () => {
    if (!buying || !user || busy || recoveryBlocked) return
    const payload = buildDataPurchasePayload(license, organizationId, contestId)
    if (license === 'ORGANIZATION' && !/^[1-9]\d*$/.test(organizationId)) return toast.warning('请选择购买范围内的组织')
    if (license === 'CONTEST' && (!Number.isSafeInteger(Number(contestId)) || Number(contestId) <= 0)) return toast.warning('请选择购买范围内的比赛')
    const actorId = user.userId
    let prepared = false
    setBusy(true)
    try {
      const attempt = prepareDataPurchaseAttempt(window.sessionStorage, actorId, buying.id, payload, createClientUUID)
      prepared = true
      setPendingCount(readDataPurchaseAttempts(window.sessionStorage, actorId).size)
      const result = await purchaseDataProduct(buying.id, payload, attempt.idempotencyKey)
      if (activeActor.current !== actorId) return
      if (!result.ok) return toast.error(result.error.userMessage)
      completeDataPurchaseAttempt(window.sessionStorage, actorId, attempt)
      setPendingCount(readDataPurchaseAttempts(window.sessionStorage, actorId).size)
      toast.success('购买成功，评测数据授权已生成')
      setBuying(null)
      await load()
    } catch (error) {
      if (!prepared && activeActor.current === actorId) { setRecoveryBlocked(true); return toast.error('无法安全保存购买进度，已暂停购买。请恢复浏览器存储权限后刷新，不要清除未确认记录。') }
      if (activeActor.current === actorId) toast.error(publicErrorMessage(error, '购买结果暂未确认。同一商品和使用范围重试将继续原购买，请勿改换范围重复购买。'))
    } finally { setBusy(false) }
  }
  const createProduct = async () => { if (!publish.problemId || !publish.slot || !publish.qualitySnapshotId) return toast.warning('请选择有可用质量证书的评测数据'); setBusy(true); const result = await createDataProductRequest(publish.problemId, { slot: publish.slot, qualitySnapshotId: publish.qualitySnapshotId, updatePolicy: 'CURRENT_SLOT', allowedLicenses: ['PERSONAL', 'ORGANIZATION', 'CONTEST'], includes: { testdata: true, checker: true } }); setBusy(false); if (!result.ok) return toast.error(result.error.userMessage); toast.success('商品已按质量证书自动定级定价'); setPublishOpen(false); await load() }
  const loadIncidents = async (id = incidentProblemId) => { if (!id) return toast.warning('请先选择题目'); setBusy(true); try { setIncidents(await listQualityIncidents(id)) } catch (error) { toast.error(publicErrorMessage(error, '读取事故失败')) } finally { setBusy(false) } }
  const createIncident = async () => { if (!incident.slot) return toast.warning('请先选择评测数据'); setBusy(true); const result = await createQualityIncidentRequest({ problemId: incidentProblemId, ...incident, severity: incident.severity as 'INFO' | 'MINOR' | 'MAJOR' | 'CRITICAL', evidence: { reportedFrom: 'data-market-web' } }); setBusy(false); if (!result.ok) return toast.error(result.error.userMessage); toast.success('质量事故已登记'); setIncidentOpen(false); setIncidentProblemId(result.data.problemId); await loadIncidents(result.data.problemId); await load() }
  const incidentAction = async (id: string, action: 'confirm' | 'resolve') => { setBusy(true); const result = action === 'confirm' ? await confirmQualityIncident(id) : await resolveQualityIncident(id, {}); setBusy(false); if (!result.ok) return toast.error(result.error.userMessage); toast.success(action === 'confirm' ? '事故已确认' : '事故已解决'); await loadIncidents() }
  const viewManifest = async (item: Entitlement) => { setBusy(true); try { setManifest(await getEntitlementManifest(item.id)); setManifestTitle(`${item.Purchase.Product.Problem.title} · ${dataSetLabel(item.Purchase.Product.slot)}`); setManifestPolicy(item.Purchase.Product.updatePolicy) } catch (error) { toast.error(publicErrorMessage(error, '读取授权清单失败')) } finally { setBusy(false) } }
  const activeListError = (tab === 'market' && productError) || (tab === 'owned' && entitlementError)
  const activeListHasStaleData = tab === 'market' ? products.length > 0 : tab === 'owned' ? entitlements.length > 0 : false

  return <PageFrame width="workbench"><PageHeader title="题目数据市场" actions={<Button variant="outline" icon={<RefreshCw size={16}/>} onClick={() => void load()}>刷新</Button>}/>
    <Tabs label="数据市场分区" value={tab} onChange={value => updateQuery({ tab: value === 'market' ? null : value })} items={[{ value: 'market', label: '数据商品' }, { value: 'owned', label: '我的授权' }, ...(canManage ? [{ value: 'manage' as const, label: '发布与质量事故' }] : [])]}/>
    {recoveryBlocked && <p role="alert">无法读取购买进度，已暂停购买。请恢复当前页面的浏览器存储权限后刷新；不要清除尚未确认的购买记录。</p>}
    {pendingCount > 0 && <p role="status">有购买结果尚未确认。刷新不会发起新购买；再次选择原商品和使用范围并确认，将继续原购买请求。</p>}
    {activeListError ? <p role="alert">{activeListHasStaleData ? '列表暂时无法更新，请点击刷新重试。当前展示内容可能不是最新。' : '列表加载失败，请点击刷新重试。'}</p> : null}
    {loading ? <div className={styles.empty}>正在加载…</div> : tab === 'market' ? <div className={styles.grid}>{products.length ? products.map(product => <article className={styles.card} key={product.id}><div className={styles.badges}><Badge variant="success">{gradeLabel[product.grade] || '等级待确认'}</Badge><Badge variant="neutral">{qualityConclusion(product.QualitySnapshot.overallScore)}</Badge></div><h2>{product.Problem.title}</h2><p className={styles.muted}>{product.Problem.problemId}</p><div className={styles.actions}>{product.Prices.map(price => <Button size="sm" key={price.id} onClick={() => { setBuying(product); setLicense(price.licenseType); setOrganizationId(''); setContestId('') }}>{licenseLabel[price.licenseType]} {price.amountCarits} C</Button>)}<Button size="sm" variant="outline" onClick={() => setSelected(product)}>查看质量报告</Button></div></article>) : !productError && <div className={styles.empty}>暂无可售数据商品</div>}</div>
    : tab === 'owned' ? <div className={styles.grid}>{entitlements.length ? entitlements.map(item => <article className={styles.card} key={item.id}><Badge>{licenseTypeLabel(item.licenseType)}</Badge><h2>{item.Purchase.Product.Problem.title}</h2><div className={styles.revision}><strong>已授权 {dataSetLabel(item.Purchase.Product.slot)}</strong><p className={styles.muted}>{compactDataAccessPolicy(item.Purchase.Product.updatePolicy)}</p><Button size="sm" variant="outline" icon={<FileKey2 size={14}/>} onClick={() => void viewManifest(item)}>授权清单与下载</Button></div></article>) : !entitlementError && <div className={styles.empty}>尚未购买数据授权</div>}</div>
    : <div className={styles.grid}><section className={styles.panel}><Database/><h2>发布数据商品</h2><Button icon={<Plus size={16}/>} onClick={() => setPublishOpen(true)}>发布商品</Button></section><section className={styles.panel}><ShieldAlert/><h2>登记质量事故</h2><Button variant="danger" onClick={() => setIncidentOpen(true)}>登记事故</Button></section><section className={`${styles.panel} ${styles.wide}`}><h2>事故状态与修复</h2><ProblemSlotPicker problemId={incidentProblemId} slot={incident.slot} onProblemChange={setIncidentProblemId} onSlotChange={slot => setIncident(value => ({ ...value, slot: slot as 'STABLE' | 'EVOLVING' }))}/><Button variant="outline" disabled={!incidentProblemId} onClick={() => void loadIncidents()}>查询事故</Button>{incidents.map(item => <div className={styles.revision} key={item.id}><Badge variant={item.severity === 'CRITICAL' ? 'error' : 'neutral'}>{incidentSeverityLabel(item.severity)}</Badge><strong>{item.type || '质量问题'}</strong><span>{incidentStatusLabel(item.status)}</span><p>{item.description}</p>{item.status === 'OPEN' && <Button size="sm" onClick={() => void incidentAction(item.id, 'confirm')}>确认事故</Button>}{item.status !== 'RESOLVED' && <div className={styles.actions}><Button size="sm" onClick={() => void incidentAction(item.id, 'resolve')}>解决事故</Button></div>}</div>)}</section></div>}

    {!loading && tab === 'market' && !productError && <Pagination currentPage={productPage} pageSize={20} total={productMeta.total} totalPages={productMeta.totalPages} onPageChange={setProductPage}/>}
    {!loading && tab === 'owned' && !entitlementError && <Pagination currentPage={entitlementPage} pageSize={20} total={entitlementMeta.total} totalPages={entitlementMeta.totalPages} onPageChange={setEntitlementPage}/>}
    <DetailDialog isOpen={Boolean(selected)} onClose={() => setSelected(null)} title="数据质量报告">{selected && <><h3>{selected.Problem.title} · {qualityConclusion(selected.QualitySnapshot.overallScore)}</h3><details><summary>查看技术证书与评分细项</summary><div className={styles.certificate}><div><strong>{selected.QualitySnapshot.overallScore}/100</strong><span>综合评分</span></div><div><strong>{selected.QualitySnapshot.correctnessScore}/30</strong><span>正确性</span></div><div><strong>{selected.QualitySnapshot.discriminationScore}/25</strong><span>区分能力</span></div><div><strong>{selected.QualitySnapshot.coverageScore}/15</strong><span>覆盖</span></div><div><strong>{confidenceLabel(selected.QualitySnapshot.confidenceLevel)}</strong><span>依据充足度</span></div></div></details></>}</DetailDialog>
    <FormDialog isOpen={Boolean(buying)} onClose={() => setBuying(null)} onSubmit={() => void buy()} title="购买当前数据授权" submitText="确认购买" loading={busy}><div className={styles.form}><p>{dataAccessPolicyDescription('CURRENT_SLOT')}</p><p>费用进入平台资源账户，用于回收评测资源消耗；本次购买不向发布者分配收益。</p><label>使用范围<Select value={license} onChange={e => { setLicense(e.target.value as DataLicense); setOrganizationId(''); setContestId('') }}>{buying?.Prices.map(p => <option key={p.id} value={p.licenseType}>{licenseLabel[p.licenseType]} · {p.amountCarits} C</option>)}</Select></label><LicenseScopePicker license={license} organizationId={organizationId} contestId={contestId} onOrganizationChange={setOrganizationId} onContestChange={setContestId}/></div></FormDialog>
    <FormDialog isOpen={publishOpen} onClose={() => setPublishOpen(false)} onSubmit={() => void createProduct()} title="发布质量认证数据" submitText="发布" loading={busy} size="lg"><div className={styles.form}><ProblemSlotPicker problemId={publish.problemId} slot={publish.slot} onProblemChange={id => setPublish(v => ({ ...v, problemId: id, qualitySnapshotId: '' }))} onSlotChange={slot => setPublish(v => ({ ...v, slot: slot as 'STABLE' | 'EVOLVING', qualitySnapshotId: '' }))} onQualityChange={id => setPublish(v => ({ ...v, qualitySnapshotId: id }))} requireQuality/><p>{dataAccessPolicyDescription('CURRENT_SLOT')}</p><p>售出费用进入平台资源账户，用于回收评测资源消耗，不向发布者分配收益。</p></div></FormDialog>
    <FormDialog isOpen={incidentOpen} onClose={() => setIncidentOpen(false)} onSubmit={() => void createIncident()} title="登记测试数据质量事故" submitText="登记" danger={incident.severity === 'CRITICAL'} loading={busy} size="lg"><div className={styles.form}><ProblemSlotPicker problemId={incidentProblemId} slot={incident.slot} onProblemChange={setIncidentProblemId} onSlotChange={slot => setIncident(v => ({ ...v, slot: slot as 'STABLE' | 'EVOLVING' }))}/><label>严重程度<Select value={incident.severity} onChange={e => setIncident(v => ({ ...v, severity: e.target.value }))}><option value="INFO">提示</option><option value="MINOR">轻微</option><option value="MAJOR">重要</option><option value="CRITICAL">严重（立即停售）</option></Select></label><label>问题类型<Input value={incident.type} onChange={e => setIncident(v => ({ ...v, type: e.target.value }))}/></label><label>影响说明<Textarea rows={5} value={incident.description} onChange={e => setIncident(v => ({ ...v, description: e.target.value }))}/></label></div></FormDialog>
    <DetailDialog isOpen={manifest !== null} onClose={() => { setManifest(null); setManifestPolicy('') }} title="授权数据清单" description={manifestTitle}>{manifest !== null && <ManifestSummary value={manifest} updatePolicy={manifestPolicy} />}</DetailDialog>
  </PageFrame>
}
