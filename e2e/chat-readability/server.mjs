import { createRequire } from 'node:module'
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import { mockRequest } from './mock-server.mjs'
const root = path.resolve(import.meta.dirname, '../..')
const fromWeb = createRequire(path.join(root, 'apps/web/package.json'))
const fromVitest = createRequire(fromWeb.resolve('vitest/package.json'))
const fromVite = createRequire(fromVitest.resolve('vite/package.json'))
const { build } = fromVite('esbuild')
const output = path.join(root, 'test-results/chat-readability/site')
const fixtures = path.join(root, 'test-results/chat-readability/fixtures')
fs.mkdirSync(output, { recursive: true })
await build({
  entryPoints: [path.join(import.meta.dirname, 'entry.tsx')], outdir: output,
  plugins: [{ name: 'isolated-chat-api', setup(builder) {
    builder.onResolve({ filter: /(^|\/)chatApi$/ }, () => ({ path: path.join(import.meta.dirname, 'mock-api.ts') }))
  } }],
  bundle: true, format: 'esm', platform: 'browser', jsx: 'automatic',
  external: ['/chinese.ttf'],
  tsconfig: path.join(root, 'apps/web/tsconfig.json'),
  define: { 'process.env.NODE_ENV': '"development"', 'process.env': '{}' },
  alias: { '@/features/auth': path.join(import.meta.dirname, 'shims.tsx'), 'next/link': path.join(import.meta.dirname, 'shims.tsx'),
    '@': path.join(root, 'apps/web/src'),
    react: path.dirname(fromWeb.resolve('react/package.json')),
    'react-dom': path.dirname(fromWeb.resolve('react-dom/package.json')) },
})
const html = '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/entry.css"></head><body><div id="root"></div><script type="module" src="/entry.js"></script></body></html>'
const server = http.createServer(async (req, res) => {
  const pathname = new URL(req.url, 'http://127.0.0.1:3197').pathname
  if (await mockRequest(req, res)) return
  if (pathname.startsWith('/api/')) {
    res.writeHead(503, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({ error: '隔离夹具禁止访问真实 API' })); return
  }
  const assets = { '/fox-001.webp': ['fox-001.webp', 'image/webp'], '/chinese.ttf': ['chinese.ttf', 'font/ttf'] }
  const asset = assets[pathname]
  const file = asset ? path.join(fixtures, asset[0]) : path.join(output, path.basename(pathname))
  if (path.extname(file) && fs.existsSync(file) && fs.statSync(file).isFile()) {
    res.writeHead(200, { 'Content-Type': asset ? asset[1] : pathname.endsWith('.css') ? 'text/css' : 'text/javascript' })
    fs.createReadStream(file).pipe(res); return
  }
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); res.end(html)
})
server.listen(3197, '127.0.0.1')
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => server.close(() => process.exit(0)))
