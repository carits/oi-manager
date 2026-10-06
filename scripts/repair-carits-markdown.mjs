import crypto from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'
import { formatProblemMarkdown } from './lib/problem-markdown-format.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const serverRequire = createRequire(path.join(root, 'apps/server/package.json'))
const args = process.argv.slice(2)
const option = name => {
  const index = args.indexOf(name)
  return index === -1 ? undefined : args[index + 1]
}
const envFile = option('--env-file')
if (!envFile) throw new Error('必须显式指定 --env-file，避免使用错误数据库')
serverRequire('dotenv').config({ path: path.resolve(envFile), quiet: true })
if (!process.env.DATABASE_URL) throw new Error('没有配置数据库')
const { PrismaClient } = serverRequire('@prisma/client')
const prisma = new PrismaClient()
const hash = value => crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex')
const select = {
  id: true, platform: true, problemId: true, title: true, updatedAt: true,
  description: true, solutionMarkdown: true,
  ProblemStatement: {
    orderBy: { id: 'asc' },
    select: { id: true, problemId: true, type: true, format: true, content: true, updatedAt: true },
  },
}

try {
  const rows = await prisma.problem.findMany({ where: { platform: 'carits' }, select, orderBy: { id: 'asc' } })
  let documents = 0
  const plans = rows.map(row => {
    const data = {}
    const statements = []
    const normalize = (value, field) => {
      if (typeof value === 'string' && value.trim()) documents++
      try { return formatProblemMarkdown(value) }
      catch (error) { throw new Error(row.id + ' / ' + field + '：' + error.message) }
    }
    for (const key of ['description', 'solutionMarkdown']) {
      const formatted = normalize(row[key], key)
      if (formatted !== row[key]) data[key] = formatted
    }
    for (const statement of row.ProblemStatement) {
      if (statement.format !== 'markdown') continue
      const content = normalize(statement.content, statement.id)
      if (content !== statement.content) statements.push({ before: statement, content })
    }
    return { before: row, data, statements }
  }).filter(plan => Object.keys(plan.data).length || plan.statements.length)
  const report = {
    scope: { platform: 'carits' },
    problemsChecked: rows.length,
    markdownDocumentsChecked: documents,
    problemsChanged: plans.length,
    documentsChanged: plans.reduce((sum, plan) => sum + Object.keys(plan.data).length + plan.statements.length, 0),
    applied: false,
    changes: plans.map(plan => ({
      problemId: plan.before.id, number: plan.before.problemId, title: plan.before.title,
      fields: Object.keys(plan.data), statementIds: plan.statements.map(item => item.before.id),
      beforeHash: hash(plan.before),
      formattedHash: hash({ data: plan.data, statements: plan.statements.map(item => ({ id: item.before.id, content: item.content })) }),
    })),
  }
  if (args.includes('--apply') && plans.length) {
    const backupDir = option('--backup-dir')
    if (!backupDir) throw new Error('写入必须指定 --backup-dir')
    await fs.mkdir(path.resolve(backupDir), { recursive: true, mode: 0o700 })
    const directory = await fs.stat(path.resolve(backupDir))
    if (directory.mode & 0o077) throw new Error('备份目录必须仅当前用户可读写')
    const backupFile = path.join(path.resolve(backupDir), 'carits-markdown-' + Date.now() + '-' + crypto.randomUUID() + '.json')
    await fs.writeFile(backupFile, JSON.stringify({ schemaVersion: 1, createdAt: new Date(), report, originals: rows }, null, 2), { flag: 'wx', mode: 0o600 })
    report.backupFile = backupFile
    // 一次事务完成内容修复；并发变化或复核不一致时整批回滚。
    await prisma.$transaction(async tx => {
      for (const plan of plans) {
        const before = plan.before
        const updated = await tx.problem.updateMany({
          where: { id: before.id, platform: 'carits', updatedAt: before.updatedAt, description: before.description, solutionMarkdown: before.solutionMarkdown },
          data: { ...plan.data, updatedAt: new Date(Math.max(Date.now(), before.updatedAt.getTime() + 1)) },
        })
        if (updated.count !== 1) throw new Error('题目已被修改，整批已停止：' + before.id)
        for (const item of plan.statements) {
          const updatedStatement = await tx.problemStatement.updateMany({
            where: { id: item.before.id, problemId: before.id, format: 'markdown', updatedAt: item.before.updatedAt, content: item.before.content },
            data: { content: item.content, updatedAt: new Date(Math.max(Date.now(), item.before.updatedAt.getTime() + 1)) },
          })
          if (updatedStatement.count !== 1) throw new Error('题面已被修改，整批已停止：' + item.before.id)
        }
        const actual = await tx.problem.findUniqueOrThrow({ where: { id: before.id }, select })
        for (const key of ['description', 'solutionMarkdown']) {
          if (actual[key] !== (plan.data[key] ?? before[key])) throw new Error('题目正文复核失败：' + before.id)
        }
        for (const item of actual.ProblemStatement) {
          const expected = plan.statements.find(entry => entry.before.id === item.id)?.content ?? before.ProblemStatement.find(entry => entry.id === item.id)?.content
          if (item.content !== expected) throw new Error('题面版本复核失败：' + item.id)
        }
        if (actual.ProblemStatement.length !== before.ProblemStatement.length) throw new Error('题面版本数量发生变化：' + before.id)
      }
    }, { timeout: 60_000 })
    report.applied = true
    await fs.writeFile(backupFile.replace('.json', '.report.json'), JSON.stringify(report, null, 2), { flag: 'wx', mode: 0o600 })
  }
  console.log(JSON.stringify(args.includes('--summary') ? { ...report, changes: undefined } : report, null, 2))
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error))
  process.exitCode = 1
} finally {
  await prisma.$disconnect()
}
