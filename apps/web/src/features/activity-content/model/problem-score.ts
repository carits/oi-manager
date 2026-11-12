export function formatActivityScore(score: number | null | undefined, maxScore: number | null | undefined) {
  if (score == null) return '—'
  if (maxScore == null) return String(score)
  return `${score} / ${maxScore}`
}

export function hasActivityScore(score: number | null | undefined) {
  return score != null
}


export function formatActivityAverageScore(score: number | null | undefined) {
  if (score == null || !Number.isFinite(score)) return '—'
  return Number.isInteger(score) ? String(score) : score.toFixed(1)
}
