import path from 'node:path'
import { defineConfig } from './tests/no-database-config'

export default defineConfig({
  resolve: { alias: { '@oi-manager/contracts': path.resolve(__dirname, '../../packages/contracts/src/index.ts') } },
  test: {
    globals: true,
    environment: 'node',
    fileParallelism: false,
    include: ['tests/**/*.test.ts'],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'json', 'html'],
      include: ['src/**/*.ts'],
      exclude: [
        'src/**/*.d.ts',
        'src/types/**',
        'src/index.ts'
      ]
    },
    setupFiles: ['./tests/setup-env.ts'],
    testTimeout: 30000,
    hookTimeout: 30000
  }
})
