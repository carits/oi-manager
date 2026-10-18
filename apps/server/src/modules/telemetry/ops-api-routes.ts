import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import type { Request, Response, NextFunction, Router, Express } from 'express'
import { apiProcessIdentity } from '../system/api-runtime-identity'

type Method = 'GET' | 'HEAD' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'OPTIONS'
type CatalogEntry = { method: Method; template: string; instrumented: boolean }
type Counts = { informational: number; success: number; redirect: number; clientError: number; serverError: number }
type Series = { method: Method; template: string; statuses: Counts; latencyBuckets: number[]; lastObservedAt: string }
const methods: Method[] = ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']
const bounds = [5, 10, 25, 50, 100, 250, 500, 1000, 2500, 5000, 10000]
const templatePattern = /^\/(?:[A-Za-z._-][A-Za-z0-9._-]*|:[A-Za-z_][A-Za-z0-9_]*)(?:\/(?:[A-Za-z._-][A-Za-z0-9._-]*|:[A-Za-z_][A-Za-z0-9_]*))*\/?$|^\/$/
const key = (method: string, template: string) => `${method} ${template}`
const boundary = (time: number) => Math.floor(time / 300_000) * 300_000
const slot = process.env.PORT === '3303' ? 'apiB' : 'apiA'

function validTemplate(template: string): boolean {
  return template.length <= 180 && templatePattern.test(template)
    && template.split('/').every(segment => !/^c[a-z0-9]{24}$/i.test(segment)
      && !/^(?:org|team|user|problem|school|membership|file)_[a-zA-Z0-9_-]+$/i.test(segment))
}

function atomicJson(file: string, value: unknown) {
  const content = `${JSON.stringify(value)}\n`
  if (Buffer.byteLength(content) > 98_304) throw new Error('OPS_API_ROUTE_SNAPSHOT_TOO_LARGE')
  const temp = `${file}.${process.pid}.tmp`
  fs.writeFileSync(temp, content, { mode: 0o600 })
  fs.renameSync(temp, file)
}

function bestEffortJson(file: string, value: unknown) {
  try { atomicJson(file, value) }
  catch { /* Ops snapshots cannot prevent API startup or request handling. */ }
}

