import { pathToFileURL } from 'node:url'
import { createHash } from 'node:crypto'

export const dimensions = [
  ['K', '知识', '理解标准解法需要掌握的算法、数据结构与数学知识。'],
  ['S', '问题结构', '题目研究的对象、对象间关系和数据形态，不描述求解算法。'],
  ['T', '解题技术', '具体题解中可以复用的处理、推导与实现技术。'],
  ['P', '思维模式', '从题意到解法需要识别的可迁移规律及适用边界。'],
  ['Q', '任务类型', '题目要求计算、判断、优化或构造的目标。'],
  ['L', '学习用途', '具体题单或训练中安排该题的教学目的，不是题目永久属性。'],
]
const rows = [
  ['K.ARRAY', '数组基础', '使用下标和连续存储组织有限序列的基础知识。', '标准解法明确需要按下标读写或遍历数组。', '题面出现序列但解法不依赖数组知识时不判定必需。', '遍历数组统计元素；数组边界处理。'],
  ['K.ENUMERATION', '枚举', '按照有限候选集合逐一检查以求得答案的基础算法。', '题解明确给出候选空间与逐项检验过程。', '仅循环读入数据不等于枚举求解。', '枚举合法数对并判断约束。'],
  ['K.SORTING', '排序', '按照比较关系重排元素并利用有序性求解的知识。', '代表性题解依赖排序后的顺序性质。', '答案要求有序输出但无解法证据时不直接判定必需。', '先排序再相邻比较。'],
  ['K.PREFIX_SUM', '前缀和', '预处理前缀聚合量并通过前缀差求区间和的知识。', '题解明确定义前缀量并使用区间相减。', '普通遍历求一次总和不属于前缀和。', '多次静态区间求和。'],
  ['K.BINARY_SEARCH', '二分查找', '在有序空间中利用单调判定缩小候选区间的算法知识。', '题解明确给出查找区间、判定及边界处理。', '仅存在单调关系但未使用二分的替代解法不标必需。', '查找有序数组中首个满足条件的位置。'],
  ['K.DP', '动态规划', '通过状态定义与转移复用重叠子问题结果的算法知识。', '已审核题解给出状态、转移与计算顺序。', '不能根据题目难度或单纯递推外观推断。', '背包状态转移；序列状态转移。'],
  ['K.DP.LINEAR', '线性动态规划', '状态依照线性顺序扩展并从较早位置转移的动态规划知识。', '题解的状态顺序与依赖均体现线性推进。', '树形或区间状态不归为线性动态规划。', '沿序列位置递推最优值。'],
  ['S.SEQUENCE', '序列', '题目对象包含具有明确先后顺序的元素集合。', '题意中的位置、相邻关系或子序列具有业务意义。', '无序集合不能仅因输入顺序存在而标记。', '排列；数组；操作序列。'],
  ['S.STRING', '字符串', '题目研究字符序列及其匹配、顺序或组合关系。', '字符顺序或字符串关系属于题目核心对象。', '仅把字符串作为输入标识符时不使用。', '子串匹配；字典序比较。'],
  ['S.TREE', '树', '题目对象为无环连通图、森林或明确的父子层次结构。', '题意直接定义树边、父子关系、子树或树路径。', '解法临时建立线段树不代表题目结构为树。', '树上路径；根树子树。'],
  ['S.GRAPH', '图', '题目对象为顶点和边所表达的连接或依赖关系。', '题意明确点边关系或可验证的关系建模。', '纯树对象优先使用树标签，不能仅因解法建图重复标记。', '道路网络；有向依赖图。'],
  ['T.OFFLINE', '离线处理', '先收集完整操作或查询，再重排处理以利用整体信息的技术。', '具体题解明确改变查询处理顺序。', '按输入顺序在线回答的方案不属于离线。', '按阈值排序查询后批量处理。'],
  ['T.DIVIDE_CONQUER', '分治处理', '将问题划分为较小部分并合并局部结果的解题技术。', '题解明确划分、递归子问题及合并步骤。', '单纯递归遍历不必然属于分治。', '归并式统计；空间划分求解。'],
  ['T.CONTRIBUTION', '贡献统计', '将总体答案改写为各元素或事件贡献之和的推导技术。', '题解明确说明单项贡献及避免重复计数的方法。', '普通逐项求和而无贡献转化不使用此标签。', '枚举某元素被多少个区间包含。'],
  ['P.MONOTONIC', '识别单调规律', '识别参数变化与可行性或答案变化之间的单调规律。', '证据完整说明触发条件、核心操作、边界与迁移示例。', '仅使用二分代码不能替代单调性证明。', '阈值增大后可行集合只扩不缩。'],
  ['P.LAST_OPERATION', '固定最后一次操作', '从最后一步的必要结构反向缩小问题与决策空间。', '题解证据明确最后操作约束及反向推导边界。', '普通倒序遍历不属于这种思维模式。', '固定最后一次合并后讨论两侧子问题。'],
  ['Q.COUNT', '计数', '任务要求计算满足给定条件的对象或方案数量。', '题面明确询问数量或方案数，包括取模计数。', '求最优值或输出一个可行方案不属于计数。', '统计合法路径数；统计满足约束的数对数。'],
  ['Q.OPTIMIZE', '最优化', '任务要求在合法方案中求最大值、最小值或最优方案。', '题面明确给出目标函数与优化方向。', '仅比较两个数的大小而无目标任务时需人工核对。', '最小代价；最大收益。'],
  ['Q.CONSTRUCT', '构造', '任务要求输出一个满足约束的对象或操作方案。', '输出本身是可验证的序列、图或操作过程。', '只输出是否存在而不提供方案时属于判定。', '构造合法排列；输出操作序列。'],
  ['Q.DECIDE', '判定', '任务要求判断给定条件或可行方案是否存在。', '题面要求回答可行与不可行或等价的真假结论。', '只把判定作为优化算法内部步骤不能改变题目任务类型。', '判断图是否可达；判断排列是否可行。'],
  ['Q.COMPUTE', '数值计算', '任务要求按给定规则计算确定的数值或聚合结果。', '题面要求计算和、差或确定表达式结果。', '计数和最优化任务优先使用各自独立标签。', 'A+B；按照规则计算数列总和。'],
  ['L.INTRO', '首次学习', '在具体教学安排中用于首次理解目标知识与基本模型。', '教学目标明确说明待首次学习的知识与预期能力。', '不能只根据题目简单就赋予全局学习用途。', '本节课首次学习前缀和。'],
  ['L.CONSOLIDATE', '巩固练习', '在已学习知识后练习正确实现与边界处理。', '安排中说明既有知识、练习目标和验收要求。', '陌生模型识别与首次学习不归入此用途。', '练习已学二分查找的边界。'],
  ['L.RECOGNIZE', '算法识别', '在具体安排中训练从题意识别可用算法或模型。', '教学目标聚焦识别依据而非单纯实现。', '直接告知算法的模板练习不属于识别训练。', '混合题单中判断何时使用前缀和。'],
  ['L.TRANSFER', '迁移应用', '将已掌握知识应用到不同表述或新组合场景。', '说明已知模型与新情境之间的迁移目标。', '不能把所有非模板题都视为迁移训练。', '从区间求和迁移到二维矩形统计。'],
  ['L.COMPETITION', '比赛训练', '在具体教学活动中练习时间分配和综合比赛策略。', '明确比赛训练目标、安排与反馈方式。', '题目来源于比赛不等于当前用途是比赛训练。', '限时训练中的选题与检查策略。'],
  ['L.REVIEW', '复习诊断', '在具体安排中检验已有知识保持情况并定位薄弱点。', '写明复习范围、诊断目标和后续反馈方式。', '不能用作学生掌握度或题目难度评分。', '单元复习时检验树遍历知识。'],
]
export const foundationTags = rows.map(([code, name, definition, inclusionCriteria, exclusionCriteria, example]) => ({
  code, dimension: code[0], name, nameEn: null, definition, inclusionCriteria, exclusionCriteria, confusableWith: [], examples: [example],
}))
export const legacyMappings = new Map(foundationTags.flatMap(tag => [[tag.name.toLowerCase(), tag.code], [tag.code.toLowerCase(), tag.code]]).concat([
  ['dp', 'K.DP'], ['dynamic programming', 'K.DP'], ['prefix sum', 'K.PREFIX_SUM'], ['prefix sums', 'K.PREFIX_SUM'],
  ['binary search', 'K.BINARY_SEARCH'], ['sorting', 'K.SORTING'], ['brute force', 'K.ENUMERATION'], ['divide and conquer', 'T.DIVIDE_CONQUER'], ['offline', 'T.OFFLINE'],
]))
const rules = [
  ['Q.COUNT', /(?:number of ways|how many|count the number|方案数|有多少|统计.{0,12}数量)/i],
  ['Q.OPTIMIZE', /(?:maximum|minimum|maximize|minimize|最大|最小)/i],
  ['Q.CONSTRUCT', /(?:construct (?:a|an|the)|构造|输出.{0,10}方案)/i],
  ['Q.DECIDE', /(?:determine whether|decide whether|是否存在|判断是否)/i],
  ['Q.COMPUTE', /(?:calculate|compute the (?:sum|value)|计算.{0,12}(?:和|值)|求.{0,6}之和)/i],
  ['S.STRING', /(?:string|字符串)/i], ['S.TREE', /(?:rooted tree|undirected tree|无根树|有根树|一棵树)/i],
  ['S.SEQUENCE', /(?:sequence of|array of|permutation|序列|排列)/i], ['S.GRAPH', /(?:directed graph|undirected graph|有向图|无向图)/i],
]
export function pilotCandidates(problem) {
  const statement = String(problem.description || '')
  return rules.flatMap(([code, pattern]) => {
    const match = pattern.exec(statement)
    if (!match) return []
    const start = Math.max(0, match.index - 100)
    return [{ code, evidence: { statement: statement.slice(start, Math.min(statement.length, match.index + match[0].length + 160)), importRuleVersion: 'pilot-text-v1', reviewNote: '依据题面文字生成待审核候选，须人工核对语义，不能视为审核结论。' } }]
  }).slice(0, 2)
}
export function selectPilot(problems, limit = 50) {
  const buckets = new Map()
  for (const p of [...problems].sort((a, b) => a.id - b.id)) {
    if (p.status !== 'published' || p.libraryScope !== 'platform') continue
    const key = [p.platform, p.difficulty || '未分级', /mode:\s*oi/i.test(p.judgeConfig || '') ? 'oi' : 'acm'].join('|')
    if (!buckets.has(key)) buckets.set(key, [])
    buckets.get(key).push(p)
  }
  const result = []
  while (result.length < limit && [...buckets.values()].some(items => items.length)) {
    for (const items of buckets.values()) { if (items.length && result.length < limit) result.push(items.shift()) }
  }
  return result
}
async function main() {
  const origin = new URL(process.env.OI_ORIGIN || 'http://120.48.150.34').origin
  const apply = process.argv.includes('--apply')
  if (!process.env.OI_USERNAME || !process.env.OI_PASSWORD) throw new Error('请通过环境变量提供 OI_USERNAME / OI_PASSWORD')
  let cookie = ''
  async function api(path, body, method = body ? 'POST' : 'GET') {
    const response = await fetch(origin + path, { method, headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(30000) })
    if (path === '/api/auth/login') cookie = response.headers.getSetCookie().map(item => item.split(';')[0]).join('; ')
    const result = await response.json()
    if (!response.ok || result.success === false) throw new Error(`${method} ${path}: ${response.status} ${result.code || ''}`)
    return result.data
  }
  await api('/api/auth/login', { username: process.env.OI_USERNAME, password: process.env.OI_PASSWORD })
  const base = '/api/problem-tags-admin'
  let taxonomy = (await api(base + '/taxonomies')).find(item => item.version === 'V1')
  const report = { mode: apply ? 'apply-via-api' : 'dry-run', dictionaryCreated: 0, candidatesCreated: 0, pilot: [], legacy: [], requiresHumanReview: true }
  if (!apply) { console.log(JSON.stringify({ ...report, foundationTags }, null, 2)); return }
  const command = (key, expected) => ({ reason: '初始化六维基础字典及人工审核试点，不批准题目关联', idempotencyKey: 'tags-v1:' + key, ...(expected ? { expectedUpdatedAt: expected } : {}) })
  taxonomy ||= await api(base + '/taxonomies', { ...command('taxonomy:create'), version: 'V1', definitionSnapshot: { title: '题目标签体系 V1', description: '六维语义标签与不可变评价记录；不参与难度、成绩或奖励计算。', dimensions: dimensions.map(([dimension, name, definition]) => ({ dimension, name, definition })) } })
  if (taxonomy.status === 'ARCHIVED') throw new Error('V1 已归档，不能自动恢复')
  const existing = []
  for (let page = 1; ; page++) {
    const result = await api(base + `/tags?taxonomyId=${taxonomy.id}&page=${page}&pageSize=100`)
    existing.push(...result.items)
    if (existing.length >= result.total) break
  }
  const byCode = new Map(existing.map(tag => [tag.code, tag]))
  for (const definition of foundationTags) {
    let tag = byCode.get(definition.code)
    if (tag && (tag.dimension !== definition.dimension || tag.definition !== definition.definition)) throw new Error('已有字典定义不同，请人工核对：' + definition.code)
    if (!tag) { tag = await api(base + '/tags', { ...definition, taxonomyId: taxonomy.id, parentId: definition.code === 'K.DP.LINEAR' ? byCode.get('K.DP').id : null, ...command(definition.code + ':create') }); report.dictionaryCreated++ }
    if (tag.status === 'DRAFT') tag = await api(base + `/tags/${tag.id}/activate`, command(definition.code + ':activate', tag.updatedAt))
    if (tag.status !== 'ACTIVE') throw new Error('字典已废弃或合并，请人工核对：' + definition.code)
    byCode.set(tag.code, tag)
  }
  if (taxonomy.status === 'DRAFT') taxonomy = await api(base + `/taxonomies/${taxonomy.id}/publish`, command('taxonomy:publish', taxonomy.updatedAt))
  const problems = []
  for (let page = 1; ; page++) {
    const result = await api(`/api/problems?library=platform&status=published&page=${page}&pageSize=100`)
    problems.push(...result.data)
    if (page >= result.totalPages) break
  }
  for (const problem of selectPilot(problems)) {
    const current = await api(`/api/problems/${problem.id}/tags`)
    const row = { problemId: problem.id, title: problem.title, candidates: [], note: '' }
    for (const candidate of pilotCandidates(problem)) {
      const tag = byCode.get(candidate.code)
      if (!current.assignments.some(item => item.tagId === tag.id)) {
        await api(`/api/problems/${problem.id}/tags/proposals`, { tagId: tag.id, role: 'SECONDARY', source: 'IMPORTED', evidence: candidate.evidence, idempotencyKey: `tags-v1:pilot:${problem.id}:${tag.code}` })
        report.candidatesCreated++
      }
      row.candidates.push(candidate.code)
    }
    if (!row.candidates.length) row.note = '无可靠文字规则匹配，保留在人工试点清单，不猜测算法或任务类型'
    report.pilot.push(row)
  }
  for (let page = 1; ; page++) {
    const audit = await api(base + `/legacy-audit?page=${page}&pageSize=50`)
    for (const version of audit.items) {
      for (const rawTag of version.rawTags) {
        const code = legacyMappings.get(rawTag.trim().toLowerCase())
        const tag = code ? byCode.get(code) : null
        const mappedTagId = tag && ['K', 'T'].includes(tag.dimension) ? tag.id : null
        const digest = createHash('sha256').update(rawTag).digest('hex').slice(0, 24)
        const result = await api(base + '/legacy-import', {
          solutionVersionId: version.solutionVersionId, rawTag, mappedTagId,
          mappingRuleVersion: 'legacy-exact-v1',
          reason: mappedTagId ? '按旧标签完整原值精确映射为待审核题解候选，不提升为题目必需知识' : '无可靠精确映射或证据不足，保留原值供人工核对',
          idempotencyKey: `tags-v1:legacy:${version.solutionVersionId}:${digest}`,
        })
        report.legacy.push({ solutionVersionId: version.solutionVersionId, problemId: version.problemId, rawTag, ...result })
      }
    }
    report.legacyAudit = audit.stats
    if (page * audit.pageSize >= audit.total) break
  }
  console.log(JSON.stringify(report, null, 2))
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main().catch(error => { console.error(error.message); process.exitCode = 1 })
