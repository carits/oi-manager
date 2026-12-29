'use client'

import type { CSSProperties } from 'react'
import type { ProfileUserType } from '@oi-manager/contracts'
import unifiedStyles from './UserIdentityLink.unified.module.css'
import Link from 'next/link'
import { UserAvatar, type UserAvatarSize } from '@/components/user/UserAvatar'
import { usePathname } from 'next/navigation'
import { getAssetUrl } from '@/lib/assets'
import { isPersonalPath } from '@/lib/workspacePath'

interface UserIdentityLinkProps {
  id?: string | number | null
  userType?: ProfileUserType | string | null
  name?: string | null
  username?: string | null
  avatar?: string | null
  avatarOnly?: boolean
  inlineAvatarSize?: UserAvatarSize
  showUsername?: boolean
  openInNewTab?: boolean
  currentSuffix?: string
  size?: number
  style?: CSSProperties
  className?: string
}

function normalizeUserId(id?: string | number | null): string | null {
  if (id == null) return null
  const value = String(id).trim()
  return /^[1-9]\d*$/.test(value) ? value : null
}

function normalizeUserType(userType?: string | null, personalMode?: boolean): ProfileUserType {
  if (personalMode || userType === 'user') return 'user'
  if (userType === 'teacher' || userType === 'student') return userType
  if (userType === 'school_principal' || userType === 'organization_admin') return 'teacher'
  return 'user'
}

function organizationIdFromPath(pathname: string): string | null {
  const match = pathname.match(/^\/org\/([1-9]\d*)(?=\/|$)/)
  return match ? match[1] : null
}

function profileHref(id: string, userType: ProfileUserType, organizationId: string | null): string {
  const base = '/profile/' + userType + '/' + id
  return organizationId ? `${base}?organizationId=${organizationId}` : base
}

function displayName(name?: string | null, username?: string | null, personalMode?: boolean): string {
  if (personalMode) return username || name || '用户'
  return name || username || '用户'
}

export function UserIdentityLink({
  id,
  userType,
  name,
  username,
  avatar,
  avatarOnly = false,
  inlineAvatarSize,
  showUsername = false,
  openInNewTab = false,
  currentSuffix,
  size = 40,
  style,
  className,
}: UserIdentityLinkProps) {
  const pathname = usePathname() || ''
  const personalMode = isPersonalPath(pathname)
  const organizationId = personalMode ? null : organizationIdFromPath(pathname)
  const normalizedId = normalizeUserId(id)
  const normalizedType = normalizeUserType(userType, personalMode)
  const label = displayName(name, username, personalMode)
  const href = normalizedId ? profileHref(normalizedId, normalizedType, organizationId) : null
  const avatarStyle = {
    '--identity-size': `${size}px`,
    '--identity-avatar': avatar ? `url(${getAssetUrl(avatar)})` : 'none',
    '--identity-font-size': `${Math.max(12, Math.round(size * 0.4))}px`,
    ...style,
  } as CSSProperties
  const content = avatarOnly && inlineAvatarSize ? (
    <UserAvatar avatar={avatar} name={label} size={inlineAvatarSize} className={className} />
  ) : avatarOnly ? (
    <span
      className={[unifiedStyles.avatar, className].filter(Boolean).join(' ')}
      style={avatarStyle}
      aria-label={label}
    >
      {!avatar && label.charAt(0).toUpperCase()}
    </span>
  ) : (
    <span className={[unifiedStyles.identity, inlineAvatarSize && unifiedStyles.withAvatar, className].filter(Boolean).join(' ')} style={style}>
      {inlineAvatarSize && <UserAvatar avatar={avatar} name={label} size={inlineAvatarSize} decorative />}
      <span className={unifiedStyles.u1}>{label}{currentSuffix || ''}</span>
      {showUsername && username && username !== label && (
        <span className={unifiedStyles.u2}>({username})</span>
      )}
    </span>
  )

  if (!href) return content

  return (
    <Link
      prefetch={false}
      href={href}
      target={openInNewTab ? '_blank' : undefined}
      rel={openInNewTab ? 'noopener noreferrer' : undefined}
      onClick={(event) => event.stopPropagation()}
      className={`${unifiedStyles.u3} ${className || ''}`.trim()}
    >
      {content}
    </Link>
  )
}
