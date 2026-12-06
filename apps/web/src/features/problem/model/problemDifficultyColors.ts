import type { CSSProperties } from 'react'

export type DifficultyCode = `D${number}`

export const difficultyColors: Record<string, { bg: string; text: string }> = {
  D0: { bg: '#C62828', text: '#FFFFFF' },
  D1: { bg: '#C2410C', text: '#FFFFFF' },
  D2: { bg: '#EF6C00', text: '#111827' },
  D3: { bg: '#F9A825', text: '#111827' },
  D4: { bg: '#FDD835', text: '#111827' },
  D5: { bg: '#C0CA33', text: '#111827' },
  D6: { bg: '#7CB342', text: '#111827' },
  D7: { bg: '#2E7D32', text: '#FFFFFF' },
  D8: { bg: '#00796B', text: '#FFFFFF' },
  D9: { bg: '#039BE5', text: '#111827' },
  D10: { bg: '#0277BD', text: '#FFFFFF' },
  D11: { bg: '#1565C0', text: '#FFFFFF' },
  D12: { bg: '#3949AB', text: '#FFFFFF' },
  D13: { bg: '#7B1FA2', text: '#FFFFFF' },
  D14: { bg: '#212121', text: '#FFFFFF' },
}

export function difficultyCode(value?: string | null) {
  const match = String(value || '').match(/^D(?:[0-9]|1[0-4])(?:\s|·|$)/)
  return match ? match[0].trim().split(/[\s·]/)[0] : null
}

export function difficultyColorStyle(value?: string | null): CSSProperties | undefined {
  const color = difficultyColors[difficultyCode(value) || '']
  if (!color) return undefined
  return {
    backgroundColor: color.bg,
    color: color.text,
    border: 'none',
    borderRadius: '4px',
    display: 'inline-flex',
    alignItems: 'center',
    minHeight: '22px',
    padding: '0 8px',
    fontSize: '12px',
    fontWeight: 600,
    lineHeight: 1.2,
  }
}
