import { spawnSync } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const result = spawnSync('pnpm', ['--filter', 'server', 'exec', 'tsc', '--noEmit', '--pretty', 'false'], {
  cwd: root, encoding: 'utf8', timeout: 240_000, maxBuffer: 64 * 1024 * 1024,
})
if (result.error) throw result.error
const output = `${result.stdout ?? ''}\n${result.stderr ?? ''}`
const errors = []
let lastError = null
for (const line of output.split(/\r?\n/)) {
  const match = /^(src\/[^(]+)\((\d+),(\d+)\): error (TS\d+): (.*)$/.exec(line)
  if (match) {
    lastError = { file: match[1], line: Number(match[2]), code: match[4], message: match[5], context: [] }
    errors.push(lastError)
  } else if (lastError && /^\s{2,}\S/.test(line) && lastError.context.length < 8) {
    lastError.context.push(line.trim())
  }
}
if (result.status !== 0 && errors.length === 0) {
  throw new Error(`TypeScript failed without parseable diagnostics: ${output.slice(-1200)}`)
}
const countBy = field => [...errors.reduce((counts, error) =>
  counts.set(error[field], (counts.get(error[field]) ?? 0) + 1), new Map())]
  .map(([name, count]) => ({ name, count }))
  .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
const detailPrefixes = process.argv.find(arg => arg.startsWith('--detail-prefix='))
  ?.slice('--detail-prefix='.length).split(',')
console.log(JSON.stringify({ serverTypecheckPassed: result.status === 0,
  errorCount: errors.length, affectedFiles: new Set(errors.map(error => error.file)).size,
  byCode: countBy('code'), hottestFiles: countBy('file').slice(0, 30),
  ...(detailPrefixes ? { details: errors.filter(error => detailPrefixes.some(prefix => error.file.startsWith(prefix))).slice(0, 120) } : {}),
  status: result.status === 0 ? 'PASS' : 'NUMERIC_ID_INTEGRATION_INCOMPLETE',
}, null, 2))
