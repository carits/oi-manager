import { createHash } from 'node:crypto'

const canonical = value => {
  if (value instanceof Date) return value.toISOString()
  if (Array.isArray(value)) return value.map(canonical)
  if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort().filter(key => value[key] !== undefined).map(key => [key, canonical(value[key])]))
  return value
}
export const repairHash = value => createHash('sha256').update(JSON.stringify(canonical(value))).digest('hex')

/** 只处理站内相对文件下载地址，不替换其他站点、资源 ID 或外部题号。 */
export function rewriteTrainingFileReferences(value, mapping, files, issues = []) {
  if (typeof value === 'string') return value.replace(
    /(?<![\w/:.-])\/api\/files\/([^/\s)"'?#]+)\/download(?=$|[\s)"'?#<\]])/g,
    (url, oldId) => {
      if (/^[1-9]\d*$/.test(oldId) && Number(oldId) <= 2_147_483_647) return url
      const id = mapping.get(oldId)
      if (!Number.isInteger(id) || id <= 0 || id > 2_147_483_647 || !files.has(id)) {
        issues.push({ oldId, reason: '缺少唯一有效文件映射或目标文件不存在' })
        return url
      }
      return `/api/files/${id}/download`
    },
  )
  if (Array.isArray(value)) return value.map(item => rewriteTrainingFileReferences(item, mapping, files, issues))
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, rewriteTrainingFileReferences(item, mapping, files, issues)]))
  return value
}
