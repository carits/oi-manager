import 'dotenv/config'
import { prisma } from '../src/prisma'
import { judgeClusterSnapshot } from '../src/modules/judge/application/judge-cluster.service'

judgeClusterSnapshot().then(snapshot => {
  process.stdout.write(JSON.stringify(snapshot) + '\n')
  if (process.argv.includes('--enforce') && snapshot.alerts.length) process.exitCode = 1
}).catch(() => {
  process.stderr.write('JUDGE_CLUSTER_SNAPSHOT_UNAVAILABLE\n')
  process.exitCode = 1
}).finally(() => prisma.$disconnect())
