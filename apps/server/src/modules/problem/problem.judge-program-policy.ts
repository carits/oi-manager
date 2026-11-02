import type { JwtPayload } from '@oi-manager/shared'

/**
 * Validator uploads made by a global administrator are trusted operational
 * changes. They still must compile and pass protocol preflight, but they do
 * not create a second-person review gate. Set the flag to `false` to restore
 * the review gate for an emergency hardening window.
 *
 * This exception is deliberately limited to `kind=validator`; standard,
 * checker/classifier and generator programs keep the normal review policy.
 */
export function allowsDirectValidatorActivation(user: Pick<JwtPayload, 'accountRole'>, kind: string) {
  return process.env.ADMIN_DIRECT_VALIDATOR_ACTIVATION !== 'false'
    && kind === 'validator'
    && (user.accountRole === 'platform_admin' || user.accountRole === 'super_admin')
}
