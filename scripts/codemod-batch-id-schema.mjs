import fs from 'node:fs/promises'
import { spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const require = createRequire(path.join(root, 'apps/server/package.json'))
const { Prisma } = require('@prisma/client')
const [envFile, databaseName] = process.argv.slice(2)
if (!path.isAbsolute(envFile ?? '')
  || !/^oi_manager_[a-z0-9_]*rehearsal[a-z0-9_]*$/.test(databaseName ?? '')) {
  throw new Error('要求绝对路径环境文件和隔离演练数据库名')
}
const audit = spawnSync(process.execPath, [path.join(root, 'scripts/audit-batch-id-conversion.mjs'),
  envFile, databaseName, '--plan'], { cwd: root, encoding: 'utf8', timeout: 120_000, maxBuffer: 8 * 1024 * 1024 })
if (audit.status !== 0) throw new Error(`数据层预检失败: ${audit.error?.message || audit.stderr?.slice(-1200)}`)
const plan = JSON.parse(audit.stdout)
if (plan.status !== 'PASS_COVERAGE_ONLY' || plan.candidateModels !== 112 || plan.columnOwners.length !== 477) {
  throw new Error('数据库布局与已演练映射不一致')
}

const byDatabaseColumn = new Map()
for (const model of Prisma.dmmf.datamodel.models) {
  const table = model.dbName ?? model.name
  for (const field of model.fields.filter(field => field.kind === 'scalar')) {
    byDatabaseColumn.set(`${table}.${field.dbName ?? field.name}`, `${model.name}.${field.name}`)
  }
}
const desired = new Map()
for (const { column } of plan.columnOwners) {
  const schemaField = byDatabaseColumn.get(column)
  if (!schemaField || desired.has(schemaField)) throw new Error(`${column} 无法唯一对应 Prisma 字段`)
  desired.set(schemaField, plan.candidateNames.includes(schemaField.split('.')[0]) && schemaField.endsWith('.id'))
}
if (desired.size !== 477 || [...desired.values()].filter(Boolean).length !== 112) {
  throw new Error('Prisma 字段或主键数量与计划不一致')
}

function removeDefault(source) {
  const index = source.indexOf('@default(')
  if (index < 0) return source
  let depth = 0
  for (let position = index + '@default'.length; position < source.length; position++) {
    if (source[position] === '(') depth++
    if (source[position] === ')' && --depth === 0) {
      return source.slice(0, index) + source.slice(position + 1)
    }
  }
  throw new Error('Prisma 默认值括号不闭合')
}

const schemaFile = path.join(root, 'apps/server/prisma/schema.prisma')
const source = await fs.readFile(schemaFile, 'utf8')
const lines = source.split('\n')
let modelName = null
let changed = 0
let primaryKeys = 0
for (let index = 0; index < lines.length; index++) {
  const modelStart = /^model ([A-Za-z][A-Za-z0-9]*) \{$/.exec(lines[index])
  if (modelStart) {
    modelName = modelStart[1]
    continue
  }
  if (modelName && lines[index] === '}') {
    modelName = null
    continue
  }
  if (!modelName) continue
  const field = /^(\s+)([A-Za-z][A-Za-z0-9]*)(\s+)String(\??)(\s*)(.*)$/.exec(lines[index])
  if (!field) continue
  const schemaField = `${modelName}.${field[2]}`
  if (!desired.has(schemaField)) continue
  const isPrimary = desired.get(schemaField)
  let attributes = field[6].replace(/@db\.[A-Za-z][A-Za-z0-9]*(?:\([^)]*\))?/g, '')
  if (isPrimary) {
    if (!attributes.includes('@id')) throw new Error(`${schemaField} 缺少单列主键声明`)
    attributes = removeDefault(attributes).trimEnd() + ' @default(autoincrement())'
    primaryKeys++
  }
  lines[index] = `${field[1]}${field[2]}${field[3]}Int${field[4]}${field[5]}${attributes}`
  desired.delete(schemaField)
  changed++
}
if (desired.size || changed !== 477 || primaryKeys !== 112) {
  throw new Error(`Schema 未覆盖所有列：已改 ${changed}、主键 ${primaryKeys}、缺失 ${[...desired.keys()].slice(0, 10)}`)
}
if (process.argv.includes('--write')) await fs.writeFile(schemaFile, lines.join('\n'))
console.log(JSON.stringify({ schemaFile, changedFields: changed, numericPrimaryKeys: primaryKeys,
  status: process.argv.includes('--write') ? 'SCHEMA_UPDATED_NOT_FOR_DEPLOYMENT' : 'DRY_RUN_ONLY' }))
