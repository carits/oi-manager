import { defineConfig } from '@playwright/test'
import base from './playwright.config'

export default defineConfig({
  ...base,
  use: { ...base.use, baseURL: 'http://127.0.0.1:3110' },
  webServer: (Array.isArray(base.webServer) ? base.webServer : []).map((server, index) => ({
    ...server,
    command: index === 0 ? server.command : (process.env.ACTIVITY_MATERIALS_REUSE_UI_BUILD === 'true'
      ? 'pnpm exec next start -p 3110'
      : server.command.replace('3100', '3110')),
    url: server.url?.replace(index === 0 ? '3102' : '3100', index === 0 ? '3112' : '3110'),
    env: { ...server.env, ...(index === 0 ? { PORT: '3112' } : { BACKEND_URL: 'http://127.0.0.1:3112' }) },
  })),
})
