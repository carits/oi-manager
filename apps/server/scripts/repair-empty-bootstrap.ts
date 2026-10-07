import 'dotenv/config'
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { PrismaClient } from '@prisma/client'

// 仅恢复本次无业务数据的新装，不用于已有数据库升级。
const prerequisites = ['20260925_training_session_groups_v2', '20260925_training_group_runtime_v2', '20260925_training_stage_group_unified_v2']
const constraintNames = [
  ['TrainingProblemStatementSet', 'TrainingProblemStatementSet_trainingProblemId_fkey', 'TrainingStatementSet_problem_fkey'],
  ['TrainingProblemStatementSnapshot', 'TrainingProblemStatementSnapshot_statementSetId_fkey', 'TrainingStatementSnapshot_set_fkey'],
]
const indexNames = [
  ['RatingBatch_poolId_standingSnapshotId_algorithmCode_algorit_key', 'RatingBatch_pool_snapshot_algorithm_revision_key'],
  ['ProblemJudgeProgramVersion_problemId_lifecycleStatus_create_idx', 'ProblemJudgeProgramVersion_problemId_lifecycleStatus_createdAt_'],
  ['TestSetQualitySnapshot_revisionId_qualityRuleVersion_corpus_key', 'TestSetQualitySnapshot_revisionId_qualityRuleVersion_corpusRevi'],
  ['ProblemQualityAssessment_problemId_ruleVersion_subjectVersi_key', 'ProblemQualityAssessment_problemId_ruleVersion_subjectVersionHa'],
  ['UserProblemContent_problemId_userId_kind_nameKey_idx', 'UserProblemContent_owner_name_idx'],
  ['UserProblemContent_problemId_kind_visibility_deletedAt_idx', 'UserProblemContent_problem_kind_visibility_idx'],
  ['SolutionContentFingerprint_targetType_targetId_algorithmVer_key', 'SolutionContentFingerprint_targetType_targetId_algorithmVersion'],
  ['OrganizationCreationApplication_applicantUserId_status_crea_idx', 'OrganizationCreationApplication_applicantUserId_status_createdA'],
  ['TrainingSessionStrategyDecision_sessionId_participantId_cre_idx', 'TrainingSessionStrategyDecision_sessionId_participantId_created'],
]
function run(args: string[], input?: string) {
  const result = spawnSync('pnpm', ['exec', 'prisma', ...args], { env: process.env, input, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 })
  if (result.status !== 0) throw new Error(`${result.stderr}\n${result.stdout}`.replace(/postgres(?:ql)?:\/\/[^@\s]+@/gi, 'postgresql://***@').slice(-4000))
}
async function main() {
  const url = new URL(process.env.DATABASE_URL || '')
  if (url.pathname !== '/oi_manager_new' || url.searchParams.get('schema') !== 'public') throw new Error('Recovery only accepts the explicitly named new installation database')
  const prisma = new PrismaClient()
  try {
    for (const table of ['User', 'Organization', 'Problem', 'Submission', 'Contest', 'TrainingSession']) {
      const rows = await prisma.$queryRawUnsafe<Array<{ count: bigint }>>(`SELECT count(*) AS count FROM "${table}"`)
      if (Number(rows[0].count) !== 0) throw new Error(`Recovery refused: ${table} contains business data`)
    }
    const history = await prisma.$queryRawUnsafe<Array<{ migration_name: string; checksum: string; finished_at: Date | null; rolled_back_at: Date | null }>>('SELECT migration_name,checksum,finished_at,rolled_back_at FROM "_prisma_migrations"')
    for (const row of history) {
      const source = fs.readFileSync(path.join('prisma/migrations', row.migration_name, 'migration.sql'), 'utf8').replace(/\r\n?/g, '\n')
      if (crypto.createHash('sha256').update(source).digest('hex') !== row.checksum) throw new Error('Recovery refused: migration checksum mismatch')
      if (!row.finished_at && !row.rolled_back_at && !['20260925_drop_legacy_training_domain', '20261004_training_session_type_ioi'].includes(row.migration_name)) throw new Error('Recovery refused: unexpected failed migration')
    }
    const applied = new Set(history.filter(row => row.finished_at && !row.rolled_back_at).map(row => row.migration_name))
    if (applied.has('20261004180000_training_stage_container') && !applied.has('20261004_training_session_type_ioi')) {
      if (!process.argv.includes('--apply')) { console.log(JSON.stringify({ database: 'oi_manager_new', mode: 'check', checkpoint: 'retired-session-type', ready: true })); return }
      // 后运行的历史 IOI 迁移依赖已被容器迁移删除的空列；临时重建其输入，真实执行原 SQL 后再次退役。
      run(['db', 'execute', '--stdin', '--schema', 'prisma/schema.prisma'], `BEGIN;
CREATE TYPE "TrainingEngineSessionType" AS ENUM ('OI', 'GENERAL', 'ACM');
ALTER TABLE "TrainingSession" ADD COLUMN "sessionType" "TrainingEngineSessionType" NOT NULL DEFAULT 'OI';
COMMIT;`)
      const name = '20261004_training_session_type_ioi'
      run(['db', 'execute', '--stdin', '--schema', 'prisma/schema.prisma'], fs.readFileSync(path.join('prisma/migrations', name, 'migration.sql'), 'utf8'))
      run(['db', 'execute', '--stdin', '--schema', 'prisma/schema.prisma'], `BEGIN;
ALTER TABLE "TrainingSession" DROP COLUMN "sessionType";
DROP TYPE "TrainingEngineSessionType";
COMMIT;`)
      run(['migrate', 'resolve', '--rolled-back', name])
      run(['migrate', 'resolve', '--applied', name])
      run(['migrate', 'deploy'])
      run(['migrate', 'status'])
      console.log(JSON.stringify({ database: 'oi_manager_new', mode: 'apply', migrationStatus: 'current' }))
      return
    }
    if (applied.has('20260925_drop_legacy_training_domain') || !applied.has('20260922_training_rule_policy_canonicalization')) throw new Error('Recovery refused: unexpected bootstrap checkpoint')
    if (!process.argv.includes('--apply')) {
      console.log(JSON.stringify({ database: 'oi_manager_new', mode: 'check', emptyBusinessData: true, prerequisites, ready: true }))
      return
    }
    for (const name of prerequisites) {
      if (applied.has(name)) continue
      run(['db', 'execute', '--stdin', '--schema', 'prisma/schema.prisma'], fs.readFileSync(path.join('prisma/migrations', name, 'migration.sql'), 'utf8'))
      run(['migrate', 'resolve', '--applied', name])
    }
    const namesSql = [
      ...constraintNames.map(([table, source, target]) => `ALTER TABLE "${table}" RENAME CONSTRAINT "${source}" TO "${target}";`),
      ...indexNames.map(([source, target]) => `ALTER INDEX "${source}" RENAME TO "${target}";`),
    ].join('\n')
    run(['db', 'execute', '--stdin', '--schema', 'prisma/schema.prisma'], `BEGIN;\n${namesSql}\nCOMMIT;`)
    if (history.some(row => !row.finished_at && !row.rolled_back_at)) run(['migrate', 'resolve', '--rolled-back', '20260925_drop_legacy_training_domain'])
    run(['migrate', 'deploy'])
    run(['migrate', 'status'])
    console.log(JSON.stringify({ database: 'oi_manager_new', mode: 'apply', migrationStatus: 'current' }))
  } finally {
    await prisma.$disconnect()
  }
}
main().catch(error => { console.error(error instanceof Error ? error.message : 'Bootstrap recovery failed'); process.exit(1) })
