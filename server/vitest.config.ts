import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    globalSetup: ['tests/global-setup.ts'],
    setupFiles: ['tests/setup-env.ts'],
    // Suites share one strata_test database — run files serially to avoid
    // cross-suite interference (learned the hard way on this machine).
    fileParallelism: false,
    testTimeout: 30000,
    hookTimeout: 120000,
  },
});
