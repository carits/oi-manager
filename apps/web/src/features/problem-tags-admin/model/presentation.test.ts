import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { actionLabel, dimensionLabel, dimensions, relationLabel, reviewHref, snapshotSummary, statusLabel, taxonomyStatusLabel } from './presentation'

describe('标签管理呈现与集成边界', () => {
  it('严格使用规范的六维名称', () => { expect(dimensions.map(item => item.label)).toEqual(['知识', '问题结构', '解题技术', '思维模式', '任务类型', '学习用途']) })
  it('未知值与对象原型键均安全降级', () => {
    for (const mapper of [actionLabel, dimensionLabel, relationLabel, statusLabel, taxonomyStatusLabel]) for (const unknown of ['FUTURE_INTERNAL_VALUE', 'toString', '__proto__']) {
      expect(typeof mapper(unknown)).toBe('string'); expect(mapper(unknown)).not.toContain(unknown)
    }
  })
  it('审计仅展示业务快照和关联名称，不泄漏内部字段', () => {
    const summary = snapshotSummary({ name: '动态规划', parentName: '基础知识', mergedIntoName: '状态表示', objectType: 'tag_definition', id: 44, idempotencyKey: 'secret', fingerprint: 'hash', status: 'ACTIVE', dimension: 'K', definition: '定义', inclusionCriteria: '适用', exclusionCriteria: '排除', examples: ['示例'], items: [{ prerequisiteName: '递归', relationType: 'REQUIRED', evidence: { statement: '先掌握递归' } }] })
    expect(summary).toContainEqual({ label: '目录父标签', text: '基础知识' })
    expect(summary).toContainEqual({ label: '必需前置', text: '递归：先掌握递归' })
    expect(JSON.stringify(summary)).not.toMatch(/secret|hash|tag_definition|44/)
  })
  it('队列只读现有core接口，直达原标签审核区', () => {
    const api = readFileSync(new URL('../api/problemTagsAdminApi.ts', import.meta.url), 'utf8')
    const page = readFileSync(new URL('../ui/ProblemTagsAdminPage.tsx', import.meta.url), 'utf8')
    expect(api).toContain('ProblemTagContracts.reviewQueue')
    expect(api).toContain("'/api/problem-tags/review-queue?'")
    expect(api).not.toContain('/evaluate')
    expect(api).not.toContain('APPROVED')
    expect(page).toContain('queue.data.total')
    expect(reviewHref(149)).toContain('/platform-admin/problems/149/manage?section=tags')
    expect(reviewHref(149)).toContain('returnTo=')
    for (const [role, workspace] of [['super_admin', '/admin'], ['platform_admin', '/platform-admin']]) {
      const target = new URL(reviewHref(149, role), 'https://example.invalid')
      expect(target.pathname).toBe(`${workspace}/problems/149/manage`)
      expect(target.searchParams.get('section')).toBe('tags')
      expect(target.searchParams.get('returnTo')).toBe(`${workspace}/problem-tags`)
    }
    expect(page).toContain('reviewHref(item.problemId, user?.accountRole)')
    expect(page).toContain("user?.accountRole === 'platform_admin' || user?.accountRole === 'super_admin'")
  })
  it('后台API只使用平台Client与共享运行时Contract', () => {
    const source = readFileSync(new URL('../api/problemTagsAdminApi.ts', import.meta.url), 'utf8')
    expect(source).toContain('platformClient.queryContract')
    expect(source).toContain('platformClient.mutateContract')
    expect(source).not.toMatch(/\bfetch\(/)
  })
  it('编辑与关系表单具备关闭、导航保护和版本基准，不被列表刷新初始化', () => {
    for (const file of ['TagEditor', 'TaxonomyEditor', 'PrerequisitesEditor', 'LifecycleDialog']) {
      const source = readFileSync(new URL(`../ui/${file}.tsx`, import.meta.url), 'utf8')
      expect(source).toContain('useUnsavedChanges')
      expect(source).toContain('FormDialog')
      expect(source).toContain('expectedUpdatedAt')
      expect(source).not.toContain('useEffect')
    }
  })
  it('详情展示目录、合并目标和独立K依赖，包括只读体系', () => {
    const details = readFileSync(new URL('../ui/TagDetails.tsx', import.meta.url), 'utf8')
    expect(details).toContain('current.parentId'); expect(details).toContain('current.mergedIntoId')
    expect(details).toContain("current.dimension === 'K'"); expect(details).toContain('api.prerequisites(id)')
    expect(details).not.toContain('api.setPrerequisites')
  })
  it('编辑体系和依赖固定打开时快照，不随后台刷新改变版本基准', () => {
    const page = readFileSync(new URL('../ui/ProblemTagsAdminPage.tsx', import.meta.url), 'utf8')
    const editor = readFileSync(new URL('../ui/PrerequisitesEditor.tsx', import.meta.url), 'utf8')
    expect(page).toContain('setTaxonomyEditor({ taxonomy: current })')
    expect(editor).toContain('const [data] = useState(loaded)')
  })
})
