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
    { label: '样例', value: '样例参与执行，分值为零。' },
    { label: '生成和检查', value: '生成器写出输入，输入检查程序读取并检查输入，标准答案程序读取输入并写出预期输出。OI 子任务判定读取通过检查的输入。' },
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
