import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const require = createRequire(path.join(root, 'apps/server/package.json'))
const { Prisma } = require('@prisma/client')
const models = Prisma.dmmf.datamodel.models

const incoming = new Map(models.map(model => [model.name, []]))
for (const model of models) {
  for (const field of model.fields) {
    if (field.kind !== 'object' || !field.relationFromFields?.length) continue
    incoming.get(field.type)?.push({
      model: model.name,
      fields: field.relationFromFields,
      references: field.relationToFields,
    })
  }
}

const entries = models.map(model => {
  const primaryKey = model.primaryKey?.fields ?? model.fields.filter(field => field.isId).map(field => field.name)
  const relationFields = new Set(model.fields.flatMap(field => field.relationFromFields ?? []))
  const scalarFields = model.fields.filter(field => field.kind === 'scalar')
  const primaryTypes = primaryKey.map(name => scalarFields.find(field => field.name === name)?.type ?? 'unknown')
  const uniqueKeys = model.uniqueFields
  const uniqueFields = scalarFields.filter(field => field.isUnique).map(field => field.name)
  const uniqueRelations = uniqueFields.filter(name => relationFields.has(name))
  const jsonFields = scalarFields.filter(field => field.type === 'Json').map(field => field.name)
  const unboundIdFields = scalarFields.filter(field => model.name !== 'ResourceIdMigrationMap' &&
    /(?:Id|ID)$/.test(field.name) && !primaryKey.includes(field.name) && !relationFields.has(field.name),
  ).map(field => field.name)

  let candidate = 'numeric-surrogate'
  if (model.name === 'ResourceIdMigrationMap') candidate = 'migration-audit'
  else if (primaryKey.length > 1) candidate = 'existing-composite'
  else if (primaryTypes[0] === 'Int' || primaryTypes[0] === 'BigInt') candidate = 'existing-numeric'
  else if (['JudgeNode', 'ChatMaintenanceCursor', 'OjPlatformConfig'].includes(model.name)) candidate = 'natural-string'
  else if (primaryKey.length === 1 && relationFields.has(primaryKey[0])) candidate = 'shared-parent-key'
  else if (incoming.get(model.name)?.length === 0 && uniqueRelations.length === 1) candidate = 'shared-parent-review'
  else if (incoming.get(model.name)?.length === 0 && uniqueKeys.some(key => key.length > 1)) candidate = 'composite-review'

  return {
    model: model.name,
    primaryKey: primaryKey.map((name, index) => ({ name, type: primaryTypes[index] })),
    candidate,
    uniqueKeys,
    uniqueFields,
    incoming: incoming.get(model.name),
    relations: model.fields.filter(field => field.kind === 'object' && field.relationFromFields?.length)
      .map(field => ({ target: field.type, fields: field.relationFromFields, references: field.relationToFields })),
    jsonFields,
    unboundIdFields,
  }
})

const summary = {
  models: entries.length,
  stringPrimaryKeys: entries.filter(entry => entry.primaryKey.length === 1 && entry.primaryKey[0].type === 'String').length,
  numericPrimaryKeys: entries.filter(entry => entry.primaryKey.length === 1 && ['Int', 'BigInt'].includes(entry.primaryKey[0].type)).length,
  compositePrimaryKeys: entries.filter(entry => entry.primaryKey.length > 1).length,
  relationFields: entries.reduce((sum, entry) => sum + entry.relations.reduce((count, relation) => count + relation.fields.length, 0), 0),
  jsonFields: entries.reduce((sum, entry) => sum + entry.jsonFields.length, 0),
  unboundIdFields: entries.reduce((sum, entry) => sum + entry.unboundIdFields.length, 0),
  candidates: Object.fromEntries([...new Set(entries.map(entry => entry.candidate))].sort()
    .map(candidate => [candidate, entries.filter(entry => entry.candidate === candidate).length])),
}

if (process.argv.includes('--summary')) {
  console.log(JSON.stringify(summary, null, 2))
} else {
  console.log(JSON.stringify({ schemaVersion: 1, summary, models: entries }, null, 2))
}
