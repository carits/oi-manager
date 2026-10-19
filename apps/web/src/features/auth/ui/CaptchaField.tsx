'use client'

import { useEffect, useState } from 'react'
import { Input } from '@/components/ui/FormControls'
import { Button } from '@/components/ui/Button'
import { requestCaptcha } from '../api/authApi'
import styles from './AuthEntry.module.css'

export type CaptchaAnswer = { challengeId: string; answer: string }

export function CaptchaField({ purpose, slug, onChange }: {
  purpose: 'register' | 'login' | 'recovery'
  slug?: string
  onChange: (value: CaptchaAnswer | null) => void
}) {
  const [accessible, setAccessible] = useState(false)
  const [version, setVersion] = useState(0)
  const [challengeId, setChallengeId] = useState('')
  const [answer, setAnswer] = useState('')
  const [imageDataUrl, setImageDataUrl] = useState('')
  const [prompt, setPrompt] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let active = true
    setLoading(true)
    setError('')
    setAnswer('')
    setChallengeId('')
    onChange(null)
    void requestCaptcha({ purpose, ...(slug ? { slug } : {}), accessible }).then(result => {
      if (!active) return
      if (!result.ok) { setError(result.error.userMessage || '验证码加载失败'); return }
      setChallengeId(result.data.challengeId)
      setImageDataUrl(result.data.imageDataUrl || '')
      setPrompt(result.data.accessiblePrompt || '')
    }).catch(() => { if (active) setError('验证码加载失败，请重试') })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  // 父级仅提供值回调，重新获取仅由用途、学校和用户操作决定。
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [purpose, slug, accessible, version])

  return <div className={styles.captcha}>
    <label htmlFor="captcha-answer">验证码 <span aria-hidden="true">*</span></label>
    <div className={styles.captchaRow}>
      {loading ? <span role="status">正在获取验证码…</span> :
        error ? <span role="alert">{error}</span> :
        imageDataUrl ? <img src={imageDataUrl} alt="图形验证码，请输入图片中的字符" className={styles.captchaImage} /> :
        <span className={styles.captchaPrompt}>{prompt}</span>}
      <Button type="button" variant="secondary" size="sm" onClick={() => setVersion(value => value + 1)}>换一题</Button>
    </div>
    <Input id="captcha-answer" autoComplete="off" value={answer} required maxLength={16}
      aria-label="验证码答案" onChange={event => {
        const value = event.target.value
        setAnswer(value)
        onChange(challengeId && value ? { challengeId, answer: value } : null)
      }} />
    <Button type="button" variant="ghost" size="sm" onClick={() => setAccessible(value => !value)}>
      {accessible ? '改用图片验证码' : '看不清？使用可访问计算题'}
    </Button>
  </div>
}
