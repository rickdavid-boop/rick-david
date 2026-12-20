import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    env: {
      DATABASE_URL: process.env.TEST_DATABASE_URL ?? 'postgres://pos:pos@localhost:5432/pos_test',
      CODE_HMAC_SECRET: 'test-secret-test-secret-test-secret',
      WEBHOOK_SECRET: 'test-webhook-secret',
      BANKING_PROVIDER: 'mock',
      LOG_LEVEL: 'silent',
      DISABLE_WORKER: '1',
    },
    fileParallelism: false,
    testTimeout: 20000,
  },
});
