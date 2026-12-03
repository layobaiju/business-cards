import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    env: {
      DATABASE_URL: process.env.TEST_DATABASE_URL ?? 'postgres://cards@127.0.0.1:54329/cards_test',
      JWT_SECRET: 'test-secret-test-secret-test-secret-0123456789',
      TRUST_PROXY: '1',
    },
    fileParallelism: false,
    testTimeout: 20_000,
  },
});
