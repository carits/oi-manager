'use client'

import { useCallback } from 'react'
import useSWR from 'swr'
import apiClient, { ApiError } from '@/lib/apiClient'
import { toResourceState } from '@/lib/resource'

interface UseResourceOptions<T> {
  enabled?: boolean
  fallbackData?: T
  keepPreviousData?: boolean
  dedupingInterval?: number
  refreshInterval?: number
  isEmpty?: (data: T) => boolean
  onSuccess?: (data: T) => void
  sessionKey?: string | null
}

function defaultIsEmpty<T>(data: T): boolean {
  return data == null || (Array.isArray(data) && data.length === 0)
}

export function useResource<T>(
  key: string | null,
  options: UseResourceOptions<T> = {},
) {
  const enabledKey = options.enabled === false ? null : key
  const cacheKey = enabledKey
    ? [enabledKey, options.sessionKey || 'anonymous'] as const
    : null
  // SWR shares an in-flight read between subscribers, including a remounted view.
  // Unmounting one subscriber must leave the other subscribers' read intact.
  const fetchResource = useCallback(
    ([endpoint]: readonly [string, string]) => apiClient.query<T>(endpoint),
    [],
  )

  const result = useSWR<T, ApiError>(
    cacheKey,
    fetchResource,
    {
      fallbackData: options.fallbackData,
      keepPreviousData: options.keepPreviousData ?? true,
      revalidateOnFocus: false,
      revalidateOnReconnect: true,
      dedupingInterval: options.dedupingInterval ?? 10000,
      refreshInterval: options.refreshInterval,
      shouldRetryOnError: false,
      ...(options.onSuccess && { onSuccess: options.onSuccess }),
    },
  )

  const isEmpty = options.isEmpty || defaultIsEmpty
  const state = toResourceState(result, isEmpty)

  return {
    ...result,
    state,
    retry: async () => {
      await result.mutate()
    },
  }
}
