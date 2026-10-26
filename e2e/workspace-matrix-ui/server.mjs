import { createRequire } from 'node:module'
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
const root = path.resolve(import.meta.dirname, '../..')
const fromWeb = createRequire(path.join(root, 'apps/web/package.json'))
const fromVitest = createRequire(fromWeb.resolve('vitest/package.json'))
const fromVite = createRequire(fromVitest.resolve('vite/package.json'))
const { build } = fromVite('esbuild')
const output = path.join(root, 'test-results/workspace-matrix-ui/site')
fs.mkdirSync(output, { recursive: true })
const shim = path.join(import.meta.dirname, 'shims.tsx')
await build({
  entryPoints: [path.join(import.meta.dirname, 'entry.tsx')], outdir: output,
  bundle: true, format: 'esm', platform: 'browser', jsx: 'automatic',
  loader: { '.woff': 'dataurl', '.woff2': 'dataurl', '.ttf': 'dataurl' },
  tsconfig: path.join(root, 'apps/web/tsconfig.json'),
  define: { 'process.env.NODE_ENV': '"development"', 'process.env': '{}' },
  alias: { '@/features/auth': shim, 'next/navigation': shim, 'next/link': shim,
    '@': path.join(root, 'apps/web/src'), '@oi-manager/contracts': path.join(root, 'packages/contracts/src'),
    react: path.dirname(fromWeb.resolve('react/package.json')), 'react-dom': path.dirname(fromWeb.resolve('react-dom/package.json')) },
})
const html = '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/entry.css"></head><body><div id="root"></div><script type="module" src="/entry.js"></script></body></html>'
const server = http.createServer((req, res) => {
  const pathname = new URL(req.url, 'http://127.0.0.1:3195').pathname
  if (pathname === '/fixture-font' && process.env.WORKSPACE_MATRIX_FONT) {
    res.writeHead(200, { 'Content-Type': 'font/ttf' }); fs.createReadStream(process.env.WORKSPACE_MATRIX_FONT).pipe(res); return
  }
  if (pathname.startsWith('/fixture/')) {
    const logo = pathname.endsWith('logo.svg')
    res.writeHead(200, { 'Content-Type': 'image/svg+xml' })
    res.end('<svg xmlns="http://www.w3.org/2000/svg" width="' + (logo ? '240' : '64') + '" height="64" viewBox="0 0 ' + (logo ? '240' : '64') + ' 64"><rect width="100%" height="100%" rx="12" fill="#244ca5"/><text x="50%" y="40" text-anchor="middle" fill="white" font-size="28">' + (logo ? 'SCHOOL LOGO' : pathname.includes('personal') ? 'T' : 'S') + '</text></svg>'); return
  }
  if (pathname.startsWith('/api/')) { res.writeHead(503, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ success: false, message: '隔离测试必须显式拦截 API' })); return }
  const file = path.join(output, path.basename(pathname))
  if (path.extname(file) && fs.existsSync(file) && fs.statSync(file).isFile()) {
    res.writeHead(200, { 'Content-Type': pathname.endsWith('.css') ? 'text/css' : 'text/javascript' }); fs.createReadStream(file).pipe(res); return
  }
  if (pathname === '/logo.png') { res.writeHead(200, { 'Content-Type': 'image/png' }); fs.createReadStream(path.join(root, 'apps/web/public/logo.png')).pipe(res); return }
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); res.end(html)
})
server.listen(3195, '127.0.0.1')
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => server.close(() => process.exit(0)))
