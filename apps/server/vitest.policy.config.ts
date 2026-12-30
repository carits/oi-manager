import { defineConfig } from './tests/no-database-config'

export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/data-market-policy.test.ts'],
  },
})
