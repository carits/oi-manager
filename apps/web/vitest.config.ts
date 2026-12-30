import '../../scripts/lib/test-no-database'
import path from 'path'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  envDir: false,
  oxc: { jsx: { runtime: 'automatic' } },
  resolve: {
    alias: {
      '@': path.resolve(process.cwd(), 'src'),
      '@oi-manager/contracts': path.resolve(process.cwd(), '../../packages/contracts/src/index.ts'),
    },
  },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts', 'src/**/*.test.tsx'],
  },
})
