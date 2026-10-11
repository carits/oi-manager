import { afterEach, describe, expect, it, vi } from 'vitest'
import { createRequestId } from './requestId'

describe('createRequestId', () => {
  afterEach(() => vi.restoreAllMocks())
  it('uses native randomUUID when available', () => {
    vi.spyOn(globalThis.crypto, 'randomUUID').mockReturnValue('native-id')
    expect(createRequestId()).toBe('native-id')
  })
  it('works when randomUUID is not available', () => {
    vi.spyOn(globalThis.crypto, 'randomUUID').mockReturnValue(undefined as never)
    vi.spyOn(globalThis.crypto, 'getRandomValues').mockImplementation((bytes) => {
      for (let index = 0; index < bytes.length; index += 1) bytes[index] = index
      return bytes
    })
    expect(createRequestId()).toBe('00010203-0405-4607-8809-0a0b0c0d0e0f')
  })
})
