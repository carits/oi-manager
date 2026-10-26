'use client'

import { useState } from 'react'
import { Building2, ShieldCheck } from 'lucide-react'
import type { WorkspaceSummary } from '@oi-manager/contracts'
import { UserAvatar, type UserAvatarSize } from '@/components/user/UserAvatar'
import { getAssetUrl } from '@/lib/assets'
import styles from './WorkspaceAvatar.module.css'

export function OrganizationAvatar({ url, logoUrl }: { url?: string | null; logoUrl?: string | null }) {
  const [failedUrls, setFailedUrls] = useState<string[]>([])
  const source = [url, logoUrl].find(value => value && !failedUrls.includes(value))
  return source
    ? <img className={styles.organization} src={getAssetUrl(source)} alt="" onError={() => setFailedUrls(previous => [...previous, source])} />
    : <Building2 size={20} aria-hidden="true" />
}

export function WorkspaceAvatar({ workspace, avatar, username, size = 'md' }: {
  workspace: WorkspaceSummary; avatar?: string | null; username: string; size?: UserAvatarSize
}) {
  if (workspace.type === 'personal') return <UserAvatar avatar={avatar} username={username} size={size} decorative />
  if (workspace.type === 'platform') return <ShieldCheck size={20} aria-hidden="true" />
  return <OrganizationAvatar key={workspace.organizationId} url={workspace.avatarUrl} logoUrl={workspace.logoUrl} />
}
