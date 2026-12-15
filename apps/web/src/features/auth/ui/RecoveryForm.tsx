'use client'

import { useState } from 'react'
import Link from 'next/link'
import { Input } from '@/components/ui/FormControls'
import { Button } from '@/components/ui/Button'
import { FormField } from '@/components/ui/FormField'
import { recoverAccount } from '../api/authApi'
import { CaptchaField, type CaptchaAnswer } from './CaptchaField'
import styles from './AuthEntry.module.css'

export function RecoveryForm() {
  const [username, setUsername] = useState('')
  const [recoveryCode, setRecoveryCode] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [captcha, setCaptcha] = useState<CaptchaAnswer | null>(null)
  const [captchaVersion, setCaptchaVersion] = useState(0)
  const [saving, setSaving] = useState(false)
  const [success, setSuccess] = useState(false)
  const [error, setError] = useState('')
  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!captcha) { setError('请完成验证码'); return }
    if (newPassword !== confirmPassword) { setError('两次输入的密码不一致'); return }
    setSaving(true); setError('')
    try {
      const result = await recoverAccount({ username: username.trim(), recoveryCode: recoveryCode.trim(), newPassword, captcha })
      if (result.ok) setSuccess(true)
      else { setError(result.error.userMessage || '恢复失败'); setCaptchaVersion(value => value + 1) }
    } catch { setError('恢复服务暂时不可用'); setCaptchaVersion(value => value + 1) }
    finally { setSaving(false) }
  }
  return <main className={styles.page}><section className={styles.panel}>
    <div className={styles.brand}><img src="/logo.png" alt="Carits 平台" /></div>
    <div className={styles.body}><h1 className={styles.heading}>使用恢复码重设密码</h1>
      {success ? <><p>密码已更新，其他已登录设备需要重新登录。</p><Link prefetch={false} href="/login">返回登录</Link></> : <>
        <p className={styles.muted}>每枚恢复码只能用一次。若恢复码也已遗失，请联系平台人工核验；学校无法仅凭姓名重置平台账号密码。</p>
        <form className={styles.form} onSubmit={event => void submit(event)}>
          <FormField label="用户名" required><Input autoComplete="username" required value={username} onChange={event => setUsername(event.target.value)} /></FormField>
          <FormField label="恢复码" required><Input autoComplete="off" required value={recoveryCode} onChange={event => setRecoveryCode(event.target.value)} /></FormField>
          <FormField label="新密码" required><Input type="password" autoComplete="new-password" required value={newPassword} onChange={event => setNewPassword(event.target.value)} /></FormField>
          <FormField label="确认新密码" required><Input type="password" autoComplete="new-password" required value={confirmPassword} onChange={event => setConfirmPassword(event.target.value)} /></FormField>
          <CaptchaField key={captchaVersion} purpose="recovery" onChange={setCaptcha} />
          {error && <p className={styles.error} role="alert">{error}</p>}
          <Button type="submit" fullWidth loading={saving}>重设密码</Button>
        </form><Link prefetch={false} href="/login">返回登录</Link>
      </>}
    </div>
  </section></main>
}
