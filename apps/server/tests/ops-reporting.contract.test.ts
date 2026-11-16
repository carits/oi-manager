import { describe, expect, it, afterEach } from 'vitest'
import {
  OpsReportingEndpointSchema,
  OpsReportingEnvironmentSchema,
  OpsReportingNodeIdSchema,
  OpsReportingTokenSchema,
} from '@oi-manager/contracts'
import { decryptOpsReportingToken, encryptOpsReportingToken } from '../src/lib/opsReportingCrypto'

describe('ops reporting contracts', () => {
  const previousKey = process.env.OPS_REPORTING_ENCRYPTION_KEY

  afterEach(() => {
    if (previousKey === undefined) delete process.env.OPS_REPORTING_ENCRYPTION_KEY
    else process.env.OPS_REPORTING_ENCRYPTION_KEY = previousKey
  })

  it('accepts HTTPS and loopback HTTP while rejecting unsafe URLs', () => {
    expect(OpsReportingEndpointSchema.safeParse('https://ops.example.test/ingest').success).toBe(true)
    expect(OpsReportingEndpointSchema.safeParse('http://127.0.0.1:17480/api/telemetry').success).toBe(true)
    expect(OpsReportingEndpointSchema.safeParse('http://ops.example.test/ingest').success).toBe(false)
    expect(OpsReportingEndpointSchema.safeParse('https://user:pass@ops.example.test/ingest').success).toBe(false)
    expect(OpsReportingEndpointSchema.safeParse('https://ops.example.test/ingest?token=secret').success).toBe(false)
  })

  it('validates target identity and token without accepting control characters', () => {
    expect(OpsReportingEnvironmentSchema.safeParse('production').success).toBe(true)
    expect(OpsReportingNodeIdSchema.safeParse('apiA').success).toBe(true)
    expect(OpsReportingNodeIdSchema.safeParse('../agent').success).toBe(false)
    expect(OpsReportingTokenSchema.safeParse('machine-token-1').success).toBe(true)
    expect(OpsReportingTokenSchema.safeParse('machine-token\n2').success).toBe(false)
  })

  it('encrypts tokens with AES-GCM and never uses plaintext as ciphertext', () => {
    process.env.OPS_REPORTING_ENCRYPTION_KEY = '11'.repeat(32)
    const encrypted = encryptOpsReportingToken('token-value')
    expect(encrypted.ciphertext).not.toBe('token-value')
    expect(decryptOpsReportingToken(encrypted)).toBe('token-value')
  })
})
