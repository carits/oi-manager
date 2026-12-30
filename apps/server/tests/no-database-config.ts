import '../../../scripts/lib/test-no-database'
import { defineConfig as vitestConfig, type ViteUserConfig } from 'vitest/config'

export function defineConfig(config: ViteUserConfig) {
  const files = config.test?.setupFiles ?? []
  return vitestConfig({
    ...config,
    envDir: false,
    test: {
      ...config.test,
      setupFiles: [...new Set(['./tests/setup.ts', ...[files].flat()])],
    },
  })
}
