'use client'

import { useState } from 'react'
import { Button } from '@/components/ui/Button'
import { copyText } from '@/lib/clipboard'
import type { ProblemManagementSection } from '../model/problemManagementRouting'
import styles from './ProblemForm.unified.module.css'

export type ProblemTechnicalRow = { label: string; value: string }

const descriptions: Record<ProblemManagementSection, ProblemTechnicalRow[]> = {
  content: [{ label: '题面与样例', value: '题面版本单独保存。样例从测试数据中读取，参与评测并单独展示结果。' }],
  judge: [{ label: '配置生效', value: '应用成功后使用新版评测规则。在用的数据会等待安全切换。' }],
  testdata: [
    { label: '上传文件', value: '每个测试点上传一对同名文件：输入使用 .in，答案使用 .out 或 .ans。也可以上传包含这些文件的 ZIP。导入不会覆盖已有文件，系统会为新文件分配新的数字编号。' },
    { label: '样例', value: '样例也会执行输入检查、标准答案和答案比较，但只用于反馈，分值固定为 0，不会进入正式数据计分。' },
    { label: '生成顺序', value: '已有输入：输入文件 → 输入检查 → 标准答案。使用生成器：生成器 → 输入检查 → 标准答案。OI 题还会在之后执行子任务判定。任一步失败，该测试点不会成为可采用数据。' },
    { label: '生成任务', value: '任务会固定创建时选中的程序版本。完成后只可选择“检查通过”的测试点采用；OI 题必须同时选择正式分组。重复输入会被去重拦截。' },
    { label: '数据版本', value: '采用生成数据先写入训练增强数据。更新正式数据前，先捕获当前版本，再执行质量检查，最后确认更新；检查期间的新修改不会混入本次更新。' },
  ],
  publish: [{ label: '发布检查', value: '发布使用已保存的题目内容，平台题还需通过平台资格检查。' }],
  tags: [{ label: '维护流程', value: '候选标签通过审核后应用，平台难度按现有标准评定。' }],
  contributions: [{ label: '数据采用', value: '候选数据采用后进入训练增强数据，正式数据通过测试数据版本区更新。' }],
}

export function ProblemTechnicalDetails({ rows, section }: { rows: ProblemTechnicalRow[]; section: ProblemManagementSection }) {
  const [copyStatus, setCopyStatus] = useState('')
  const visibleRows = [...descriptions[section], ...rows]
  const copy = async () => {
    try {
      await copyText(visibleRows.map(({ label, value }) => label + '\n' + value).join('\n\n'))
      setCopyStatus('已复制技术详情')
    } catch { setCopyStatus('复制失败，可选择上方文字手动复制') }
  }
  return <details className={styles.technicalDetails}>
    <summary>技术详情</summary>
    <dl>{visibleRows.map(({ label, value }, index) => <div key={label + index}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
    <Button variant="outline" onClick={() => void copy()}>复制给 AI</Button>
    {copyStatus && <span role="status">{copyStatus}</span>}
  </details>
}
