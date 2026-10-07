import path from 'node:path'
import { fixture } from './batch-a-fixture.mjs'
const name = path.basename(process.argv[2] || '')
if (!['verify-incident-evidence.sh', 'verify-operations-observability.sh'].includes(name)) throw new Error('Unsupported operations verifier')
const f = fixture()
try {
  const result = f.run('scripts/' + name, {
    INCIDENT_VERIFY_FIXTURE: '1', OPERATIONS_OBSERVABILITY_FIXTURE: '1',
  })
  process.stdout.write(result.stdout || '')
  process.stderr.write(result.stderr || '')
  if (result.error) console.error(result.error.message)
  process.exitCode = result.status ?? 1
} finally { f.cleanup() }
