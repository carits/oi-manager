'use client'

import { useEffect } from 'react'
import type { JudgeLanguageOptions } from '@oi-manager/contracts'
import { useAuth } from '@/features/auth'
import { useResource } from '@/hooks/useResource'
import { getLanguageLabel } from '@/lib/judge-constants'

const PREFERRED_LANGUAGE_STORAGE_KEY = 'oi-manager:preferred-submission-language'

export function readPreferredSubmissionLanguage(): string {
  if (typeof window === 'undefined') return ''
  try {
    return window.localStorage.getItem(PREFERRED_LANGUAGE_STORAGE_KEY) || ''
  } catch {
    return ''
  }
}

export function savePreferredSubmissionLanguage(language: string): void {
  if (typeof window === 'undefined' || !language) return
  try {
    window.localStorage.setItem(PREFERRED_LANGUAGE_STORAGE_KEY, language)
  } catch {
    // 忽略隐私模式或存储配额限制
  }
}

type LanguageResponse = {
  local?: { submissionLanguages?: JudgeLanguageOptions }
  submissionLanguages?: JudgeLanguageOptions
}

export function problemSubmissionLanguageUrl(problemId: string, usage: 'practice' | 'training', activityId?: string) {
  const query = new URLSearchParams({ usage, includeLanguages: '1' })
  if (activityId) query.set('activityId', activityId)
  return '/api/problems/' + encodeURIComponent(problemId) + '/data-status?' + query.toString()
}

export function useSubmissionLanguageChoices(endpoint: string | null, language: string, onLanguageChange: (value: string) => void) {
  const { sessionKey } = useAuth()
  const resource = useResource<LanguageResponse>(endpoint, { sessionKey, keepPreviousData: false, dedupingInterval: 1000 })
  const data = endpoint && !resource.error
    ? resource.data?.local?.submissionLanguages ?? resource.data?.submissionLanguages
    : undefined
  const selected = data?.languages.includes(language) ?? false
  useEffect(() => {
    if (!selected && data?.languages.length) {
      const preferred = readPreferredSubmissionLanguage()
      const next = preferred && data.languages.includes(preferred) ? preferred : data.defaultLanguage
      if (next) onLanguageChange(next)
    }
  }, [selected, data?.languages, data?.defaultLanguage, onLanguageChange])
  const message = !endpoint ? '该题语言配置暂不可用'
    : resource.error ? '语言读取失败，请重新打开提交框'
    : resource.isLoading ? '正在读取可用语言'
    : data?.reason === 'configuration_invalid' ? '该题语言配置无效，请联系维护者'
    : data?.reason === 'no_common_language' ? '评测节点暂不支持该题配置的语言'
    : data?.reason === 'judge_unavailable' ? '评测节点暂不可用'
    : !data ? '当前没有可用语言' : undefined
  return {
    languageOptions: (data?.languages ?? []).map(value => ({ value, label: getLanguageLabel(value) })),
    languageMessage: message,
    blocked: !selected,
  }
}
