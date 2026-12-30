import { defineConfig } from './tests/no-database-config'

export default defineConfig({
  test: {
    environment: 'node',
    fileParallelism: false,
    include: ['tests/judge-protocol.test.ts', 'tests/judge-registration.test.ts'],
    testTimeout: 10000,
    hookTimeout: 10000,
  },
})
