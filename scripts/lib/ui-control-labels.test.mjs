import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
import { findUnlabeledControls } from './ui-control-labels.mjs'

test('识别嵌套标签、htmlFor、FormField及标题关联', () => {
  assert.deepEqual(findUnlabeledControls(`<>
    <label>姓名<Input /></label>
    <label htmlFor="scope">范围</label><Select id="scope" />
    <FormField label="题目"><Input /></FormField>
    <h3 id="note-title">解题思路</h3><Textarea aria-labelledby="note-title" />
    <Textarea aria-label="比赛记录" />
  </>`), [])
})

test('一个已命名控件不能掩盖其他控件缺失名称', () => {
  assert.deepEqual(findUnlabeledControls(`<>
    <Input aria-label="姓名" />
    <Input placeholder="只靠占位文字" />
    <label htmlFor="wrong">错误关联</label><Select id="actual" />
    <Textarea aria-label="" />
  </>`), [
    { control: 'Input', line: 3 },
    { control: 'Select', line: 4 },
    { control: 'Textarea', line: 5 },
  ])
})

test('忽略不可交互隐藏上传入口，但仍检查可见文件控件', () => {
  assert.deepEqual(findUnlabeledControls(`<>
    <Input type="file" hidden />
    <Input type="file" hidden={true} />
    <Input type="hidden" />
    <Input type="file" hidden={false} />
  </>`), [{ control: 'Input', line: 5 }])
})

test('空标签和不存在的标题不构成有效名称', () => {
  assert.equal(findUnlabeledControls('<label><Input /></label>').length, 1)
  assert.equal(findUnlabeledControls('<Input aria-labelledby="missing" />').length, 1)
  assert.equal(findUnlabeledControls('<FormField><Input /></FormField>').length, 1)
  assert.equal(findUnlabeledControls('<label htmlFor="other">姓名<Input id="name" /></label>').length, 1)
})

test('已核实的十七个审计页面保持逐控件有名', () => {
  const files = [
    'components/organization-pages/teacher/contests/page.tsx',
    'components/organization-pages/teacher/school/components/HomeTab.tsx',
    'components/ui/PasswordResetModal.tsx',
    'features/blog/ui/BlogCommunityPanel.tsx',
    'features/contest/ui/components/ContestContentEditorModal.tsx',
    'features/contest/ui/components/ContestProblemDetail.tsx',
    'features/data-market/ui/DataMarketResourcePickers.tsx',
    'features/data-market/ui/DataMarketplace.tsx',
    'features/organization-account/ui/OrganizationLearnerDetailPage.tsx',
    'features/organization-account/ui/RegistrationInvitationManagement.tsx',
    'features/organization-branding/ui/OrganizationBrandingSettings.tsx',
    'features/problem/ui/ProblemTagFilters.tsx',
    'features/problem/ui/StatementVersionWorkspace.tsx',
    'features/problem/ui/UserProblemContentPanel.tsx',
    'features/team/ui/TeamEditModal.tsx',
    'features/team/ui/TeamInviteModal.tsx',
    'features/training-session/ui/TrainingSetupDialog.tsx',
  ]
  for (const file of files) {
    const source = fs.readFileSync(new URL(`../../apps/web/src/${file}`, import.meta.url), 'utf8')
    assert.deepEqual(findUnlabeledControls(source, file), [], file)
  }
})
