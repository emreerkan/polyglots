import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts', 'test/**/*.test.tsx'],
    setupFiles: ['test/setup/isolate-home.ts', 'test/setup/no-network.ts'],
    testTimeout: 20000,
  },
})
