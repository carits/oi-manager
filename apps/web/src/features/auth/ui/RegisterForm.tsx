'use client'

import { useEffect, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import Link from 'next/link'
import type { OrganizationEntry } from '@oi-manager/contracts'
import { Checkbox, Input } from '@/components/ui/FormControls'
import { Button } from '@/components/ui/Button'
import { FormField } from '@/components/ui/FormField'
import { useAuth } from '../model/AuthProvider'
import { registerAccount } from '../api/authApi'
import { CaptchaField, type CaptchaAnswer } from './CaptchaField'
import { getOrganizationTerms } from '@/lib/organizationTerms'
import styles from './AuthEntry.module.css'

export function RegisterForm({ organizationEntry }: { organizationEntry?: OrganizationEntry }) {
  const { isAuthenticated } = useAuth()
  const searchParams = useSearchParams()
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [joinMode] = useState<'invite' | 'open' | 'approval'>(organizationEntry?.joinPolicy === 'open' ? 'open' : organizationEntry?.joinPolicy === 'approval' ? 'approval' : 'invite')
  const [invitationCode, setInvitationCode] = useState('')
  const [realName, setRealName] = useState('')
  const [message, setMessage] = useState('')
  const [captcha, setCaptcha] = useState<CaptchaAnswer | null>(null)
  const [captchaVersion, setCaptchaVersion] = useState(0)
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null)
  const [next, setNext] = useState('/personal')
  const [acknowledged, setAcknowledged] = useState(false)
  const [logoFailed, setLogoFailed] = useState(false)
  useEffect(() => {
    const invite = searchParams.get('invite') || new URLSearchParams(window.location.hash.replace(/^#/, '')).get('invite')
    if (invite) setInvitationCode(invite)
  }, [searchParams])
  const loginHref = organizationEntry ? '/' + encodeURIComponent(organizationEntry.slug) : '/login'
  const closed = organizationEntry?.joinPolicy === 'closed'
  const organizationLabel = getOrganizationTerms(organizationEntry?.organizationType).organization

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    if (saving) return
    if (password !== confirmPassword) { setError('两次输入的密码不一致'); return }
    if (!captcha) { setError('请完成验证码'); return }
    setSaving(true)
    setError('')
    try {
      const context = organizationEntry
        ? {
            kind: 'organization' as const, slug: organizationEntry.slug,
            join: joinMode === 'open'
              ? { mode: 'open' as const, realName: realName.trim(), requestedRole: 'student' as const, message: message.trim() }
              : joinMode === 'approval'
                ? { mode: 'approval' as const, realName: realName.trim(), requestedRole: 'student' as const, message: message.trim() }
                : { mode: 'invite' as const, invitationCode: invitationCode.trim() },
          }
        : { kind: 'personal' as const }
      const result = await registerAccount({ username: username.trim(), password, captcha, context })
      if (!result.ok) {
        setError(result.error.userMessage || '注册失败，请检查填写内容')
        setCaptcha(null)
        setCaptchaVersion(value => value + 1)
        return
      }
      setRecoveryCodes(result.data.recoveryCodes)
      setNext(result.data.next)
    } catch {
      setError('注册服务暂时不可用，请稍后重试')
      setCaptcha(null)
      setCaptchaVersion(value => value + 1)
    } finally { setSaving(false) }
  }

  return <main className={styles.page}><section className={styles.panel}>
    <div className={styles.brand}>{organizationEntry
      ? organizationEntry.logoUrl && !logoFailed ? <img src={organizationEntry.logoUrl} alt={organizationEntry.name} onError={() => setLogoFailed(true)} /> : <strong>{organizationEntry.name}</strong>
      : <img src="/logo.png" alt="Carits 平台" />}</div>
    <div className={styles.body}>
      <h1 className={styles.heading}>{recoveryCodes ? '请保存账号恢复码' : organizationEntry ? '注册并加入' + organizationLabel : '创建平台账号'}</h1>
      {recoveryCodes ? <>
        <p>以下 8 枚恢复码仅在此时显示，每枚只能使用一次。请离线保存；遗失密码且无恢复码时需由平台人工核验。</p>
        <ul className={styles.codes}>{recoveryCodes.map(code => <li key={code}>{code}</li>)}</ul>
        <Checkbox label="我已安全保存恢复码" checked={acknowledged} onChange={event => setAcknowledged(event.target.checked)} />
        <Button disabled={!acknowledged} onClick={() => window.location.assign(next)}>继续</Button>
      </> : isAuthenticated ? <>
        <p>你已经登录平台账号，无需重新注册。请使用现有账号处理组织邀请码。</p>
        <Link prefetch={false} href={loginHref}>返回{organizationLabel}入口</Link>
      </> : closed ? <>
        <p>该{organizationLabel}目前不开放新成员加入。</p>
        <Link prefetch={false} href={loginHref}>返回组织登录</Link>
      </> : <>
        {organizationEntry && <p className={styles.muted}>已有平台账号可直接登录，无需重复注册。</p>}
        <form className={styles.form} onSubmit={event => void submit(event)}>
          <FormField label="用户名" hint="3～20 位英文字母、数字或下划线" required><Input autoComplete="username" required minLength={3} maxLength={20} pattern="[A-Za-z0-9_]+" value={username} onChange={event => setUsername(event.target.value)} /></FormField>
          <FormField label="密码" required><Input type="password" autoComplete="new-password" required minLength={6} value={password} onChange={event => setPassword(event.target.value)} /></FormField>
          <FormField label="确认密码" required><Input type="password" autoComplete="new-password" required value={confirmPassword} onChange={event => setConfirmPassword(event.target.value)} /></FormField>
          {organizationEntry && <>
            {joinMode === 'open' || joinMode === 'approval' ? <>
              <p className={styles.muted}>{joinMode === 'open' ? '当前' + organizationLabel + '开放注册，完成注册后会立即加入。' : '当前' + organizationLabel + '需要审核，提交注册后会创建加入申请，审核通过后即可进入' + organizationLabel + '。'}</p>
              <FormField label="真实姓名" required><Input required value={realName} onChange={event => setRealName(event.target.value)} /></FormField>
            </> : <FormField label="一次性邀请链接中的邀请码" required><Input required autoComplete="off" value={invitationCode} onChange={event => setInvitationCode(event.target.value)} /></FormField>}
          </>}
          <CaptchaField key={captchaVersion} purpose="register" slug={organizationEntry?.slug} onChange={setCaptcha} />
          {error && <p className={styles.error} role="alert">{error}</p>}
          <Button type="submit" fullWidth loading={saving}>注册</Button>
        </form>
        <p className={styles.muted}>已有账号？<Link prefetch={false} href={loginHref}>直接登录</Link></p>
      </>}
    </div>
  </section></main>
}
