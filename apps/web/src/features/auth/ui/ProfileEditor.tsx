'use client'

import { useState, useEffect, useRef, type CSSProperties } from 'react'
import collisionStyles from './ProfileEditor.collision.module.css'
import unifiedStyles from './ProfileEditor.unified.module.css'
import { Input, Textarea } from '@/components/ui/FormControls'
import { Button } from '@/components/ui/Button'
import { FormField } from '@/components/ui/FormField'
import { useAuth } from '../model/AuthProvider'
import { loadProfilePrivacy, updateAccountProfile, updateProfilePrivacy, uploadAccountAvatar } from '../api/authApi'
import { getAssetUrl } from '@/lib/assets'
import { useToast } from '@/components/ui/Toast'
import { OrganizationImageEditor } from '@/features/organization-branding/ui/OrganizationImageEditor'

export function ProfileEditor() {
  const { user, refreshUser } = useAuth()
  const toast = useToast()
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [uploadingAvatar, setUploadingAvatar] = useState(false)
  const [privacySaving, setPrivacySaving] = useState(false)
  const [avatarSelection, setAvatarSelection] = useState<File | null>(null)
  const [privacy, setPrivacy] = useState({ profile: true, rating: true, practice: true, activity: true, contests: true, submissions: true })
  const fileInputRef = useRef<HTMLInputElement>(null)

  const [form, setForm] = useState({
    email: '',
    phone: '',
    bio: ''
  })

  useEffect(() => {
    if (user) {
      setForm({
        email: user.email || '',
        phone: user.phone || '',
        bio: user.bio || ''
      })
      void loadProfilePrivacy().then(result => {
        setPrivacy(result)
      })
      setLoading(false)
    }
  }, [user])

  const handleChange = (field: string, value: string) => {
    setForm(prev => ({ ...prev, [field]: value }))
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setSaving(true)
    try {
      const result = await updateAccountProfile(form)
      if (result.ok) {
        toast.success('保存成功')
        refreshUser?.()
      } else {
        toast.error(result.error.userMessage || '保存失败')
      }
    } catch (error) {
      toast.error('保存失败')
    } finally {
      setSaving(false)
    }
  }

  const handleAvatarClick = () => {
    fileInputRef.current?.click()
  }

  const handleAvatarChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    setAvatarSelection(file)
    if (fileInputRef.current) fileInputRef.current.value = ''
  }

  if (loading) {
    return <div className={unifiedStyles.u1}><span className={[("resource-skeleton-line"), collisionStyles.u1].filter(Boolean).join(' ')}  aria-label="内容正在准备" /></div>
  }

  const getInitial = () => {
    return user?.username?.charAt(0)?.toUpperCase() || '?'
  }
  const avatarStyle = user?.avatar
    ? { '--profile-avatar': `url(${getAssetUrl(user.avatar)})` } as CSSProperties
    : undefined

  return (
    <div className={unifiedStyles.u2}>
      {/* 头像区域 */}
      <div className={unifiedStyles.u3}>
        {user?.avatar ? (
          <div className={unifiedStyles.profileAvatar} style={avatarStyle} />
        ) : (
          <div
            className={unifiedStyles.u4}
          >
            {getInitial()}
          </div>
        )}
        <div>
          <Button variant="primary"
            type="button"
            onClick={handleAvatarClick}
            disabled={uploadingAvatar}
          >
            更换头像
          </Button>
          <Input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            onChange={handleAvatarChange}
            className={unifiedStyles.u5}
          />
          <p className={unifiedStyles.u6}>
            选择图片后可调整位置、缩放并预览；确认后上传。头像输出为 512×512。
          </p>
        </div>
      </div>

      {avatarSelection && <OrganizationImageEditor
        kind="avatar"
        file={avatarSelection}
        saveActionLabel="保存头像"
        onClose={() => setAvatarSelection(null)}
        uploadFile={async file => {
          setUploadingAvatar(true)
          try {
            const result = await uploadAccountAvatar(file)
            if (!result.success) throw new Error(result.message || '头像上传失败')
            const fileId = (result.data as { fileId?: unknown }).fileId
            if (typeof fileId !== 'number' || !Number.isSafeInteger(fileId) || fileId <= 0) throw new Error('头像上传响应无效')
            return { id: fileId }
          } finally {
            setUploadingAvatar(false)
          }
        }}
        onUploaded={() => {
          setAvatarSelection(null)
          refreshUser?.()
          toast.success('头像已更新')
        }}
      />}

      {/* 表单区域 */}
      <form onSubmit={handleSubmit} className={unifiedStyles.u7}>
        <FormField label="用户名" hint="账号用户名不可在这里修改；校园真实姓名由各学校身份资料独立管理。">
          <Input
            type="text"
            value={user?.username || ''}
            readOnly
          />
        </FormField>

        <FormField label="邮箱">
          <Input
            type="email"
            value={form.email}
            onChange={(e) => handleChange('email', e.target.value)}
            placeholder="请输入邮箱"
          />
        </FormField>

        <FormField label="手机号">
          <Input
            type="tel"
            value={form.phone}
            onChange={(e) => handleChange('phone', e.target.value)}
            placeholder="请输入手机号"
          />
        </FormField>

        <FormField label="个人简介">
          <Textarea
            value={form.bio}
            onChange={(e) => handleChange('bio', e.target.value)}
            placeholder="请输入个人简介"
            className={unifiedStyles.bioInput}
          />
        </FormField>

        <div className={unifiedStyles.u8}>
          <Button variant="primary"
            type="submit"
            disabled={saving}
          >
            {saving ? '保存中...' : '保存'}
          </Button>
        </div>
      </form>

      <fieldset className={unifiedStyles.privacySettings}>
        <legend>个人主页公开内容</legend>
        <p className={unifiedStyles.privacyHint}>关闭后，其他访问者不会看到对应统计；本人仍可查看。</p>
        {([
          ['profile', '个人资料'],
          ['rating', 'Rating 与比赛表现'],
          ['practice', '练习统计'],
          ['activity', '活动热力图'],
          ['contests', '比赛记录'],
          ['submissions', '提交记录'],
        ] as const).map(([key, label]) => (
          <label key={key} className={unifiedStyles.privacyItem}>
            <Input type="checkbox" checked={privacy[key]} onChange={event => setPrivacy(prev => ({ ...prev, [key]: event.target.checked }))} />
            <span>{label}</span>
          </label>
        ))}
        <Button variant="secondary" type="button" disabled={privacySaving} onClick={async () => {
          setPrivacySaving(true)
          const result = await updateProfilePrivacy(privacy)
          if (result.ok) toast.success('公开设置已保存')
          else toast.error(result.error.userMessage || '公开设置保存失败')
          setPrivacySaving(false)
        }}>
          {privacySaving ? '保存中...' : '保存公开设置'}
        </Button>
      </fieldset>
    </div>
  )
}
