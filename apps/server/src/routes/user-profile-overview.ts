import { Router, type Response } from 'express'
import { PersonalProfileContracts } from '@oi-manager/contracts'
import { asyncHandler } from '../lib/asyncHandler'
import { parseContractQuery, sendContractData, sendContractError } from '../lib/api-contract'
import { optionalAuthenticate, isPersonalContext, type AuthRequest } from '../middleware/auth'
import { getPersonalProfileOverview } from '../modules/user/application/personal-profile.service'
import { UserApplicationError, type UserActor } from '../modules/user/application/user.service'

export const userProfileOverviewRouter = Router()

function actor(req: AuthRequest): UserActor | null {
  if (!req.user) return null
  return {
    userId: req.user.userId,
    accountRole: req.user.accountRole,
    organizationId: req.user.organizationId,
    personalContext: isPersonalContext(req.user),
  }
}

userProfileOverviewRouter.get('/:userId/profile/overview', optionalAuthenticate, asyncHandler(async (req: AuthRequest, res: Response) => {
  try {
    parseContractQuery(PersonalProfileContracts.overview, req.query)
    sendContractData(
      res,
      PersonalProfileContracts.overview,
      await getPersonalProfileOverview(actor(req), req.params.userId),
    )
  } catch (error) {
    if (sendContractError(error, res)) return
    if (error instanceof UserApplicationError) {
      res.status(error.statusCode).json({
        success: false,
        ...(error.code ? { code: error.code } : {}),
        message: error.message,
      })
      return
    }
    throw error
  }
}))
