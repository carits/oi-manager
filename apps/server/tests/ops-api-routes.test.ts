import { describe, expect, it } from 'vitest'
import express from 'express'
import { createOpsApiRouteRegistry } from '../src/modules/telemetry/ops-api-routes'

describe('Ops route snapshots', () => {
  it('catalogues registered templates and records only selected route identities', () => {
    const registry = createOpsApiRouteRegistry()
    const app = express()
    const router = express.Router()
    router.get('/:resourceId', (_request, response) => response.sendStatus(204))
    router.post('/', (_request, response) => response.sendStatus(201))
    registry.mount(app, '/api/things', router)
    const catalog = registry.finalize()
    expect(catalog.complete).toBe(true)
    expect(catalog.routes).toContainEqual({ method: 'GET', template: '/api/things/:resourceId', instrumented: true })
    expect(catalog.routes).toContainEqual({ method: 'HEAD', template: '/api/things/:resourceId', instrumented: true })
    expect(catalog.routes).toContainEqual({ method: 'POST', template: '/api/things/', instrumented: true })

    const first = Math.floor(Date.now() / 300_000) * 300_000
    expect(registry.finishWindow(first + 300_000)).toBeNull()
    const selected = (router as unknown as { stack: Array<{ route: object }> }).stack[0].route
    registry.record({ method: 'GET', route: selected, url: '/api/things/private-123?token=secret' } as never,
      404, 12, first + 301_000)
    const window = registry.finishWindow(first + 600_000)
    expect(window?.data.instances[0].routes).toEqual([expect.objectContaining({
      method: 'GET', template: '/api/things/:resourceId',
      statuses: { informational: 0, success: 0, redirect: 0, clientError: 1, serverError: 0 },
      latencyBuckets: [0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    })])
    expect(JSON.stringify(window)).not.toContain('private-123')
    expect(JSON.stringify(window)).not.toContain('secret')
    expect(window?.windowId).toBe(`api-routes:${new Date(first + 300_000).toISOString()}`)
  })

  it('reports an incomplete catalog when a route pattern cannot be represented safely', () => {
    const registry = createOpsApiRouteRegistry()
    const router = express.Router()
    router.get('/item/:id?', (_request, response) => response.sendStatus(200))
    registry.mount(express(), '/api', router)
    const catalog = registry.finalize()
    expect(catalog.complete).toBe(false)
    expect(catalog.totalRoutes).toBeGreaterThan(catalog.routes.length)
  })
})
