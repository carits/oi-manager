import fs from 'node:fs'
import path from 'node:path'

/** 仅接受调用方构造的白名单字段，保留原始私有快照权限。 */
export function publishOpsTelemetry(source: string, data: unknown) {
  const root = process.env.OPS_TELEMETRY_DIR
  if (!root || !/^[a-zA-Z0-9_-]{1,100}$/.test(source)) return
  try {
    const body = JSON.stringify({ schemaVersion: 1, source, generatedAt: new Date().toISOString(), data })
    if (Buffer.byteLength(body) > 120 * 1024) return
    fs.mkdirSync(root, { recursive: true, mode: 0o750 })
    const target = path.join(root, `${source}.json`)
    const temp = `${target}.${process.pid}.next`
    fs.writeFileSync(temp, body, { mode: 0o640 })
    fs.renameSync(temp, target)
  } catch { /* 监控故障不影响业务。 */ }
}
