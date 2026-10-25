import { problemDifficultyProblemRouter } from './problem-difficulty.routes'
/**
 * Problem Module - Routes Layer
 * 题目模块路由层（路由挂载文件）
 */

import { Router } from 'express'
import { problemCrudRouter } from './problem.crud.routes'
import { problemFilesRouter } from './problem.files.routes'
import { problemNotesRouter } from './problem.notes.routes'
import { problemAiRouter } from './problem.ai.routes'
import { problemSubmissionsRouter } from './problem.submissions.routes'
import { problemJudgeRouter } from './problem.judge.routes'
import { problemUserContentRouter } from './problem.user-content.routes'
import { problemStatementVersionRouter } from './problem.statement-version.routes'
import { problemHackRouter } from './problem.hack.routes'
import { problemTestGraphRouter } from './problem.test-graph.routes'
import { problemTestSetSlotRouter } from './problem.testset-slot.routes'
import { problemJudgeProgramRouter } from './problem.judge-program.routes'
import { problemDataGenerationRouter } from './problem.data-generation.routes'
import { problemCandidateRouter } from './problem.candidate.routes'
import { problemWrongCorpusRouter } from './problem.wrong-corpus.routes'
import { problemSolutionRouter } from '../solution/solution.routes'
import { problemQualityRouter } from './problem.quality.routes'
import { problemContributorRouter } from './problem-contributor.routes'
import { problemTagProblemRouter } from './problem-tags.routes'

export const problemsRouter = Router()

// 挂载子路由
// Global template routes must precede the generic GET /:id problem route.
problemsRouter.use(problemContributorRouter)
problemsRouter.use(problemTagProblemRouter)
problemsRouter.use(problemDifficultyProblemRouter)
problemsRouter.use(problemJudgeProgramRouter)
problemsRouter.use(problemCrudRouter)
problemsRouter.use(problemUserContentRouter)
problemsRouter.use(problemSolutionRouter)
problemsRouter.use(problemStatementVersionRouter)
problemsRouter.use(problemHackRouter)
problemsRouter.use(problemTestGraphRouter)
problemsRouter.use(problemTestSetSlotRouter)
problemsRouter.use(problemDataGenerationRouter)
problemsRouter.use(problemCandidateRouter)
problemsRouter.use(problemWrongCorpusRouter)
problemsRouter.use(problemQualityRouter)
problemsRouter.use(problemFilesRouter)
problemsRouter.use(problemNotesRouter)
problemsRouter.use(problemAiRouter)
problemsRouter.use(problemSubmissionsRouter)
problemsRouter.use(problemJudgeRouter)
