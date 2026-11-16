import fs from 'node:fs'
import path from 'node:path'

const root = path.resolve(import.meta.dirname, '..')
const sourceRoot = path.join(root, 'apps', 'server', 'src')

// TestdataFile/TestdataObject are the durable identity boundary for local
// evaluation data.  Writes must go through the testdata domain/application
// services so hashing, numeric identity, slot references and Judge receipts
// stay in one transaction.  The relay and inventory modules are explicit
// adapters: they are allowed to reconcile an already authenticated remote
// receipt, but are still reviewed by this allowlist rather than by accident.
const allowedFiles = new Set([
  'apps/server/src/modules/testdata/application/testdata.service.ts',
  'apps/server/src/modules/testdata/application/testdata-domain.service.ts',
  'apps/server/src/modules/testdata/application/testdata-inventory.service.ts',
  'apps/server/src/modules/testdata/application/testdata-import.service.ts',
  'apps/server/src/modules/judge/application/judge-local-data-relay.service.ts',
  'apps/server/src/lib/testdata-object-gc.ts',
])

function walk(directory) {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    const target = path.join(directory, entry.name)
    return entry.isDirectory() ? walk(target) : [target]
  })
}

const writePattern = /\b(?:tx|prisma)\.(?:testdataFile|testdataObject)\.(?:create|createMany|upsert|update|updateMany|delete|deleteMany)\s*\(/i
const violations = []

for (const file of walk(sourceRoot).filter(item => item.endsWith('.ts'))) {
  const relative = path.relative(root, file).replaceAll('\\', '/')
  if (allowedFiles.has(relative)) continue
  const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/)
  lines.forEach((line, index) => {
    if (writePattern.test(line)) {
      violations.push(`${relative}:${index + 1}: TestdataFile/TestdataObject writes must use the testdata domain boundary`)
    }
  })
}

console.log(JSON.stringify({ testdataWriteBoundaryViolations: violations.length, violations }, null, 2))
if (violations.length) process.exitCode = 1