/** A route is labelled only by the Router object that Express actually selected. */
export function createOpsApiRouteRegistry() {
  const registered = new Map<string, CatalogEntry>()
  const routeIdentity = new WeakMap<object, Map<Method, CatalogEntry>>()
  let rawRoutes = 0
  let complete = true
  let catalog: { registryDigest: string; totalRoutes: number; complete: boolean; routes: CatalogEntry[] } | null = null
  let windowStart = boundary(Date.now())
  let fullWindow = false
  let series = new Map<string, Series>()
  let seenSeries = new Set<string>()
  let totalSeries = 0

  function inspect(router: Router, prefix: string) {
    const stack = (router as unknown as { stack?: Array<{ route?: { path: unknown; methods: Record<string, boolean> }; handle?: Router; regexp?: { fast_slash?: boolean } }> }).stack
    if (!Array.isArray(stack)) { complete = false; return }
    for (const layer of stack) {
      if (layer.route) {
        const route = layer.route
        const paths = Array.isArray(route.path) ? route.path : [route.path]
        for (const routePath of paths) {
          const activeMethods = methods.filter(method => route.methods[method.toLowerCase()]
            || method === 'HEAD' && route.methods.get && !route.methods.head)
          for (const method of activeMethods) {
            rawRoutes++
            if (typeof routePath !== 'string') { complete = false; continue }
            const template = `${prefix}/${routePath.replace(/^\/+/, '')}`.replace(/\/{2,}/g, '/')
            if (!validTemplate(template)) { complete = false; continue }
            const identity = { method, template, instrumented: true }
            const routeKey = key(method, template)
            if (registered.has(routeKey)) { complete = false; continue }
            registered.set(routeKey, identity)
            const byMethod = routeIdentity.get(route) ?? new Map<Method, CatalogEntry>()
            if (byMethod.has(method)) {
              byMethod.delete(method)
              registered.set(routeKey, { ...identity, instrumented: false })
              complete = false
            } else byMethod.set(method, identity)
            routeIdentity.set(route, byMethod)
          }
        }
      } else if (layer.handle && Array.isArray((layer.handle as unknown as { stack?: unknown }).stack)) {
        if (!layer.regexp?.fast_slash) { complete = false; continue }
        inspect(layer.handle, prefix)
      }
    }
  }

  function mount(app: Express, prefix: string, ...handlers: unknown[]) {
    // The call sites are the same Express handlers previously passed to app.use.
    (app.use as (...args: unknown[]) => Express)(prefix, ...handlers)
    const router = handlers.at(-1) as Router | undefined
    if (router) inspect(router, prefix.replace(/\/+$/, ''))
  }

  function finalize() {
    const routes = [...registered.values()].sort((a, b) => key(a.method, a.template) < key(b.method, b.template) ? -1 : 1)
    if (routes.length > 1024) {
      const target = process.env.METRICS_SNAPSHOT_PATH
      if (target) bestEffortJson(path.join(path.dirname(target), `api-${process.env.PORT || '3302'}-route-catalog.json`), null)
      return null
    }
    const canonical = routes.map(route => `${route.method}\t${route.template}\t${route.instrumented ? '1' : '0'}\n`).join('')
    catalog = { registryDigest: createHash('sha256').update(canonical).digest('hex'),
      totalRoutes: complete ? routes.length : Math.max(rawRoutes, routes.length + 1), complete, routes }
    const target = process.env.METRICS_SNAPSHOT_PATH
    if (target) bestEffortJson(path.join(path.dirname(target), `api-${process.env.PORT || '3302'}-route-catalog.json`), catalog)
    return catalog
  }

  function record(req: Request, status: number, elapsedMs: number, at = Date.now()) {
    const method = req.method as Method
    if (!methods.includes(method) || !req.route || !fullWindow || boundary(at) !== windowStart) return
    const identity = routeIdentity.get(req.route as object)?.get(method)
    if (!identity?.instrumented) return
    const routeKey = key(identity.method, identity.template)
    if (!seenSeries.has(routeKey)) {
      seenSeries.add(routeKey)
      totalSeries++
    }
    let item = series.get(routeKey)
    if (!item) {
      if (series.size >= 256) return
      item = { method: identity.method, template: identity.template,
        statuses: { informational: 0, success: 0, redirect: 0, clientError: 0, serverError: 0 },
        latencyBuckets: Array(12).fill(0), lastObservedAt: new Date(at).toISOString() }
      series.set(routeKey, item)
    }
    const kind = status < 200 ? 'informational' : status < 300 ? 'success' : status < 400 ? 'redirect'
      : status < 500 ? 'clientError' : 'serverError'
    item.statuses[kind]++
    const bucket = bounds.findIndex(bound => elapsedMs <= bound)
    item.latencyBuckets[bucket < 0 ? 11 : bucket]++
    item.lastObservedAt = new Date(at).toISOString()
  }

  function finishWindow(end = boundary(Date.now())) {
    if (!catalog || end <= windowStart) return null
    const completed = fullWindow && end - windowStart === 300_000 ? {
      registryDigest: catalog.registryDigest, windowComplete: true, truncated: totalSeries > series.size,
      totalSeries, instances: [{ slot, bootId: apiProcessIdentity.processBootId,
        releaseId: apiProcessIdentity.release?.releaseId ?? null, routes: [...series.values()] }],
    } : null
    const source = completed ? { source: 'api-routes', generatedAt: new Date(end).toISOString(),
      windowId: `api-routes:${new Date(windowStart).toISOString()}`,
      windowStart: new Date(windowStart).toISOString(), windowEnd: new Date(end).toISOString(),
      quality: 'available', data: completed } : null
    windowStart = end
    fullWindow = completed !== null || !fullWindow
    series = new Map()
    seenSeries = new Set()
    totalSeries = 0
    const target = process.env.METRICS_SNAPSHOT_PATH
    if (source && target) bestEffortJson(path.join(path.dirname(target), `api-${process.env.PORT || '3302'}-route-window.json`), source)
    return source
  }

  function start() {
    if (!process.env.METRICS_SNAPSHOT_PATH) return
    const delay = boundary(Date.now()) + 300_000 - Date.now()
    const timer = setTimeout(() => {
      finishWindow()
      const interval = setInterval(() => finishWindow(), 300_000)
      interval.unref()
    }, delay)
    timer.unref()
  }

  function middleware(req: Request, res: Response, next: NextFunction) {
    const started = performance.now()
    res.on('finish', () => record(req, res.statusCode, Math.max(0, performance.now() - started)))
    next()
  }

  return { mount, finalize, middleware, start, record, finishWindow }
}
