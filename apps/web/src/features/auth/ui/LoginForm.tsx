'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import type { OrganizationEntry } from '@oi-manager/contracts'
import { loadCurrentAccount } from '../api/authApi'
import { redeemRegistrationInvitation } from '@/features/organization-account'
import { CaptchaField, type CaptchaAnswer } from './CaptchaField'
import { Input } from '@/components/ui/FormControls'
import { AlertCircle, LogIn } from 'lucide-react'
import { useRouter } from 'next/navigation'
import { useAuth } from '../model/AuthProvider'
import { Button } from '@/components/ui/Button'
import { FormField } from '@/components/ui/FormField'
import { ENV } from '@/config/env'
import { getRoleHome } from '@/lib/roleAccess'
import { getOrganizationTerms } from '@/lib/organizationTerms'
import { isGlobalAdministrator } from '@/lib/capabilities'
import buttonStyles from '@/components/ui/primitives.module.css'
import styles from './LoginForm.module.css'

export function LoginForm({ nextPath, organizationEntry }: { nextPath?: string; organizationEntry?: OrganizationEntry }) {
  const router = useRouter()
  const { login, isAuthenticated, user } = useAuth()
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [logoFailed, setLogoFailed] = useState(false)
  const [captchaRequired, setCaptchaRequired] = useState(false)
  const [captcha, setCaptcha] = useState<CaptchaAnswer | null>(null)
  const [captchaVersion, setCaptchaVersion] = useState(0)
  const [invitationCode, setInvitationCode] = useState('')
  const [redeeming, setRedeeming] = useState(false)
  const hasOrganizationLogo = Boolean(organizationEntry?.logoUrl && !logoFailed)
  const organizationLabel = getOrganizationTerms(organizationEntry?.organizationType).organization

  useEffect(() => {
    if (!isAuthenticated || !user) return
    if (!organizationEntry) {
      const isGlobalAdmin = isGlobalAdministrator(user.accountRole)
      router.replace(nextPath || (isGlobalAdmin ? getRoleHome(user.accountRole, 'organization') : '/identity'))
      return
    }
    let cancelled = false
    void loadCurrentAccount(organizationEntry.organizationId, { suppressOrganizationUnavailableEvent: true })
      .then(account => {
        if (cancelled) return
        if (account.organizationId !== organizationEntry.organizationId || !account.organizationRole) {
          setError('当前账号不是该' + organizationLabel + '的有效成员')
          return
        }
        router.replace(`/org/${organizationEntry.organizationId}/overview`)
      })
      .catch(() => { if (!cancelled) setError('当前账号尚不能进入该' + organizationLabel + '，请检查成员身份或处理邀请') })
      .finally(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true }
  }, [isAuthenticated, nextPath, organizationEntry?.organizationId, router, user?.userId])

  const handleLogin = async (event: React.FormEvent) => {
    event.preventDefault()
    if (loading) return
    if (captchaRequired && !captcha) { setError('请完成验证码'); return }
    setLoading(true)
    setError('')
    const result = await login(username.trim(), password, captcha || undefined)
    if (!result.success) {
      if (result.code === 'CAPTCHA_REQUIRED') setCaptchaRequired(true)
      if (result.code === 'CAPTCHA_INVALID') { setCaptchaRequired(true); setCaptchaVersion(value => value + 1) }
      setError(result.code === 'CAPTCHA_REQUIRED' ? '请完成验证码后重试' : result.message || '登录失败，请检查用户名和密码')
      setLoading(false)
    }
  }

  const redeem = async () => {
    if (!organizationEntry || !invitationCode.trim()) return
    setRedeeming(true); setError('')
    try {
      const result = await redeemRegistrationInvitation(organizationEntry.slug, invitationCode.trim())
      if (!result.ok) { setError(result.error.userMessage || '邀请码无效或已失效'); return }
      window.location.assign(`/org/${result.data.organizationId}/overview`)
    } catch { setError('邀请码暂时无法核销，请稍后重试') }
    finally { setRedeeming(false) }
  }

  return (
    <main className={styles.page}>
      <section className={styles.panel} aria-labelledby="login-title">
        <div className={styles.brand}>{organizationEntry
          ? hasOrganizationLogo
            ? <img className={styles.logo} src={organizationEntry.logoUrl || undefined} alt={organizationEntry.name} onError={() => setLogoFailed(true)} />
            : <strong className={styles.organizationName}>{organizationEntry.name}</strong>
          : <img className={styles.logo} src="/logo.png" alt="Carits 平台" />}</div>
        <div className={styles.content}>
          {hasOrganizationLogo
            ? <h1 className={styles.visuallyHidden} id="login-title">{organizationEntry!.name}登录</h1>
            : <div className={styles.heading}><h1 className={styles.title} id="login-title">{organizationEntry ? organizationEntry.name : '登录'}</h1><p className={styles.subtitle}>{organizationEntry ? '登录后直接进入这个' + organizationLabel : '使用账号登录后选择身份'}</p></div>}
          <form className={styles.form} onSubmit={handleLogin}>
            <FormField label="用户名" required>
              <Input name="username" type="text" autoComplete="username" value={username} onChange={event => setUsername(event.target.value)} required autoFocus />
            </FormField>
            <FormField label="密码" required>
              <Input name="password" type="password" autoComplete="current-password" value={password} onChange={event => setPassword(event.target.value)} required />
            </FormField>
            {captchaRequired && <CaptchaField key={captchaVersion} purpose="login" onChange={setCaptcha} />}
            {error && <p className={styles.error} role="alert"><AlertCircle size={18} aria-hidden="true" />{error}</p>}
            {error && organizationEntry && <p className={styles.subtitle}>{organizationEntry.joinPolicy === 'open' ? '该' + organizationLabel + '开放注册，可直接注册加入。' : organizationEntry.joinPolicy === 'invite_only' ? '该' + organizationLabel + '仅接受邀请，请联系管理员。' : '该' + organizationLabel + '目前不开放加入。'} <Link href="/personal/organizations">查看我的组织</Link></p>}
            <Button type="submit" size="lg" fullWidth loading={loading} icon={<LogIn size={18} aria-hidden="true" />}>登录</Button>
          </form>
          <Link className={`${buttonStyles.button} ${buttonStyles.buttonPrimary}`} data-size="lg" data-full-width="true"
            href={organizationEntry ? '/' + encodeURIComponent(organizationEntry.slug) + '/register' : '/register'}>
            注册
          </Link>
          {isAuthenticated && organizationEntry && <div className={styles.joinPanel}>
            <p>当前账号尚未加入该组织。持有个人邀请码时，可直接核销，无需重新注册。</p>
            <Input aria-label="个人邀请码" autoComplete="off" value={invitationCode} onChange={event => setInvitationCode(event.target.value)} />
            <Button type="button" loading={redeeming} disabled={!invitationCode.trim()} onClick={() => void redeem()}>使用邀请码加入</Button>
          </div>}
          <p className={styles.subtitle}>
            <Link href="/recover">忘记密码</Link>
          </p>
          {ENV.IS_DEV && <p className={styles.devHint}>开发环境演示账号密码为 123456</p>}
        </div>
      </section>
    </main>
  )
}
