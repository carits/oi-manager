'use client'

import { useEffect, useState } from 'react'
import { ProblemReadingSurface, type ActivityStatement } from '@/features/activity-content'
import { getAssetUrl } from '@/lib/assets'
import type { AssignmentProblem } from '../model/types'

export function AssignmentProblemReader({ problem, title }: { problem: AssignmentProblem; title: string }) {
  const statements: ActivityStatement[] = problem.statementsSnapshot.map(statement => ({
    id: statement.id,
    label: statement.language || statement.format.toUpperCase(),
    format: statement.format === 'pdf' ? 'pdf' : 'markdown',
    content: statement.content,
    fileUrl: statement.fileUrl,
  }))
  const firstStatementId = statements[0]?.id || null
  const [selectedStatementId, setSelectedStatementId] = useState<string | number | null>(statements[0]?.id || null)
  useEffect(() => setSelectedStatementId(firstStatementId), [firstStatementId, problem.id])
  return <ProblemReadingSurface
    title={title}
    statements={statements}
    selectedStatementId={selectedStatementId}
    onSelectStatement={setSelectedStatementId}
    resourceUrl={getAssetUrl}
  />
}
