import { Router } from 'express'
import { ProblemContracts } from '@oi-manager/contracts'
import { authenticate } from '../../middleware/auth'
import { asyncHandler } from '../../lib/asyncHandler'
import { parseContractBody, parseContractQuery, sendContractData, sendContractError } from '../../lib/api-contract'
import {
  findManageableProblem,
  getTestGraphWorkspace,
  registerProblemTestcases,
  saveProblemTestGraph,
} from './application/problem-route.service'
import { setProblemTestcaseProtection } from './problem.test-graph.service'

export const problemTestGraphRouter = Router()
function testGraphWireIds(workspace: any) {
  if (!workspace) return workspace
  return {
    ...workspace,
    subtasks: workspace.subtasks.map((subtask: any) => ({
      ...subtask,
      dbId: subtask.dbId == null ? undefined : String(subtask.dbId),
      groups: subtask.groups.map((group: any) => ({
        ...group,
        id: group.id == null ? undefined : String(group.id),
        cases: group.cases.map((item: any) => ({ ...item, testcaseId: String(item.testcaseId) })),
      })),
    })),
    files: workspace.files.map((file: any) => ({ ...file, id: String(file.id) })),
    pairs: workspace.pairs.map((pair: any) => ({
      ...pair, inputFileId: String(pair.inputFileId), outputFileId: String(pair.outputFileId),
      testcaseId: pair.testcaseId == null ? null : String(pair.testcaseId),
    })),
    unmatchedFiles: workspace.unmatchedFiles.map((file: any) => ({ ...file, id: String(file.id) })),
    testcases: workspace.testcases.map((item: any) => ({
      ...item, id: String(item.id), inputFileId: String(item.inputFileId), outputFileId: String(item.outputFileId),
      assignments: item.assignments.map((assignment: any) => ({ ...assignment, groupId: String(assignment.groupId) })),
    })),
  }
}

problemTestGraphRouter.get('/:id/test-graph', authenticate, asyncHandler(async (req, res) => {
  const problem = await findManageableProblem(req.user!, Number(req.params.id))
  if (!problem) return res.status(404).json({ success: false, message: '题目不存在' })
  let query
  try { query = parseContractQuery(ProblemContracts.getTestGraph, req.query) }
  catch (error) { if (sendContractError(error, res)) return; throw error }
  sendContractData(res, ProblemContracts.getTestGraph, testGraphWireIds(await getTestGraphWorkspace(problem.id, query.slot)))
}))

problemTestGraphRouter.post('/:id/test-graph/testcases', authenticate, asyncHandler(async (req, res) => {
  const problem = await findManageableProblem(req.user!, Number(req.params.id))
  if (!problem) return res.status(404).json({ success: false, message: '题目不存在' })
  let body
  try {
    body = parseContractBody(ProblemContracts.registerTestGraphTestcases, req.body)
  } catch (error) {
    if (sendContractError(error, res)) return
    throw error
  }
  const result = await registerProblemTestcases(problem.id, body.pairs, body.source, req.user!.userId)
  if (!result.ok) {
    return res.status(422).json({
      success: false, code: result.code, message: result.issues.join('；'), data: result,
    })
  }
  sendContractData(res, ProblemContracts.registerTestGraphTestcases, testGraphWireIds(result.workspace))
}))

problemTestGraphRouter.patch('/:id/test-graph/testcases/:testcaseId/protection', authenticate, asyncHandler(async (req, res) => {
  const problem = await findManageableProblem(req.user!, Number(req.params.id))
  if (!problem) return res.status(404).json({ success: false, message: '题目不存在' })
  let body
  try {
    body = parseContractBody(ProblemContracts.setTestcaseProtection, req.body)
  } catch (error) {
    if (sendContractError(error, res)) return
    throw error
  }
  const result = await setProblemTestcaseProtection({ problemId: problem.id, testcaseId: Number(req.params.testcaseId), ...body, userId: req.user!.userId })
  if (!result.ok) return res.status(result.code === 'TESTCASE_NOT_FOUND' ? 404 : 422).json({ success: false, code: result.code, message: result.issues.join('；') })
  sendContractData(res, ProblemContracts.setTestcaseProtection, { ...result.testcase, id: String(result.testcase.id) })
}))

problemTestGraphRouter.put('/:id/test-graph', authenticate, asyncHandler(async (req, res) => {
  const problem = await findManageableProblem(req.user!, Number(req.params.id))
  if (!problem) return res.status(404).json({ success: false, message: '题目不存在' })
  let body
  try {
    body = parseContractBody(ProblemContracts.saveTestGraph, req.body)
  } catch (error) {
    if (sendContractError(error, res)) return
    throw error
  }
  const result = await saveProblemTestGraph(problem.id, body, String(req.user!.userId))
  if (!result.ok) {
    return res.status(result.code === 'TEST_GRAPH_STALE' ? 409 : 422).json({
      success: false, code: result.code, message: result.issues?.join('；'), data: result,
    })
  }
  sendContractData(res, ProblemContracts.saveTestGraph, testGraphWireIds(result.graph))
}))
