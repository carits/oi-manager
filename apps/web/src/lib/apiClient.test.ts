import { afterEach, describe, expect, it, vi } from 'vitest'
import { ApiError, accountClient, apiClient, organizationClient, parseApiResponse } from './apiClient'
import { AssignmentContracts } from '@oi-manager/contracts'

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('parseApiResponse', () => {
  it('keeps the deadline active while a response body is stalled', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url, options) => new Response(new ReadableStream({
      start(controller) {
        options?.signal?.addEventListener('abort', () => controller.error(new DOMException('aborted', 'AbortError')), { once: true })
      },
    }), { status: 200 }))
    const result = await apiClient.get('/slow-body', { timeout: 20 })
    expect(result).toMatchObject({ success: false, errorKind: 'timeout' })
  })

  it('distinguishes external cancellation during body reading and never retries writes', async () => {
    const controller = new AbortController()
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url, options) => new Response(new ReadableStream({
      start(stream) {
        options?.signal?.addEventListener('abort', () => stream.error(options.signal?.reason), { once: true })
      },
    }), { status: 200 }))
    const pending = apiClient.mutate('/write', 'POST', { requestKey: 'unchanged' }, { signal: controller.signal, timeout: 1000 })
    await new Promise(resolve => setTimeout(resolve, 1))
    controller.abort(new Error('navigation'))
    expect(await pending).toMatchObject({ ok: false, error: { kind: 'cancelled' } })
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('successfully reads a complete body within its deadline', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({ success: true, data: { id: 1 } }), { status: 200 }))
    expect(await apiClient.get('/complete-body', { timeout: 1000 })).toMatchObject({ success: true, data: { id: 1 } })
  })

  it('validates successful payloads against the shared endpoint contract', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({
      success: true,
      data: { recipients: [], problems: [], statusCounts: {}, participationCounts: { total: 0, submitted: 0, unsubmitted: 0 }, pagination: { page: 1, pageSize: 40, total: 0, totalPages: 0 } },
    }), { status: 200, headers: { 'Content-Type': 'application/json' } }))
    await expect(apiClient.queryContract(
      AssignmentContracts.progress,
      '/api/assignments/a/progress',
    )).resolves.toMatchObject({ recipients: [], problems: [] })
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('rejects a successful HTTP payload that violates its endpoint contract', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({
      success: true,
      data: { recipients: 'not-an-array', problems: [] },
    }), { status: 200, headers: { 'Content-Type': 'application/json' } }))
    await expect(apiClient.queryContract(
      AssignmentContracts.progress,
      '/api/assignments/a/progress',
      { retry: false },
    )).rejects.toMatchObject({ name: 'ApiError', kind: 'invalid_response', retryable: false })
  })

  it('refuses an invalid mutation before issuing a network request', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch')
    const result = await apiClient.mutateContract(
      AssignmentContracts.manualCompletion,
      '/api/assignments/a/progress/p/manual-completion',
      { completed: true, reason: '', expectedVersion: 0 },
    )
    expect(result.ok).toBe(false)
    expect(fetchMock).not.toHaveBeenCalled()
  })
  it('uses cookie-only browser authentication and keeps account APIs out of the organization context', async () => {
    vi.stubGlobal('window', {
      location: { pathname: '/org/org-school/overview' },
      dispatchEvent: vi.fn(),
    })
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({ success: true, data: {} }), { status: 200, headers: { 'Content-Type': 'application/json' } }))
    await accountClient.get('/api/chat/unread')
    const options = fetchMock.mock.calls[0][1] as RequestInit
    expect(options.headers).not.toHaveProperty('Authorization')
    expect(options.headers).not.toHaveProperty('X-OI-Organization-ID')
  })

  it('can send anonymous telemetry without account or workspace headers', async () => {
    vi.stubGlobal('window', {
      location: { pathname: '/org/org-secret/problems' },
      dispatchEvent: vi.fn(),
    })
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ success: true }), {
        status: 202,
        headers: { 'Content-Type': 'application/json' },
      }),
    )

    await apiClient.post('/api/telemetry/client-errors', { message: 'probe' }, {
      anonymous: true,
      credentials: 'omit',
    })

    const options = fetchMock.mock.calls[0][1] as RequestInit
    expect(options.credentials).toBe('omit')
    expect(options.headers).not.toHaveProperty('Authorization')
    expect(options.headers).not.toHaveProperty('X-OI-Organization-ID')
  })

  it('preserves structured HTTP errors', async () => {
    const response = new Response(
      JSON.stringify({
        success: false,
        message: '未授权',
        code: 'AUTH_REQUIRED',
      }),
      {
        status: 401,
        headers: { 'Content-Type': 'application/json' },
      },
    )

    await expect(parseApiResponse(response)).resolves.toMatchObject({
      success: false,
      status: 401,
      message: '登录已失效，请重新登录。',
      code: 'AUTH_REQUIRED',
    })
  })

  it('handles empty successful responses', async () => {
    const result = await parseApiResponse(new Response(null, { status: 204 }))
    expect(result).toMatchObject({ success: true, status: 204 })
  })

  it('keeps HTML proxy errors as HTTP errors instead of network errors', async () => {
    const result = await parseApiResponse(
      new Response('Bad Gateway', {
        status: 502,
        headers: { 'Content-Type': 'text/html' },
      }),
    )
    expect(result).toMatchObject({
      success: false,
      status: 502,
      message: '服务暂时不可用，请稍后重试。',
      debugMessage: 'Bad Gateway',
    })
  })

  it('classifies malformed successful payloads as invalid responses', async () => {
    const result = await parseApiResponse(
      new Response('<html>unexpected</html>', {
        status: 200,
        headers: {
          'Content-Type': 'text/html',
          'X-Request-ID': 'request-123',
        },
      }),
    )

    expect(result).toMatchObject({
      success: false,
      status: 200,
      errorKind: 'invalid_response',
      requestId: 'request-123',
    })
  })

  it('uses Retry-After to explain a rate limit response', async () => {
    const result = await parseApiResponse(
      new Response(JSON.stringify({
        success: false,
        message: 'generic rate limit message',
      }), {
        status: 429,
        headers: {
          'Content-Type': 'application/json',
          'Retry-After': '12',
        },
      }),
    )

    expect(result).toMatchObject({
      success: false,
      status: 429,
      message: '请求过于频繁，请在 12 秒后重试',
    })
  })

  it('throws an ApiError for failed reads and does not retry a 403', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ success: false, message: 'forbidden' }), {
        status: 403,
        headers: { 'Content-Type': 'application/json' },
      }),
    )

    await expect(apiClient.query('/api/private')).rejects.toMatchObject({
      name: 'ApiError',
      kind: 'http',
      status: 403,
      retryable: false,
    } satisfies Partial<ApiError>)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('uses the explicitly selected organization instead of URL-derived context', async () => {
    vi.stubGlobal('window', {
      location: { pathname: '/org/wrong-organization/overview' },
      dispatchEvent: vi.fn(),
    })
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ success: true, data: {} }), { status: 200 }),
    )
    await organizationClient('expected-organization').get('/api/teams')
    const options = fetchMock.mock.calls[0][1] as RequestInit
    expect(options.headers).toMatchObject({ 'X-OI-Organization-ID': 'expected-organization' })
  })

  it('evicts only an unavailable organization workspace for explicit organization access errors', async () => {
    const dispatchEvent = vi.fn()
    vi.stubGlobal('window', { location: { pathname: '/org/org-a/overview' }, dispatchEvent })
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({
      success: false, code: 'ORGANIZATION_ACCESS_DENIED', message: 'forbidden',
    }), { status: 403, headers: { 'Content-Type': 'application/json' } }))
    await apiClient.get('/api/private')
    expect(dispatchEvent).toHaveBeenCalledTimes(1)
    expect(dispatchEvent.mock.calls[0][0]).toMatchObject({
      detail: { code: 'ORGANIZATION_ACCESS_DENIED', organizationId: 'org-a' },
    })
  })

  it('tags explicit organization failures with the request workspace, not the current URL workspace', async () => {
    const dispatchEvent = vi.fn()
    vi.stubGlobal('window', { location: { pathname: '/org/org-b/overview' }, dispatchEvent })
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({
      success: false, code: 'ORGANIZATION_NOT_AVAILABLE', message: 'gone',
    }), { status: 404, headers: { 'Content-Type': 'application/json' } }))
    await organizationClient('org-a').get('/api/private')
    expect(dispatchEvent.mock.calls[0][0]).toMatchObject({
      detail: { code: 'ORGANIZATION_NOT_AVAILABLE', organizationId: 'org-a' },
    })
  })

  it('does not evict account pages or generic forbidden resources', async () => {
    const dispatchEvent = vi.fn()
    vi.stubGlobal('window', { location: { pathname: '/account/profile' }, dispatchEvent })
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({
      success: false, code: 'ORGANIZATION_ACCESS_DENIED', message: 'forbidden',
    }), { status: 403, headers: { 'Content-Type': 'application/json' } }))
    await apiClient.get('/api/private')
    expect(dispatchEvent).not.toHaveBeenCalled()
  })

  it('retries one early 5xx response within the same deadline', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ success: false, message: 'temporary' }), {
          status: 503,
          headers: { 'Content-Type': 'application/json' },
        }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ success: true, data: { value: 1 } }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      )

    await expect(apiClient.query('/api/retry')).resolves.toEqual({ value: 1 })
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('aborts a read when its total deadline expires', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation((_input, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          reject(new DOMException('Aborted', 'AbortError'))
        })
      }),
    )

    await expect(
      apiClient.query('/api/slow', { timeout: 25, retry: false }),
    ).rejects.toMatchObject({
      name: 'ApiError',
      kind: 'timeout',
      retryable: false,
    } satisfies Partial<ApiError>)
  })

  it('classifies caller cancellation separately from timeout', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation((_input, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          reject(new DOMException('Aborted', 'AbortError'))
        })
      }),
    )
    const controller = new AbortController()
    const promise = apiClient.query('/api/cancelled', {
      signal: controller.signal,
      retry: false,
    })
    controller.abort()

    await expect(promise).rejects.toMatchObject({
      name: 'ApiError',
      kind: 'cancelled',
      retryable: false,
    } satisfies Partial<ApiError>)
  })

  it('downloads authenticated files with the session cookie contract', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response('fixture', {
        status: 200,
        headers: {
          'Content-Disposition': 'attachment; filename="fixture.txt"',
          'X-Request-ID': 'download-1',
        },
      }),
    )

    const result = await apiClient.download('/api/files/fixture/download')
    expect(await result.blob.text()).toBe('fixture')
    expect(result.contentDisposition).toContain('fixture.txt')
    expect(result.requestId).toBe('download-1')
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/files/fixture/download',
      expect.objectContaining({ credentials: 'include' }),
    )
  })

  it('throws a structured error when a download is rejected', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ success: false, message: 'forbidden' }), {
        status: 403,
        headers: { 'Content-Type': 'application/json' },
      }),
    )

    await expect(
      apiClient.download('/api/files/private/download'),
    ).rejects.toMatchObject({
      name: 'ApiError',
      status: 403,
      retryable: false,
    } satisfies Partial<ApiError>)
  })
})
