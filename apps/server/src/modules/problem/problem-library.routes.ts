import { Router } from 'express'
import { ProblemContracts } from '@oi-manager/contracts'
import { authenticate } from '../../middleware/auth'
import { sendContractData } from '../../lib/api-contract'
import { asyncHandler } from '../../lib/asyncHandler'
import { getLibraryDirectory } from './application/problem-crud.service'

export const problemLibraryRouter = Router()
problemLibraryRouter.get(
  '/',
  authenticate,
  asyncHandler(async (req, res) => {
    sendContractData(res, ProblemContracts.libraries, await getLibraryDirectory(req.user!))
  }),
)
