import { StrictMode, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { ReferenceHarnessContext } from './browser-shims'
import { ProblemListEditor, ProblemReferenceLink, type AddProblemReferences, type SelectedProblemReference } from '../../apps/web/src/features/problem-selection'
import { Button } from '../../apps/web/src/components/ui/Button'
import { Select } from '../../apps/web/src/components/ui/FormControls'
import '../../apps/web/src/styles/globals.css'
import {ProblemTransferDialog} from '../../apps/web/src/features/problem/ui/ProblemTransferDialog'
import { ProblemTransferGrants } from '../../apps/web/src/features/problem/ui/ProblemTransferGrants'
import { ProblemTransferBatches } from '../../apps/web/src/features/problem/ui/ProblemTransferBatches'
import './harness.css'

const hosts = ['训练创建', '训练设计', '训练追加', '比赛', '作业', '题单']

function Harness() {
  const [host, setHost] = useState('训练创建')
  const [scope, setScope] = useState('personal')
  const [target, setTarget] = useState('stage-a')
  const [disabled, setDisabled] = useState(false)
  const [visible, setVisible] = useState(true)
  const [mode, setMode] = useState('all')
  const [selected, setSelected] = useState<SelectedProblemReference[]>([])
  const [calls, setCalls] = useState(0)
  const [submits, setSubmits] = useState(0)
  const [blocked, setBlocked] = useState(false)
  const attempts = useRef(0)
  const delayed = useRef<Array<() => void>>([])
  const pathname = scope === 'personal' ? '/personal/training-sessions'
    : scope === 'admin' ? '/admin/contests' : `/org/${scope}/training-sessions`

  const onReplace: AddProblemReferences = async (references, operation) => {
    setCalls(current => current + 1)
    attempts.current += 1
    const attempt = attempts.current
    if (mode === 'delayed') await new Promise<void>(resolve => delayed.current.push(resolve))
    if (!operation.isCurrent()) return { acceptedIds: [] }
    if (mode === 'error') throw new Error('业务暂时不可用，题目列表已保留')
    const accepted = mode === 'partial' && attempt === 1 ? references.slice(0, 1) : references
    setSelected(accepted)
    return {
      acceptedIds: accepted.map(reference => reference.problem.id),
      rejected: references.filter(reference => !accepted.includes(reference)).map(reference => ({ id: reference.problem.id, message: '该题业务配置暂时不可用' })),
    }
  }

  return <ReferenceHarnessContext.Provider value={{ sessionKey: `${scope}:tester`, user: { userId: 'tester', accountRole: scope === 'admin' ? 'super_admin' : 'user' }, pathname }}>
    <main>
      <h1>题目列表编辑器浏览器验证</h1>
      <div className="harness-controls">
        <label>业务入口<Select aria-label="业务入口" value={host} onChange={event => { setHost(event.target.value); setSelected([]); setBlocked(false) }}>{hosts.map(value => <option key={value}>{value}</option>)}</Select></label>
        <label>工作区<Select aria-label="工作区" value={scope} onChange={event => { setScope(event.target.value); setSelected([]); window.history.replaceState(null, '', event.target.value === 'personal' ? '/personal/training-sessions' : event.target.value === 'admin' ? '/admin/contests' : `/org/${event.target.value}/training-sessions`) }}><option value="personal">个人空间</option><option value="org-a">学校 A</option><option value="org-b">学校 B</option><option value="admin">超级管理员</option></Select></label>
        <label>接收模式<Select aria-label="接收模式" value={mode} onChange={event => { setMode(event.target.value); attempts.current = 0 }}><option value="all">全部成功</option><option value="partial">首次部分失败</option><option value="error">业务失败</option><option value="delayed">异步等待</option></Select></label>
        <Button type="button" onClick={() => setDisabled(value => !value)}>切换禁用</Button>
        <Button type="button" onClick={() => setVisible(value => !value)}>切换挂载</Button>
        <Button type="button" onClick={() => { setTarget(value => value === 'stage-a' ? 'stage-b' : 'stage-a'); setSelected([]) }}>切换阶段</Button>
        <Button type="button" onClick={() => { delayed.current.splice(0).forEach(resolve => resolve()) }}>完成异步更新</Button>
        <Button type="button" onClick={() => setSelected(current => [...current, { problem: { id: 'local-carits-A', platform: 'carits', problemId: 'A', title: '题目 carits A' }, alias: 'A' }])}>外部选入 A</Button>
      </div>
      <div id="host" className="harness-host">
        <form onSubmit={event => { event.preventDefault(); setSubmits(current => current + 1) }}>
          {visible && <ProblemListEditor
            key={`${scope}:${target}`}
            contextKey={`${host}:${target}`}
            dataRequirement={host === '比赛' || host === '作业' ? 'stable' : host === '题单' ? 'none' : 'training'}
            references={selected}
            aliasLabel={host === '比赛' || host === '训练创建' ? '别名' : null}
            disabled={disabled}
            onReplace={onReplace}
            onBlockingChange={setBlocked}
          />}
        </form>
      </div>
      <p>更新调用：<output data-testid="add-calls">{calls}</output>；阻塞：<output data-testid="blocked">{String(blocked)}</output>；父表单提交：<output data-testid="form-submits">{submits}</output></p>
      <ul data-testid="selected">{selected.map(reference => <li key={reference.problem.id}>{reference.alias && <span>{reference.alias} </span>}<ProblemReferenceLink problem={reference.problem} /></li>)}</ul>
    </main>
  </ReferenceHarnessContext.Provider>
}

function TransferHarness() {
  const [done,setDone]=useState(false)
  const scope=new URLSearchParams(window.location.search).get('source')
  if (done) return <p role="status">已提交转移申请</p>
  return <ProblemTransferDialog canCopyWithinPersonalLibrary={scope==='personal'} sourceId={23} sourceScope={scope==='personal'||scope==='platform'?scope:'organization'} number="P1001" title="加法"
    onClose={()=>setDone(true)} onCreated={()=>setDone(true)}/>
}
const harnessPath = window.location.pathname
const harness = harnessPath === '/transfer' ? <TransferHarness/>
  : harnessPath === '/transfer-grants' ? <ReferenceHarnessContext.Provider value={{sessionKey:'personal:42',user:{userId:'42',accountRole:'user'},pathname:harnessPath}}><ProblemTransferGrants problemId={23} onClose={() => {}} /></ReferenceHarnessContext.Provider>
  : harnessPath === '/transfer-batches'
    ? <ReferenceHarnessContext.Provider value={{ sessionKey: 'org:42', user: {userId:'42',accountRole:'user'}, pathname:harnessPath }}><ProblemTransferBatches/></ReferenceHarnessContext.Provider>
    : <Harness/>
createRoot(document.getElementById('root')!).render(<StrictMode>{harness}</StrictMode>)
