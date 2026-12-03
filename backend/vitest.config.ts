import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    env: {
      DATABASE_FILE: ':memory:',
      JWT_SECRET: 'test-secret-test-secret-test-secret-0123456789',
      TRUST_PROXY: '1',
    },
    fileParallelism: false,
    testTimeout: 20_000,
  },
});
