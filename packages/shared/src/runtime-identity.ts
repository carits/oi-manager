import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'

export interface RuntimeIdentity {
  schemaVersion: 1
  component: string
  releaseId: string | null
  commitSha: string | null
  componentHash: string | null
  buildId: string | null
  bootId: string
  startedAt: string
}
const identities = new Map<string, RuntimeIdentity>()

/** 启动时捕获一次，后续 current 指针变化不会改变进程版本。 */
export function captureRuntimeIdentity(component: string): RuntimeIdentity {
  const existing = identities.get(component)
  if (existing) return existing
  let manifest: any = null
  try {
    const file = process.env.RELEASE_MANIFEST_PATH
    if (file && fs.statSync(file).size <= 65536) manifest = JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch { /* 无可信版本时明确返回未知。 */ }
  const valid = manifest?.schemaVersion === 1 && /^[a-f0-9]{40}$/.test(manifest?.commitSha || '')
  const identity: RuntimeIdentity = Object.freeze({
    schemaVersion: 1, component,
    releaseId: valid && /^[a-zA-Z0-9_-]{1,100}$/.test(manifest.releaseId || '') ? manifest.releaseId : null,
    commitSha: valid ? manifest.commitSha : null,
    componentHash: valid && /^[a-f0-9]{64}$/.test(manifest.components?.[component] || '') ? manifest.components[component] : null,
    buildId: valid && typeof manifest.webBuildId === 'string' ? manifest.webBuildId.slice(0, 100) : null,
    bootId: crypto.randomUUID(), startedAt: new Date().toISOString(),
  })
  identities.set(component, identity)
  return identity
}

export function publishRuntimeIdentity(identity: RuntimeIdentity): () => void {
  const root = process.env.RUNTIME_IDENTITY_DIR
  if (!root) return () => {}
  const suffix = identity.component === 'server' ? process.env.PORT : identity.component === 'executor' ? process.env.EXECUTOR_INSTANCE || '1' : ''
  const file = path.join(root, `${identity.component}${suffix ? `-${suffix}` : ''}.json`)
  const publish = () => {
    try {
      fs.mkdirSync(root, { recursive: true, mode: 0o750 })
      const temporary = `${file}.${process.pid}.next`
      fs.writeFileSync(temporary, JSON.stringify({ ...identity, pid: process.pid, observedAt: new Date().toISOString() }), { mode: 0o640 })
      fs.renameSync(temporary, file)
    } catch { /* 遥测错误不能阻塞业务。 */ }
  }
  publish()
  const timer = setInterval(publish, 15_000)
  timer.unref()
  return () => clearInterval(timer)
}
