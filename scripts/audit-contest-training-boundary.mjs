import fs from 'node:fs'
import path from 'node:path'

const root = process.cwd()
const failures = []
const walk = dir => fs.existsSync(dir) ? fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
  const full = path.join(dir, entry.name)
  if (entry.isDirectory()) return ['node_modules','dist','.next','.next-e2e'].includes(entry.name) ? [] : walk(full)
  return /\.(ts|tsx|js|mjs)$/.test(entry.name) ? [full] : []
}) : []
const inspect = (dirs, pattern, message) => {
  for (const file of dirs.flatMap(walk)) {
    const text = fs.readFileSync(file, 'utf8')
    if (pattern.test(text)) failures.push(`${path.relative(root, file)}: ${message}`)
  }
}
inspect(['apps/server/src','apps/web/src','packages'], /\/api\/trainings(?:\/|['"`])|['"`]\/trainings\//, 'legacy /trainings API boundary is forbidden')
inspect(['apps/web/src/features/contest'], /\/api\/training-sessions/, 'Contest must not call Training Engine V3')
inspect(['apps/web/src/features/training-session'], /\/api\/contests/, 'Training Engine V3 must not call Contest')
inspect(['apps/server/src/modules/training-engine'], /(?:from|require\()\s*['"][^'"]*modules\/training|from\s+['"]\.\.\/training\//, 'Training Engine V3 must not import the Contest implementation module')

// Activity modules consume the problem-level data gate.  They may add their
// own activity authorization and snapshot/Reader rules, but they must not
// become a second readiness authority.  Keep this check explicit so a new
// activity cannot accidentally bypass the shared problem-data contract.  This
// is a boundary audit for the data lifecycle; it is not an assignment feature
// audit and must not grow activity-specific data management here.
const activityGateFiles = [
  'apps/server/src/modules/assignment/assignment.service.ts',
  'apps/server/src/modules/training-engine/training-engine.service.ts',
  'apps/server/src/modules/contest/contest.submissions.routes.ts',
  'apps/server/src/modules/submission/application/submission-command.service.ts',
]
for (const relative of activityGateFiles) {
  const file = path.join(root, relative)
  if (!fs.existsSync(file)) {
    failures.push(`${relative}: shared problem data gate consumer is missing`)
    continue
  }
  const text = fs.readFileSync(file, 'utf8')
  if (!/evaluateProblemDataSubmission/.test(text) || !/getProblemDataStatus/.test(text)) {
    failures.push(`${relative}: must consume evaluateProblemDataSubmission(getProblemDataStatus(...))`)
  }
}
if (failures.length) { console.error(failures.join('\n')); process.exit(1) }
console.log('Problem data consumer boundary audit passed')
