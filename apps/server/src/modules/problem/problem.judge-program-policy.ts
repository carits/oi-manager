import type { JwtPayload } from '@oi-manager/shared'

/**
 * Validator uploads made by a global administrator are trusted operational
 * changes. They still must compile and pass protocol preflight, but they do
 * not create a second-person review gate. Set the flag to `false` to restore
 * the review gate for an emergency hardening window.
 *
 * Validator uploads are always covered.  A platform administrator may also
 * opt into direct activation for administrator-managed Standard programs by
 * setting ADMIN_DIRECT_STANDARD_ACTIVATION=true; this keeps the default
 * review gate for ordinary contributor uploads and for checker/classifier/
 * generator programs.
 */
export function allowsDirectValidatorActivation(user: Pick<JwtPayload, 'accountRole'>, kind: string) {
  const isAdmin = user.accountRole === 'platform_admin' || user.accountRole === 'super_admin'
  if (!isAdmin || process.env.ADMIN_DIRECT_VALIDATOR_ACTIVATION === 'false') return false
  if (kind === 'validator') return true
  return kind === 'standard' && process.env.ADMIN_DIRECT_STANDARD_ACTIVATION === 'true'
}

export function programActivationPolicy(user: JwtPayload, kind: string, problem: { libraryScope: string; personalOwnerUserId?: number | null }) {
  if (problem.libraryScope === 'personal') {
    return !user.organizationId && user.userId === problem.personalOwnerUserId ? 'personal_verified' : 'review_required'
  }
  return allowsDirectValidatorActivation(user, kind) ? 'admin_direct_validator' : 'review_required'
}
